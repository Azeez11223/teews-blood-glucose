const { after, before, test, mock } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { join } = require("node:path");
const { once } = require("node:events");
const app = require("../index");
const pool = require("../db");
const { reportRange } = require("../dates");
const migrate = require("../migrate");
const seedSuper = require("../seed-super");
const { generateKeyPairSync, randomBytes, randomUUID } = require("node:crypto");
const { OAuth2Client } = require("google-auth-library");
const jwt = require("jsonwebtoken");
const { TOTP } = require("otpauth");
const createReportCache = require("../report-cache");
const { startWorker, sendReadingReminders } = require("../worker");
const redisUrl = process.env.TEST_REDIS_URL;

let client, server, baseURL, token, root, admin;
const password = "test-only-password";
const credentials = { specialization: "Test care", qualification: "Test degree", experience_years: 7 };
const slots = ["Morning fasting", "After breakfast", "After lunch", "After dinner"];

async function request(path, status, { method = "GET", body, auth = token, cache } = {}) {
    const response = await fetch(`${baseURL}/api${path}`, {
        method,
        headers: {
            "Content-Type": "application/json",
            ...(auth ? { Authorization: `Bearer ${auth}` } : {}),
        },
        body: JSON.stringify(body),
    });
    const data = await response.json();
    assert.equal(response.status, status, `${method} ${path}: ${data.message}`);
    if (cache) assert.equal(response.headers.get("x-report-cache"), cache, path);
    return data;
}

async function register(email, role) {
    const body = { name: "Test User", email, password, role };
    const { user } = await request("/auth/register", 201, { method: "POST", body });
    assert.deepEqual(Object.keys(user).sort(), ["email", "id", "name", "role"]);
    assert.equal(user.role, role ?? "patient");
    const login = await request("/auth/login", 200, { method: "POST", body });
    assert.equal(login.user.role, user.role);
    return login.token;
}

async function login(email) {
    return (await request("/auth/login", 200, { method: "POST", body: { email, password } })).token;
}

async function approve(auth, registration) {
    const profile = { ...credentials, registration_number: registration };
    await request("/doctor-profile", 200, { auth, method: "PUT", body: profile });
    const { user_id, submission } = (await request("/doctor-profile", 200, { auth })).profile;
    await request(`/admin/doctors/${user_id}`, 200, { auth: admin, method: "PATCH",
        body: { decision: "verified", reviewed: true, note: "Synthetic test review", submission } });
}

function reading(date, value, slot = slots[0]) {
    return { reading_date: date, glucose_value: value, slot };
}

async function add(body, auth = token) {
    const data = await request("/readings", 201, { method: "POST", body, auth });
    return data.reading;
}

before(async () => {
    // Use one PostgreSQL connection and temporary tables; never seed or clear real accounts.
    process.env.JWT_SECRET = "temporary-test-secret";
    process.env.TWO_FACTOR_KEY = randomBytes(32).toString("hex");
    client = await pool.connect();
    const schema = readFileSync(join(__dirname, "../schema.sql"), "utf8");
    await client.query("SET search_path TO pg_temp");
    await client.query(schema.replaceAll("CREATE TABLE", "CREATE TEMP TABLE"));
    await client.query(`INSERT INTO users(name,email,password_hash,role)
        VALUES('Legacy','legacy@example.test','disabled','patient'),('Legacy Dr','legacydr@example.test','disabled','doctor');
        INSERT INTO report_access(patient_id,doctor_id) VALUES(1,2);
        INSERT INTO glucose_readings(user_id,reading_date,slot,glucose_value) VALUES(1,'2020-01-01','After lunch',112)`);
    // PostgreSQL only resolves functions in the temporary schema by qualified name.
    const connection = {
        query: (sql, ...args) => client.query(sql
            .replaceAll("CREATE TABLE", "CREATE TEMP TABLE")
            .replaceAll("FUNCTION rotate_report_version()", "FUNCTION pg_temp.rotate_report_version()"), ...args),
        release() {},
    };
    await migrate(connection);
    await migrate(connection);
    mock.method(pool, "query", (...args) => client.query(...args));
    mock.method(pool, "connect", async () => connection);
    server = app.listen(0, "127.0.0.1");
    await once(server, "listening");
    baseURL = `http://127.0.0.1:${server.address().port}`;
    token = await register("First@example.com");
    await seedSuper({ SUPER_ADMIN_NAME: "Test root", SUPER_ADMIN_EMAIL: "root@example.test", SUPER_ADMIN_PASSWORD: password });
    root = await login("root@example.test");
    await request("/admin/admins", 201, { auth: root, method: "POST",
        body: { name: "Reviewer", email: "admin@example.test", password } });
    admin = await login("admin@example.test");
});

after(async () => {
    server?.close();
    mock.restoreAll();
    client?.release(true);
    await pool.end();
});

test("registration hashes passwords, normalizes emails and rejects duplicate or invalid logins", async () => {
    const { rows } = await client.query("SELECT * FROM users WHERE email = 'first@example.com'");
    assert.match(rows[0].password_hash, /^\$2[aby]\$/);
    const body = { name: "Other", email: "first@example.com", password: "wrong-password" };
    await request("/auth/register", 409, { method: "POST", body });
    await request("/auth/login", 401, { method: "POST", body });
    await request("/readings", 401, { auth: null });
    await request("/reports/daily?date=2020-01-01", 401, { auth: "invalid" });
});

test("users cannot list, report, modify or delete another user's reading", async () => {
    const auth = await register("second@example.com");
    const date = "2021-01-05";
    const { id } = await add(reading(date, 96), auth);
    const path = `/readings/${id}`;
    assert.deepEqual((await request("/readings", 200)).readings, []);
    const report = await request(`/reports/daily?date=${date}`, 200);
    assert.deepEqual(report.summary, { total_readings: 0, highest: null, lowest: null, average: null });
    assert.deepEqual(report.readings, []);
    await request(path, 404, { method: "PUT", body: reading(date, 90) });
    await request(path, 404, { method: "DELETE" });
    assert.equal((await request("/readings", 200, { auth })).readings[0].glucose_value, 96);
    await request(path, 200, { method: "DELETE", auth });
    assert.deepEqual((await request("/readings", 200, { auth })).readings, []);
});

test("both create and edit reject missing, fractional, out-of-range and malformed inputs", async () => {
    const date = "2021-03-10";
    const { id } = await add(reading(date, 40));
    for (const [method, path] of [["POST", "/readings"], ["PUT", `/readings/${id}`]]) {
        for (const value of [undefined, null, " ", 39, 601, 99.5, [100], "1e2"]) {
            const result = await request(path, 400, { method, body: reading(date, value) });
            assert.match(result.message, value == null || value === " " ? /enter a glucose/ : /whole number/);
        }
        for (const body of [reading("2023-02-29", 95), reading("9999-12-31", 95), reading(date, 95, "Snack")]) {
            await request(path, 400, { method, body });
        }
    }
    await request("/reports/monthly?date=2023-02-29", 400);
});

test("duplicate vs full-day conflicts, and editing an existing full-day slot", async () => {
    const date = "2021-04-15";
    const body = reading(date, 99, "After lunch");
    const first = await add(body);
    const duplicate = await request("/readings", 409, { method: "POST", body });
    assert.match(duplicate.message, /an After lunch reading/);
    for (const slot of slots.filter((s) => s !== body.slot)) await add(reading(date, 80, slot));
    const full = await request("/readings", 409, { method: "POST", body });
    assert.match(full.message, /only 4 readings/);
    const path = `/readings/${first.id}`;
    await request(path, 409, { method: "PUT", body: reading(date, 100) });
    const update = await request(path, 200, { method: "PUT", body: { ...body, glucose_value: 600 } });
    assert.equal(update.reading.glucose_value, 600);
});

test("selected date bounds include both endpoints and exclude later readings", async () => {
    const data = [
        ["2022-08-31", 500], ["2022-09-01", 90], ["2022-09-30", 110],
        ["2022-10-01", 80], ["2022-10-15", 120, "After dinner"],
        ["2022-10-15", 102], ["2022-10-16", 400],
    ];
    for (const args of data) await add(reading(...args));
    const report = (type) => request(`/reports/${type}?date=2022-10-15`, 200);
    const daily = await report("daily");
    assert.deepEqual(daily.readings.map((r) => r.slot), ["Morning fasting", "After dinner"]);
    assert.equal(daily.summary.average, "111.0");
    assert.deepEqual((await report("monthly")).summary, {
        highest: 120, lowest: 80, average: "100.7", total_readings: 3,
    });
    assert.deepEqual((await report("previous-month")).summary, {
        highest: 110, lowest: 90, average: "100.0", total_readings: 2,
    });
    assert.deepEqual(reportRange("previous-month", "2024-03-15"), { start: "2024-02-01", end: "2024-02-29" });
    assert.deepEqual(reportRange("previous-month", "2025-01-01"), { start: "2024-12-01", end: "2024-12-31" });
});

test("patient IDs are unique, permanent and cannot be set through profile edits", async () => {
    const auth = await register("unique-patient@example.test");
    const profile = async auth => (await request("/session", 200, { auth })).user;
    const { patient_code } = await profile(auth);
    assert.match(patient_code, /^PAT-\d{8,}$/);
    assert.notEqual(patient_code, (await profile(token)).patient_code);
    assert.equal((await profile(admin)).patient_code, undefined);
    await request("/profile", 400, { auth, method: "PATCH", body: { patient_code: "PAT-00000001" } });
    await request("/profile", 200, { auth, method: "PATCH", body: { name: "Changed", phone: "1234567890" } });
    assert.equal((await profile(await login("unique-patient@example.test"))).patient_code, patient_code);
});

test("PDF and CSV reports count distinct dates, respect inclusive windows and recheck access on download", async () => {
    const patient = await register("download@example.test");
    const doctor = await register("download-doctor@example.test", "doctor");
    const { user } = await request("/session", 200, { auth: patient });
    const end = "2024-03-30";
    const range = days => `/reports/rolling?date=${end}&days=${days}`;
    const path = range(90);
    const shared = `${path}&patientId=${user.id}`;
    const pdf = async (url, auth) => {
        const response = await fetch(`${baseURL}/api${url}&format=pdf`, { headers: { Authorization: `Bearer ${auth}` } });
        assert.equal(response.status, 200);
        assert.equal(response.headers.get("content-type"), "application/pdf");
        assert.equal(response.headers.get("content-disposition"), `attachment; filename="Test User-${user.patient_code}.pdf"`);
        assert.match(response.headers.get("access-control-expose-headers"), /Content-Disposition/i);
        assert.equal(response.headers.get("cache-control"), "no-store");
        const file = Buffer.from(await response.arrayBuffer()).toString("latin1");
        assert.ok(file.startsWith("%PDF-") && file.trimEnd().endsWith("%%EOF"));
        return file;
    };
    const csv = async (url, auth) => {
        const response = await fetch(`${baseURL}/api${url}&format=csv`, { headers: { Authorization: `Bearer ${auth}` } });
        assert.equal(response.status, 200);
        assert.match(response.headers.get("content-type"), /^text\/csv/);
        assert.match(response.headers.get("content-disposition"), /^attachment; filename=.*\.csv/);
        assert.equal(response.headers.get("cache-control"), "no-store");
        return response.text();
    };
    await request(`${range(7)}&format=pdf`, 422, { auth: patient });
    await request(`${range(7)}&format=csv`, 422, { auth: patient });
    await request(range(60), 400, { auth: patient });
    await request(`${shared}&format=pdf`, 403, { auth: doctor });
    await request(`${shared}&format=csv`, 403, { auth: doctor });
    await approve(doctor, "TEST-DOWNLOAD");
    const { doctorCode, profile } = await request("/doctor-profile", 200, { auth: doctor });
    await request(`${shared}&format=pdf`, 403, { auth: doctor });
    await request("/sharing", 201, { auth: patient, method: "POST", body: { doctorCode } });
    // 118 measurements across 59 days. Readings just outside the range must not count.
    await client.query(`INSERT INTO glucose_readings(user_id,reading_date,slot,glucose_value)
        SELECT $1,$2::date-n,slot,105 FROM generate_series(0,58) n
        CROSS JOIN unnest(ARRAY['Morning fasting','After lunch']) AS slot`, [user.id, end]);
    await add(reading("2023-12-31", 200), patient);
    await add(reading("2024-03-31", 300), patient);
    const preview = await request(path, 200, { auth: patient });
    assert.equal(preview.start, "2024-01-01");
    assert.equal(preview.daysRecorded, 59);
    assert.equal(preview.eligible, false);
    assert.equal(preview.summary.total_readings, 118);
    for (const [url, auth] of [[path, patient], [shared, doctor]]) {
        await request(`${url}&format=pdf`, 422, { auth });
        await request(`${url}&format=csv`, 422, { auth });
    }
    const first = await add(reading("2024-01-01", 95), patient);
    for (const [days, start] of [[7, "2024-03-24"], [15, "2024-03-16"], [30, "2024-03-01"]]) {
        const result = await request(range(days), 200, { auth: patient });
        assert.equal(result.start, start);
        assert.equal(result.daysRecorded, days);
        assert.equal(result.eligible, true);
        await pdf(range(days), patient);
    }
    await pdf(`/reports/daily?date=${end}`, patient);
    await pdf(`/reports/previous-month?date=${end}`, patient);
    const eligible = await request(shared, 200, { auth: doctor });
    assert.equal(eligible.daysRecorded, 60);
    assert.equal(eligible.eligible, true);
    assert.equal(eligible.csvEligible, true);
    assert.equal(eligible.patient, undefined);
    assert.equal(eligible.doctors, undefined);
    assert.equal((await pdf(shared, doctor)).match(/\/Type \/Page\b/g).length, 3);
    await pdf(path, patient);
    await client.query(`INSERT INTO glucose_readings(user_id,reading_date,slot,glucose_value,is_sample)
        VALUES ($1,$2,'After breakfast',450,true),($1,'2024-01-02','After lunch',300,true)`, [user.id, end]);
    const daily = `/reports/daily?date=${end}`;
    const expected = "Date,Time slot,Glucose (mg/dL)\r\n2024-03-30,Morning fasting,105\r\n2024-03-30,After lunch,105\r\n";
    assert.equal(await csv(daily, patient), expected);
    assert.equal(await csv(`${daily}&patientId=${user.id}`, doctor), expected);
    assert.equal((await csv(shared, doctor)).trim().split("\r\n").length, 120);
    for (const auth of [token, root, admin]) await request(`${shared}&format=csv`, 403, { auth });
    for (const auth of [token, root, admin]) await request(`${shared}&format=pdf`, 403, { auth });
    await request(`/sharing/${profile.user_id}`, 200, { auth: patient, method: "DELETE" });
    await request(`${shared}&format=pdf`, 403, { auth: doctor });
    await request(`${shared}&format=csv`, 403, { auth: doctor });
    await request(`/readings/${first.id}`, 200, { auth: patient, method: "DELETE" });
    const samples = await request(path, 200, { auth: patient });
    assert.equal(samples.eligible, true);
    assert.equal(samples.csvDays, 59);
    assert.equal(samples.csvEligible, false);
    await request(`${path}&format=csv`, 422, { auth: patient });
    await request("/reports/daily?date=2024-01-02&format=csv", 422, { auth: patient });
    await client.query("DELETE FROM glucose_readings WHERE user_id=$1 AND is_sample", [user.id]);
    await request(`${path}&format=pdf`, 422, { auth: patient });
});

test("pagination orders readings consistently and counts only the current user's rows", async () => {
    const auth = await register("pages@example.com");
    for (const day of ["01", "03", "02"]) await add(reading(`2020-01-${day}`, 110), auth);
    const first = await request("/readings?page=1&limit=2", 200, { auth });
    const second = await request("/readings?page=2&limit=2", 200, { auth });
    assert.equal(first.total, 3);
    assert.equal(first.totalPages, 2);
    assert.deepEqual(first.readings.map((r) => r.reading_date), ["2020-01-03", "2020-01-02"]);
    assert.deepEqual(second.readings.map((r) => r.reading_date), ["2020-01-01"]);
    for (const query of ["limit=101", "limit=0", "page=-1", "page=1.5", "page=1&page=2"]) {
        await request(`/readings?${query}`, 400, { auth });
    }
});

test("only the assigned doctor can view reports, and the patient can revoke access", async () => {
    await request("/auth/register", 400, {
        method: "POST", body: { name: "Test", email: "admin@example.com", password, role: "admin" },
    });
    const doctor = await register("doctor@example.com", "doctor");
    const other = await register("otherdoctor@example.com", "doctor");
    await approve(doctor, "TEST-1");
    await approve(other, "TEST-2");
    const patient = await register("patient@example.com", "patient");
    const entry = await add(reading("2020-04-11", 113), patient);
    const report = `/reports/daily?date=2020-04-11&patientId=${entry.user_id}`;
    const { contacts, doctorCode } = await request("/sharing", 200, { auth: doctor });
    assert.deepEqual(contacts, []);
    assert.match(doctorCode, /^[A-F0-9]{12}$/);
    await request(report, 403, { auth: doctor });
    await request("/sharing", 403, { method: "POST", body: { doctorCode }, auth: other });
    await request("/sharing", 201, { method: "POST", body: { doctorCode }, auth: patient });
    const assigned = await request("/sharing", 200, { auth: doctor });
    assert.deepEqual(assigned.contacts.map((user) => user.id), [entry.user_id]);
    assert.equal((await request(report, 200, { auth: doctor })).summary.average, "113.0");
    await request(report, 403, { auth: other });
    await request(report, 403, { auth: token });
    await request("/readings", 403, { auth: doctor });
    await request(`/readings/${entry.id}`, 403, { auth: doctor, method: "DELETE" });
    const doctors = await request("/sharing", 200, { auth: patient });
    const path = `/sharing/${doctors.contacts[0].id}`;
    await request(path, 404, { method: "DELETE", auth: token });
    await request(path, 200, { method: "DELETE", auth: patient });
    await request(report, 403, { auth: doctor });
    assert.deepEqual((await request("/sharing", 200, { auth: doctor })).contacts, []);
});

test("directory connections require the intended doctor's approval; a code supersedes any pending request", async () => {
    const patient = await register("directory-patient@example.test");
    const doctor = await register("directory-doctor@example.test", "doctor");
    const { doctorCode, profile } = await request("/doctor-profile", 200, { auth: doctor });
    const doctorId = profile.user_id;
    const post = (body, status, path = "/sharing") => request(path, status, { auth: patient, method: "POST", body });
    const directory = "/sharing/doctors";
    const list = async (auth = patient) => (await request(`${directory}?search=TeSt%20CaRe`, 200, { auth })).doctors;
    const find = async auth => (await list(auth)).find(row => row.id === doctorId);
    const preview = status => post({ doctorCode: doctorCode.toLowerCase() }, status, "/sharing/lookup");
    await request(directory, 401, { auth: null });
    await post({ doctorId }, 404);
    await preview(404);
    assert.ok(!(await find()));
    await approve(doctor, "TEST-DIRECTORY");
    for (const auth of [doctor, admin, root]) {
        await request(directory, 403, { auth });
        await request("/sharing/lookup", 403, { auth, method: "POST", body: { doctorCode } });
    }
    const publicProfile = { id: doctorId, name: "Test User", ...credentials, connected: false, pending: false };
    assert.deepEqual(await find(), publicProfile);
    assert.deepEqual((await preview(200)).doctor, publicProfile);
    const page = await request(`${directory}?search=USER&limit=1`, 200, { auth: patient });
    assert.equal(page.doctors.length, 1);
    assert.ok(page.total >= 3);
    assert.deepEqual((await request(`${directory}?search=nomatch`, 200, { auth: patient })).doctors, []);
    assert.deepEqual((await request("/sharing", 200, { auth: doctor })).contacts, []);
    await post({ doctorId, doctorCode }, 400);
    await post({ doctorId: -1 }, 400);
    const other = await register("request-other@example.test", "doctor");
    await approve(other, "REQUEST-OTHER");
    const { user } = await request("/session", 200, { auth: patient });
    const pending = async auth => (await request("/sharing/requests", 200, { auth })).requests;
    const decide = (id, auth, decision, status) => request(`/sharing/requests/${id}`, status,
        { auth, method: "PATCH", body: { decision } });
    const cancelled = (await post({ doctorId }, 201)).requestId;
    await post({ doctorId }, 409);
    assert.deepEqual(await find(), { ...publicProfile, pending: true });
    assert.deepEqual((await request("/sharing", 200, { auth: doctor })).contacts, []);
    assert.deepEqual((await request("/chats", 200, { auth: doctor })).chats, []);
    await request(`/readings?patientId=${user.id}`, 403, { auth: doctor });
    await request(`/reports/daily?date=2024-01-01&patientId=${user.id}`, 403, { auth: doctor });
    const [row] = await pending(doctor);
    assert.equal(row.patient_code, user.patient_code);
    assert.deepEqual(Object.keys(row).sort(), ["created_at", "id", "name", "patient_code"]);
    assert.equal((await pending(patient))[0].id, cancelled);
    assert.deepEqual(await pending(other), []);
    await decide(cancelled, other, "approved", 404);
    await decide(cancelled, patient, "approved", 403);
    await request(`/sharing/requests/${cancelled}`, 404, { auth: token, method: "DELETE" });
    await request(`/sharing/requests/${cancelled}`, 200, { auth: patient, method: "DELETE" });
    await decide(cancelled, doctor, "approved", 404);
    const declined = (await post({ doctorId }, 201)).requestId;
    await decide(declined, doctor, "declined", 200);
    assert.deepEqual(await pending(patient), []);
    await decide(declined, doctor, "approved", 404);
    await request(`/readings?patientId=${user.id}`, 403, { auth: doctor });
    const approved = (await post({ doctorId }, 201)).requestId;
    await decide(approved, doctor, "approved", 200);
    await decide(approved, doctor, "approved", 404);
    assert.deepEqual(await pending(doctor), []);
    await post({ doctorId }, 409);
    assert.equal((await find()).connected, true);
    assert.equal((await find(token)).connected, false);
    await post({ doctorCode }, 409);
    const first = (await request("/sharing", 200, { auth: doctor })).contacts[0];
    const readings = `/readings?patientId=${first.id}`;
    await request(readings, 200, { auth: doctor });
    await request(`/sharing/${doctorId}`, 200, { method: "DELETE", auth: patient });
    await request(readings, 403, { auth: doctor });
    assert.equal((await preview(200)).doctor.connected, false);
    const replaced = (await post({ doctorId }, 201)).requestId;
    await post({ doctorCode }, 201);
    assert.deepEqual(await pending(doctor), []);
    await decide(replaced, doctor, "approved", 404);
    const next = (await request("/sharing", 200, { auth: doctor })).contacts[0];
    assert.notEqual(next.access_id, first.access_id);
    await request(`/sharing/${doctorId}`, 200, { method: "DELETE", auth: patient });
    await request(`/admin/users/${doctorId}/status`, 200, { auth: admin, method: "PATCH", body: { is_active: false } });
    assert.ok(!(await find()));
    await preview(404);
    await post({ doctorId }, 404);
});

test("health details and consultation files are patient-owned and follow live sharing permission", async () => {
    const patient = await register("medical-patient@example.test");
    const doctor = await register("medical-dr@example.test", "doctor");
    await approve(doctor, "MEDICAL-DR");
    const { user } = await request("/session", 200, { auth: patient });
    const { profile: { user_id: doctorId } } = await request("/doctor-profile", 200, { auth: doctor });
    const path = "/profile/medical";
    const query = `?patientId=${user.id}`;
    const details = { blood_group: "AB-", height_cm: "171.5", weight_kg: "60.2", medical_conditions: "Test condition" };
    const save = (body, status = 200) => request(path, status, { auth: patient, method: "PUT", body });
    await save({ ...details, blood_group: "invalid" }, 400);
    await save({ ...details, height_cm: "301" }, 400);
    await save({ ...details, weight_kg: "-1" }, 400);
    await save({ ...details, medical_conditions: "a".repeat(2001) }, 400);
    await save(details);
    assert.deepEqual((await request(path, 200, { auth: patient })).profile, details);
    assert.deepEqual((await request(path, 200)).profile, {});
    for (const auth of [admin, root, doctor, token]) await request(path + query, 403, { auth });
    const upload = async (bytes, status, date = "2024-03-10") => {
        const form = new FormData();
        form.set("title", "Previous review");
        form.set("consultation_date", date);
        form.set("report", new Blob([bytes], { type: "image/png" }), "visit.png");
        const response = await fetch(`${baseURL}/api${path}/reports`, {
            method: "POST", body: form, headers: { Authorization: `Bearer ${patient}` },
        });
        const data = await response.json();
        assert.equal(response.status, status, data.message);
        return data;
    };
    const image = await require("qrcode").toBuffer("synthetic consultation");
    await upload("invalid file", 400);
    await upload(image, 400, "2024-02-31");
    await upload(Buffer.alloc(5242881), 413);
    const { id } = await upload(image, 201);
    const file = `${path}/reports/${id}`;
    const sharedFile = file + query;
    await request(file, 404, { auth: token });
    await request(file, 404, { auth: token, method: "DELETE" });
    const { requestId } = await request("/sharing", 201, { auth: patient, method: "POST", body: { doctorId } });
    await request(path + query, 403, { auth: doctor });
    await request(sharedFile, 403, { auth: doctor });
    await request(`/sharing/requests/${requestId}`, 200, { auth: doctor, method: "PATCH", body: { decision: "approved" } });
    const shared = await request(path + query, 200, { auth: doctor });
    assert.deepEqual(shared.profile, details);
    assert.equal(shared.reports[0].title, "Previous review");
    assert.equal(shared.reports[0].content, undefined);
    await request(path + query, 403, { auth: doctor, method: "PUT", body: details });
    await request(sharedFile, 403, { auth: doctor, method: "DELETE" });
    for (const [url, auth] of [[file, patient], [sharedFile, doctor]]) {
        const res = await fetch(`${baseURL}/api${url}`, { headers: { Authorization: `Bearer ${auth}` } });
        assert.equal(res.status, 200);
        assert.equal(res.headers.get("cache-control"), "no-store");
        assert.match(res.headers.get("content-disposition"), /^attachment;/);
        assert.deepEqual(Buffer.from(await res.arrayBuffer()), image);
    }
    await request(`/sharing/${doctorId}`, 200, { auth: patient, method: "DELETE" });
    await request(sharedFile, 403, { auth: doctor });
    await request(path + query, 403, { auth: doctor });
    await request(file, 200, { auth: patient, method: "DELETE" });
    await request(file, 404, { auth: patient });
    await save({ blood_group: "", height_cm: "", weight_kg: "", medical_conditions: "" });
    assert.deepEqual(Object.values((await request(path, 200, { auth: patient })).profile), [null, null, null, null]);
});

test("trend windows span leap day; doctor analytics isolate active grants, samples and follow-ups", async () => {
    const patient = await register("trend-patient@example.test");
    const doctor = await register("trend-doctor@example.test", "doctor");
    const overview = "/reports/overview?date=2024-03-08";
    const trends = "/reports/trends?date=2024-03-08&days=7";
    for (const auth of [patient, admin, root, doctor]) await request(overview, 403, { auth });
    await request("/reports/trends?date=2024-03-08&days=365", 400, { auth: patient });
    await request(trends, 403, { auth: admin });
    await approve(doctor, "TEST-TRENDS");
    const list = async () => (await request(overview, 200, { auth: doctor })).patients;
    const { doctorCode, profile } = await request("/doctor-profile", 200, { auth: doctor });
    const share = () => request("/sharing", 201, { method: "POST", body: { doctorCode }, auth: patient });
    const entry = await add(reading("2024-03-08", 140, "After dinner"), patient);
    const detail = `${trends}&patientId=${entry.user_id}`;
    await request(detail, 403, { auth: doctor });
    await request(detail, 403, { auth: token });
    assert.deepEqual(await list(), []);
    await share();
    for (const [date, value] of [["2024-02-23", 300], ["2024-02-24", 100], ["2024-03-01", 110],
        ["2024-03-02", 90], ["2024-03-08", 130], ["2024-03-09", 300]]) {
        await add(reading(date, value), patient);
    }
    const sample = await add(reading("2024-03-04", 500), patient);
    await client.query("UPDATE glucose_readings SET is_sample=true WHERE id=$1", [sample.id]);
    const report = await request(trends, 200, { auth: patient });
    assert.equal(report.start, "2024-02-24");
    assert.equal(report.end, "2024-03-08");
    assert.deepEqual(report.readings.map(row => row.glucose_value), [100, 110, 90, 500, 130, 140]);
    assert.deepEqual(await request(detail, 200, { auth: doctor }), report);
    const patients = await list();
    assert.equal(patients.length, 1);
    const row = patients[0];
    assert.equal(row.id, entry.user_id);
    assert.equal(row.latest, 140);
    assert.equal(row.latest_date, "2024-03-08");
    assert.equal(row.average, 120);
    assert.equal(row.previous, 105);
    assert.equal(row.days, 2);
    await client.query(`INSERT INTO doctor_advice
        (doctor_id,patient_id,report_access_id,title,description,category,priority,status,follow_up_date)
        VALUES ($1,$2,$3,'A','Review','Lifestyle','NORMAL','COMPLETED','2024-03-01'),
               ($1,$2,$3,'B','Review','Lifestyle','NORMAL','PENDING','2024-03-08')`,
    [profile.user_id, row.id, row.access_id]);
    assert.equal((await list())[0].follow_up, "2024-03-08");
    await request(`/sharing/${profile.user_id}`, 200, { method: "DELETE", auth: patient });
    assert.deepEqual(await list(), []);
    await request(detail, 403, { auth: doctor });
    await share();
    assert.equal((await list())[0].follow_up, null);
    const empty = await request("/reports/overview?date=2023-01-01", 200, { auth: doctor });
    assert.equal(empty.patients[0].average, null);
    assert.equal(empty.patients[0].days, 0);
});

test("migration preserves legacy accounts, readings and grants without approving a doctor", async () => {
    const { rows } = await client.query(`SELECT g.revoked_at, p.verification_status,r.glucose_value
        FROM report_access g JOIN doctor_profiles p ON g.doctor_id=p.user_id
        JOIN glucose_readings r ON r.user_id=g.patient_id WHERE g.patient_id=1`);
    assert.deepEqual(rows, [{ revoked_at: null, verification_status: "pending", glucose_value: 112 }]);
});

test("public role restrictions, four account types and administrative privacy boundaries", async () => {
    for (const role of ["admin", "super_admin", "SUPER_ADMIN"]) {
        await request("/auth/register", 400, { method: "POST", body: { name: "X", email: "x@example.com", password, role } });
    }
    const doctor = await register("pending@example.test", "doctor");
    for (const [auth, role] of [[doctor,"doctor"], [token,"patient"], [admin,"admin"], [root,"super_admin"]]) {
        assert.equal((await request("/session", 200, { auth })).user.role, role);
    }
    for (const auth of [root, admin]) {
        for (const path of ["/advice", "/readings", "/sharing", "/reports/daily?date=2020-01-01"]) {
            await request(path, 403, { auth });
        }
        await request("/sharing", 403, { auth, method: "POST", body: { doctorCode: "1234567890AB" } });
    }
    await request("/admin/admins", 403, { auth: admin, method: "POST" });
    await request("/admin/stats", 403, { auth: token });
    await request("/admin/users", 403, { auth: doctor });
    await request("/admin/settings", 403, { auth: admin });
    const stats = await request("/admin/stats", 200, { auth: root });
    assert.equal(stats.trend.length, 6);
    assert.ok(stats.pending > 0);
    assert.equal((await request("/admin/users?search=pending&role=doctor&verification=pending", 200,
        { auth: admin })).total, 1);
});

test("administrative patient records are read-only, scoped, paginated and audited", async () => {
    const patient = await register("record@example.test");
    const doctor = await register("record-dr@example.test", "doctor");
    const doctorId = (await request("/session", 200, { auth: doctor })).user.id;
    const item = await add(reading("2024-01-01", 99), patient);
    await add(reading("2024-01-02", 122), patient);
    const path = `/admin/patients/${item.user_id}/record`;
    for (const auth of [patient, doctor, token]) await request(path, 403, { auth });
    await request(`/admin/patients/${doctorId}/record`, 404, { auth: root });
    for (const auth of [admin, root]) {
        const result = await request(`${path}?page=2&limit=1`, 200, { auth });
        assert.equal(result.patient.email, "record@example.test");
        assert.equal(result.patient.password_hash, undefined);
        assert.deepEqual(result.summary, { total: 2, average: "110.5", highest: 122, lowest: 99, samples: 0 });
        assert.deepEqual(result.readings.map(row => row.id), [item.id]);
        await request(`/readings/${item.id}`, 403, { auth, method: "DELETE" });
        await request(`/readings?patientId=${item.user_id}`, 403, { auth });
    }
    const { events } = await request("/admin/audit?type=record", 200, { auth: root });
    assert.equal(events.filter(row => row.resource_id === item.user_id && row.action === "patient.record_viewed").length, 2);
    assert.deepEqual((await request("/sharing", 200, { auth: patient })).contacts, []);
});

test("contact edits validate phone and email, protect roles and revoke superseded login sessions", async () => {
    let patient = await register("profile-patient@example.test");
    const id = (await request("/session", 200, { auth: patient })).user.id;
    const edit = (body, status = 200) => request("/profile", status, { auth: patient, method: "PATCH", body });
    await edit({ phone: "not-a-number" }, 400);
    await edit({ phone: "12345678", role: "admin" }, 400);
    await edit({ name: "New Name", phone: "+91 98765 43210" });
    const { user } = await request("/session", 200, { auth: patient });
    assert.equal(user.phone, "+919876543210");
    assert.equal(user.name, "New Name");
    await edit({ email: "another@example.test" }, 403);
    await edit({ email: "admin@example.test", password }, 409);
    const updated = await edit({ email: "Change@Example.test", password });
    await request("/session", 401, { auth: patient });
    patient = updated.token;
    assert.equal((await request("/session", 200, { auth: patient })).user.email, "change@example.test");
    assert.ok(await login("change@example.test"));
    const path = `/admin/users/${id}/profile`;
    for (const auth of [admin, patient]) await request(path, 403, { auth, method: "PATCH", body: { name: "Denied" } });
    await request(path, 400, { auth: root, method: "PATCH", body: { name: "Denied", is_active: false } });
    await request(path, 200, { auth: root, method: "PATCH", body: { phone: "", email: "revised@example.test" } });
    await request("/session", 401, { auth: patient });
    patient = await login("revised@example.test");
    assert.equal((await request("/session", 200, { auth: patient })).user.phone, null);
    await request("/profile", 403, { auth: admin, method: "PATCH", body: { name: "No" } });
});

test("super admin edits to doctor credentials require fresh verification before patient access", async () => {
    const doctor = await register("contact-doctor@example.test", "doctor");
    await approve(doctor, "CONTACT-DR");
    const { doctorCode, profile } = await request("/doctor-profile", 200, { auth: doctor });
    const id = profile.user_id;
    const patient = await register("contact-sharing@example.test");
    await request("/sharing", 201, { auth: patient, method: "POST", body: { doctorCode } });
    await request("/profile", 200, { auth: doctor, method: "PATCH", body: { phone: "9876543210" } });
    const path = `/admin/doctors/${id}`;
    assert.equal((await request(path, 200, { auth: admin })).profile.phone, "9876543210");
    assert.equal((await request("/sharing", 200, { auth: doctor })).contacts.length, 1);
    const body = { ...credentials, registration_number: "REVISED-DR", submission: profile.submission };
    await request(path, 403, { auth: admin, method: "PUT", body });
    await request(path, 200, { auth: root, method: "PUT", body });
    await request(path, 409, { auth: root, method: "PUT", body });
    await request("/sharing", 403, { auth: doctor });
    const revised = (await request(path, 200, { auth: root })).profile;
    assert.equal(revised.verification_status, "pending");
    assert.equal(revised.registration_number, "REVISED-DR");
    await request(path, 200, { auth: admin, method: "PATCH", body: {
        reviewed: true, submission: revised.submission, decision: "verified", note: "Checked changes",
    } });
    await request("/sharing", 200, { auth: doctor });
    await request(`/admin/users/${id}/profile`, 200, { auth: root, method: "PATCH", body: { name: "Corrected" } });
    await request("/sharing", 403, { auth: doctor });
});

test("pending doctors cannot receive grants or read private data, review must be current", async () => {
    const doctor = await register("review@example.test", "doctor");
    const { profile, doctorCode } = await request("/doctor-profile", 200, { auth: doctor });
    const inbox = await request("/notifications", 200, { auth: admin });
    assert.ok(inbox.notifications.some(n => n.type === "verification" && n.reference_id === profile.user_id));
    await request("/sharing", 403, { auth: doctor });
    await request("/sharing", 404, { method: "POST", body: { doctorCode } });
    await request("/advice?patientId=1", 403, { auth: doctor });
    await request("/reports/daily?patientId=1&date=2020-01-01", 403, { auth: doctor });
    const path = `/admin/doctors/${profile.user_id}`;
    const review = { decision: "verified", reviewed: true, note: "Reviewed", submission: 0 };
    await request(path, 400, { auth: admin, method: "PATCH", body: review });
    await request("/doctor-profile", 200, { auth: doctor, method: "PUT",
        body: { ...credentials, registration_number: "TEST-3", verification_status: "verified" } });
    await request(path, 409, { auth: admin, method: "PATCH", body: review });
    await request(path, 200, { auth: root, method: "PATCH",
        body: { ...review, decision: "rejected", submission: 1 } });
    await request("/sharing", 403, { auth: doctor });
    await approve(doctor, "TEST-4");
    assert.ok((await request("/notifications", 200, { auth: doctor })).unread >= 2);
    assert.equal((await request(path, 200, { auth: admin })).profile.verification_status, "verified");
});

test("Super Admin administration, status changes, token invalidation and audit events", async () => {
    const { user } = await request("/admin/admins", 201, { auth: root, method: "POST",
        body: { name: "Test", email: "status@example.com", password } });
    const superId = (await request("/session", 200, { auth: root })).user.id;
    const change = (id, auth, status, active) => request(`/admin/users/${id}/status`, status,
        { auth, method: "PATCH", body: { is_active: active } });
    await change(superId, root, 403, false);
    await change(superId, admin, 403, false);
    await change(user.id, admin, 403, false);
    await request(`/admin/admins/${user.id}`, 200, { auth: root, method: "PATCH",
        body: { name: "Updated", email: "updated@example.com" } });
    const old = await login("updated@example.com");
    await change(user.id, root, 200, false);
    await request("/session", 401, { auth: old });
    await request("/auth/login", 403, { method: "POST", body: { email: "updated@example.com", password } });
    await change(user.id, root, 200, true);
    await request("/session", 401, { auth: old });
    assert.ok(await login("updated@example.com"));
    await request("/admin/settings", 200, { auth: root, method: "PATCH", body: { days: 7 } });
    assert.equal((await request("/admin/settings", 200, { auth: root })).days, 7);
    const logs = await request("/admin/audit?type=account", 200, { auth: root });
    assert.ok(logs.events.some(row => row.action === "account.deactivated" && row.resource_id === user.id));
    await request("/admin/audit?type=sharing", 400, { auth: admin });
});

test("advice is scoped to its grant, with revisions, acknowledgment, replies, reminders and revocation", async () => {
    const doctor = await register("advice@example.test", "doctor");
    await approve(doctor, "TEST-5");
    const patient = await register("care@example.test");
    const { doctorCode } = await request("/doctor-profile", 200, { auth: doctor });
    const item = await add(reading("2020-07-14", 101), patient);
    const patientId = item.user_id;
    const today = (await client.query("SELECT CURRENT_DATE AS today")).rows[0].today;
    const body = { patient_id: patientId, reading_id: item.id, title: "Test entry", description: "Synthetic observation",
        category: "General health", follow_up_date: today };
    const post = (path, auth, body, status = 201) => request(path, status, { auth, method: "POST", body });
    await post("/advice", doctor, body, 403);
    await post("/sharing", patient, { doctorCode });
    await post("/advice", doctor, { ...body, reading_id: 1 }, 400);
    await post("/advice", doctor, { ...body, patient_id: 1 }, 403);
    const list = `/advice?patientId=${patientId}`;
    assert.equal((await request(`/readings?patientId=${patientId}`, 200, { auth: doctor })).total, 1);
    const { advice } = await post("/advice", doctor, body);
    const summary = await request("/advice/summary", 200, { auth: patient });
    assert.equal(summary.doctors, 1);
    assert.equal(summary.unread, 1);
    assert.equal(summary.next_date, today);
    assert.equal(summary.recent[0].title, body.title);
    const path = `/advice/${advice.id}`;
    await request(path, 404, { auth: token });
    await request(path, 403, { auth: root });
    await request(path, 403, { auth: patient, method: "PATCH", body: { title: "Invalid" } });
    await request(path, 200, { auth: doctor, method: "PATCH", body: { priority: "IMPORTANT" } });
    assert.equal((await request(path, 200, { auth: patient })).revisions[0].previous_content.priority, "NORMAL");
    for (const status of ["READ", "ACKNOWLEDGED"]) {
        await request(`${path}/status`, 200, { auth: patient, method: "PATCH", body: { status } });
    }
    await post(`${path}/responses`, patient, { message: "Test reply" });
    await post(`${path}/responses`, doctor, { message: "Response" });
    assert.equal((await request(path, 200, { auth: doctor })).responses.length, 2);
    const inbox = async auth => request("/notifications", 200, { auth });
    const notifications = await inbox(patient);
    assert.equal((await inbox(patient)).unread, notifications.unread);
    for (const type of ["advice","updated","response","follow_up"]) {
        assert.ok(notifications.notifications.some(row => row.type === type));
    }
    await request(`/notifications/${notifications.notifications[0].id}/read`, 404, { method: "PATCH", auth: token });
    await request("/notifications/read-all", 200, { method: "PATCH", auth: patient });
    assert.equal((await inbox(patient)).unread, 0);
    await request(`/sharing/${advice.doctor_id}`, 200, { auth: patient, method: "DELETE" });
    await request(list, 403, { auth: doctor });
    await request(`/readings?patientId=${patientId}`, 403, { auth: doctor });
    await post("/advice", doctor, body, 403);
    await request(path, 403, { auth: doctor });
    await request(path, 403, { auth: doctor, method: "PATCH", body: { title: "Denied" } });
    await post(`${path}/responses`, patient, { message: "Denied" }, 403);
    await post(`${path}/responses`, doctor, { message: "Denied" }, 403);
    assert.equal((await request(path, 200, { auth: patient })).advice.active, false);
    await request(`${path}/status`, 200, { auth: patient, method: "PATCH", body: { status: "COMPLETED" } });
    const notices = await inbox(doctor);
    for (const type of ["grant","acknowledgment","response","revocation"]) {
        assert.ok(notices.notifications.some(row => row.type === type));
    }
    await post("/sharing", patient, { doctorCode });
    assert.deepEqual((await request(list, 200, { auth: doctor })).advice, []);
    await request(path, 403, { auth: doctor });
    await post("/advice", doctor, { ...body, report_access_id: advice.report_access_id }, 403);
    const next = await post("/advice", doctor, body);
    await request(`/advice/${next.advice.id}/status`, 200, { auth: doctor, method: "PATCH", body: { status: "ARCHIVED" } });
    await post(`/advice/${next.advice.id}/responses`, patient, { message: "Denied" }, 409);
});

test("direct chat belongs to one grant; revocation closes both senders and hides the doctor's history", async () => {
    const patient = await register("chat@example.test");
    const doctor = await register("chat-dr@example.test", "doctor");
    const other = await register("other-chat-dr@example.test", "doctor");
    await request("/chats", 403, { auth: other });
    await approve(doctor, "TEST-CHAT");
    await approve(other, "TEST-OTHER-CHAT");
    const { doctorCode, profile } = await request("/doctor-profile", 200, { auth: doctor });
    const grant = async () => {
        await request("/sharing", 201, { auth: patient, method: "POST", body: { doctorCode } });
        return (await request("/sharing", 200, { auth: patient })).contacts[0].access_id;
    };
    const list = async auth => (await request("/chats", 200, { auth })).chats;
    const id = await grant();
    const path = `/chats/${id}`;
    const send = (auth, message, status = 201) => request(path, status, {
        auth, method: "POST", body: { message, sender_role: "doctor", access_id: 0 },
    });
    const mark = (auth, through, status = 200) => request(`${path}/read`, status, {
        auth, method: "PATCH", body: { through },
    });
    for (const auth of [other, token, admin, root]) {
        await request(path, 403, { auth });
        await send(auth, "Blocked", 403);
        await mark(auth, 1, 403);
    }
    await send(doctor, "  ", 400);
    await send(patient, "a".repeat(3001), 400);
    const { sent } = await send(patient, "  First  ");
    assert.equal(sent.sender_role, "patient");
    await send(patient, "Second");
    assert.equal((await list(doctor))[0].unread, 2);
    assert.equal((await request("/chats/unread", 200, { auth: doctor })).unread, 2);
    assert.equal((await mark(patient, sent.id)).marked, 0);
    assert.equal((await mark(doctor, sent.id)).marked, 1);
    assert.equal((await list(doctor))[0].unread, 1);
    await send(doctor, "Answer");
    assert.equal((await list(patient))[0].unread, 1);
    await request(`/sharing/${profile.user_id}`, 200, { auth: patient, method: "DELETE" });
    assert.deepEqual(await list(doctor), []);
    assert.equal((await request("/chats/unread", 200, { auth: doctor })).unread, 0);
    await request(path, 403, { auth: doctor });
    await mark(doctor, sent.id, 403);
    for (const auth of [patient, doctor]) await send(auth, "Too late", 403);
    const archive = await request(path, 200, { auth: patient });
    assert.equal(archive.chat.active, false);
    assert.deepEqual(archive.messages.map(m => m.message), ["First", "Second", "Answer"]);
    const next = await grant();
    assert.notEqual(id, next);
    await request(path, 403, { auth: doctor });
    for (const auth of [patient, doctor]) {
        await send(auth, "Old thread", 403);
        assert.deepEqual((await request(`/chats/${next}`, 200, { auth })).messages, []);
    }
    await client.query(`INSERT INTO chat_messages(access_id,sender_role,message)
        SELECT $1,'doctor',i::text FROM generate_series(1,52) AS i`, [next]);
    const latest = await request(`/chats/${next}`, 200, { auth: patient });
    assert.equal(latest.hasMore, true);
    assert.equal(latest.messages.length, 50);
    const older = await request(`/chats/${next}?before=${latest.messages[0].id}`, 200, { auth: patient });
    assert.deepEqual(older.messages.map(m => m.message), ["1", "2"]);
    assert.equal(older.hasMore, false);
});

test("paused grants are excluded from active shares and doctor access until reactivation", async () => {
    const patient = await register("pause@example.test");
    const doctor = await register("pause-dr@example.test", "doctor");
    await approve(doctor, "TEST-PAUSE");
    const { doctorCode } = await request("/doctor-profile", 200, { auth: doctor });
    const { user } = await request("/session", 200, { auth: patient });
    const count = async () => (await request("/admin/stats", 200, { auth: admin })).grants;
    const original = await count();
    await request("/sharing", 201, { auth: patient, method: "POST", body: { doctorCode } });
    assert.equal(await count(), original + 1);
    const chat = `/chats/${(await request("/chats", 200, { auth: doctor })).chats[0].access_id}`;
    const status = is_active => request(`/admin/users/${user.id}/status`, 200, {
        auth: admin, method: "PATCH", body: { is_active },
    });
    await status(false);
    assert.equal(await count(), original);
    assert.deepEqual((await request("/sharing", 200, { auth: doctor })).contacts, []);
    await request(chat, 403, { auth: doctor });
    await request(chat, 403, { auth: doctor, method: "POST", body: { message: "Paused" } });
    await request(`/advice?patientId=${user.id}`, 403, { auth: doctor });
    await request(`/readings?patientId=${user.id}`, 403, { auth: doctor });
    await status(true);
    assert.equal(await count(), original + 1);
    await request("/session", 401, { auth: patient });
    const logs = await request("/admin/audit?type=sharing", 200, { auth: root });
    assert.ok(logs.events.some(event => event.action === "access.granted" && event.actor_id === user.id));
});

test("daily reminder goes only to active patients with fewer than four entries, once per day", async () => {
    const today = (await client.query("SELECT CURRENT_DATE AS today")).rows[0].today;
    const partial = await register("partial@example.test");
    const full = await register("full@example.test");
    const inactive = await register("inactive@example.test");
    const inactiveId = (await request("/session", 200, { auth: inactive })).user.id;
    await request(`/admin/users/${inactiveId}/status`, 200, {
        auth: admin, method: "PATCH", body: { is_active: false },
    });
    for (const slot of slots) await add(reading(today, 99, slot), full);
    for (const slot of slots.slice(0, 3)) await add(reading(today, 91, slot), partial);
    await sendReadingReminders(client);
    assert.equal(await sendReadingReminders(client), 0);
    const { rows } = await client.query(`SELECT u.email, u.role, u.is_active FROM notifications n
        JOIN users u ON n.user_id=u.id WHERE n.type='daily_readings' AND n.reminder_date=CURRENT_DATE`);
    assert.ok(rows.every(row => row.role === "patient" && row.is_active));
    assert.ok(rows.some(row => row.email === "partial@example.test"));
    assert.ok(rows.some(row => row.email === "first@example.com"));
    assert.ok(!rows.some(row => row.email === "full@example.test"));
    const inbox = await request("/notifications", 200, { auth: partial });
    assert.equal(inbox.notifications.filter(item => item.type === "daily_readings").length, 1);
});

test("Redis caches only authorized reports and invalidates all ranges on writes", { skip: !redisUrl }, async t => {
    const cache = createReportCache(redisUrl);
    t.after(() => {
        delete app.locals.reportCache;
        cache.close();
    });
    await cache.ready();
    app.locals.reportCache = cache;
    const patient = await register("cached@example.test");
    const doctor = await register("cached-dr@example.test", "doctor");
    await approve(doctor, "TEST-CACHE");
    const { doctorCode, profile } = await request("/doctor-profile", 200, { auth: doctor });
    const { user } = await request("/session", 200, { auth: patient });
    assert.equal(user.report_version, undefined);
    const date = "2024-04-15";
    const daily = `/reports/daily?date=${date}`;
    const monthly = `/reports/monthly?date=${date}`;
    const previous = "/reports/previous-month?date=2024-05-02";
    const shared = `${daily}&patientId=${user.id}`;
    const report = async (path, cache, auth = patient) => (await request(path, 200, { auth, cache })).summary;
    assert.equal((await report(daily, "MISS")).total_readings, 0);
    assert.equal((await report(daily, "HIT")).total_readings, 0);
    const entry = await add(reading(date, 91), patient);
    for (const path of [daily, monthly, previous]) {
        assert.equal((await report(path, "MISS")).highest, 91);
        assert.equal((await report(path, "HIT")).highest, 91);
    }
    assert.equal((await report(daily, "MISS", token)).total_readings, 0);
    await request(shared, 403, { auth: doctor });
    await request("/sharing", 201, { auth: patient, method: "POST", body: { doctorCode } });
    assert.equal((await report(shared, "HIT", doctor)).highest, 91);
    await request(`/sharing/${profile.user_id}`, 200, { auth: patient, method: "DELETE" });
    await request(shared, 403, { auth: doctor });

    // A disconnected API cannot remove Redis keys. On reconnect, old results must stay inaccessible.
    delete app.locals.reportCache;
    await request(`/readings/${entry.id}`, 200, {
        method: "PUT", auth: patient, body: reading("2024-04-16", 101),
    });
    assert.equal((await report(previous, "BYPASS")).highest, 101);
    app.locals.reportCache = cache;
    assert.equal((await report(daily, "MISS")).total_readings, 0);
    assert.equal((await report(monthly, "MISS")).total_readings, 0);
    assert.equal((await report(previous, "MISS")).highest, 101);
    await request(`/readings/${entry.id}`, 200, { method: "DELETE", auth: patient });
    assert.equal((await report(previous, "MISS")).total_readings, 0);
});

test("BullMQ registers a daily scheduler and processes a reminder with no patient data in the job",
    { skip: !redisUrl, timeout: 20000 }, async t => {
        const auth = await register("worker@example.test");
        const { worker, queue, close } = await startWorker({
            db: client, url: redisUrl, name: `sweety-test-${randomUUID()}`,
        });
        t.after(async () => {
            try {
                await queue.obliterate({ force: true });
            } finally {
                await close();
            }
        });
        const scheduler = await queue.getJobScheduler("daily-readings");
        assert.equal(scheduler.pattern, "0 20 * * *");
        const completed = once(worker, "completed", { signal: AbortSignal.timeout(8000) });
        await queue.add("daily-readings", {});
        const [job] = await completed;
        assert.deepEqual(job.data, {});
        const inbox = await request("/notifications", 200, { auth });
        assert.equal(inbox.notifications[0].type, "daily_readings");
    });

test("two-factor enrollment, replay rejection, recovery and session rotation", async () => {
    const email = "two-factor@example.test";
    let auth = await register(email);
    const post = (action, body, status = 200) => request(`/security/2fa/${action}`, status, {
        auth, method: "POST", body,
    });
    const signIn = (code, status = 200) => request("/auth/login", status, {
        auth: null, method: "POST", body: { email, password, code },
    });
    const status = () => request("/security/2fa", 200, { auth });
    assert.equal((await status()).enabled, false);
    await post("setup", { password: "wrong" }, 403);
    const setup = await post("setup", { password });
    assert.ok(setup.qr.startsWith("data:image/png;base64,"));
    assert.ok((await signIn()).token);
    const otp = new TOTP({ secret: setup.secret });
    await post("enable", { code: "bad" }, 400);
    const now = Date.now();
    const first = otp.generate({ timestamp: now });
    const enabled = await post("enable", { code: first });
    assert.equal(new Set(enabled.recoveryCodes).size, 8);
    await request("/session", 401, { auth });
    auth = enabled.token;
    assert.deepEqual(await status(), { enabled: true, remaining: 8, recentRecovery: false, google: false });
    await post("setup", { password }, 409);
    assert.deepEqual(await signIn(), { requiresTwoFactor: true });
    await signIn(first, 400);
    const code = otp.generate({ timestamp: now + 30000 });
    const verified = await signIn(code);
    await request("/session", 200, { auth: verified.token });
    await signIn(code, 400);
    await post("disable", { password, code }, 400);
    const next = await post("regenerate", { password, code: enabled.recoveryCodes[0] });
    await request("/session", 401, { auth: verified.token });
    await signIn(enabled.recoveryCodes[1], 400);
    const backup = next.recoveryCodes[0];
    auth = (await signIn(backup)).token;
    await signIn(backup, 400);
    assert.deepEqual(await status(), { enabled: true, remaining: 7, recentRecovery: true, google: false });
    await post("disable", { password: "wrong" }, 403);
    const disabled = await post("disable", { password });
    await request("/session", 401, { auth });
    auth = disabled.token;
    assert.equal((await status()).enabled, false);
    assert.ok((await signIn()).token);
});

test("an expired setup or someone else's setup cannot enable two-factor authentication", async () => {
    const auth = await register("expired-setup@example.test", "doctor");
    const { secret } = await request("/security/2fa/setup", 200, { auth, method: "POST", body: { password } });
    const body = { code: new TOTP({ secret }).generate() };
    await request("/security/2fa/enable", 409, { auth: token, method: "POST", body });
    const { user } = await request("/session", 200, { auth });
    await client.query("UPDATE account_two_factor SET setup_expires_at=now() WHERE user_id=$1", [user.id]);
    await request("/security/2fa/enable", 409, { auth, method: "POST", body });
    assert.ok(await login(user.email));
});

test("Google verifies signed identities and preserves role, approval, deactivation and 2FA checks", async t => {
    const original = process.env.GOOGLE_CLIENT_ID;
    t.after(() => {
        if (original === undefined) delete process.env.GOOGLE_CLIENT_ID;
        else process.env.GOOGLE_CLIENT_ID = original;
    });
    const google = (body, status = 200) => request("/auth/google", status, { auth: null, method: "POST", body });
    delete process.env.GOOGLE_CLIENT_ID;
    assert.equal((await request("/auth/google/config", 200, { auth: null })).clientId, null);
    await google({}, 503);
    const audience = "123-test.apps.googleusercontent.com";
    process.env.GOOGLE_CLIENT_ID = audience;
    // Substitute only the certificate endpoint; exercise the actual Google JWT verifier.
    const { privateKey, publicKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
    t.mock.method(OAuth2Client.prototype, "getFederatedSignonCertsAsync", async () => ({
        certs: { test: publicKey.export({ type: "spki", format: "pem" }) },
    }));
    const signed = claims => jwt.sign({
        iss: "https://accounts.google.com", aud: audience, sub: "patient-sub", email_verified: true,
        name: "Demo Patient", email: "Google@example.test", ...claims,
    }, privateKey, { algorithm: "RS256", keyid: "test", expiresIn: "1h" });
    const credential = signed({});
    await google({ credential: signed({ aud: "another-client" }) }, 403);
    await google({ credential: signed({ email_verified: false }) }, 403);
    await google({ credential: signed({ email: "admin@example.test" }) }, 409);
    await google({ credential, role: "super_admin" }, 400);
    const prompt = await google({ credential });
    assert.deepEqual(prompt, { needsRegistration: true, name: "Demo Patient", email: "google@example.test" });
    const patient = await google({ credential, role: "patient", email: "admin@example.test" });
    assert.equal(patient.user.email, prompt.email);
    assert.equal(patient.user.role, "patient");
    assert.deepEqual((await google({ credential, role: "doctor" })).user, patient.user);
    await request("/auth/login", 401, { method: "POST", body: { email: prompt.email, password } });
    const other = signed({ sub: "doctor-sub", email: "google-dr@example.test", name: "Demo Doctor" });
    const doctor = await google({ credential: other, role: "doctor", verification_status: "verified" });
    const profile = await request("/doctor-profile", 200, { auth: doctor.token });
    assert.equal(profile.profile.verification_status, "pending");
    assert.match(profile.doctorCode, /^[A-F0-9]{12}$/);
    await request("/sharing", 403, { auth: doctor.token });
    await request(`/admin/users/${doctor.user.id}/status`, 200, {
        method: "PATCH", auth: admin, body: { is_active: false },
    });
    await google({ credential: other }, 403);
    const setup = (credential, status) => request("/security/2fa/setup", status, {
        auth: patient.token, method: "POST", body: { credential },
    });
    await setup(other, 403);
    const { secret } = await setup(credential, 200);
    const totp = new TOTP({ secret });
    const now = Date.now();
    await request("/security/2fa/enable", 200, {
        auth: patient.token, method: "POST", body: { code: totp.generate({ timestamp: now }) },
    });
    assert.deepEqual(await google({ credential }), { requiresTwoFactor: true });
    const verified = await google({ credential, code: totp.generate({ timestamp: now + 30000 }) });
    assert.equal((await request("/session", 200, { auth: verified.token })).user.id, patient.user.id);
});

function resetMail(t) {
    const inbox = [];
    app.locals.mailer = { async sendMail({ to, text }) {
        inbox.push({ email: to.address, code: text.match(/\b\d{6}\b/)?.[0] });
    } };
    t.after(() => { delete app.locals.mailer; });
    return inbox;
}

function reset(action, body, status = action === "request" ? 202 : 200) {
    return request(`/auth/password-reset/${action}`, status, { auth: null, method: "POST", body });
}

test("reset email goes only to eligible accounts; a verified patient reset is single-use and retains 2FA", async t => {
    const email = "reset-patient@example.test";
    const auth = await register(email);
    const { secret } = await request("/security/2fa/setup", 200, { auth, method: "POST", body: { password } });
    const enabled = await request("/security/2fa/enable", 200, {
        auth, method: "POST", body: { code: new TOTP({ secret }).generate() },
    });
    await reset("request", { email: "missing@example.test" }, 503);
    const inbox = resetMail(t);
    const result = await reset("request", { email: ` ${email.toUpperCase()} ` });
    assert.deepEqual(Object.keys(result), ["message"]);
    for (const address of ["unknown@example.test", "admin@example.test", "root@example.test",
        "inactive@example.test", "google@example.test", email]) {
        assert.deepEqual(await reset("request", { email: address, role: "patient" }), result);
    }
    assert.equal(inbox.length, 1);
    assert.equal(inbox[0].email, email);
    const { code } = inbox[0];
    assert.match(code, /^\d{6}$/);
    await reset("verify", { email: "admin@example.test", code }, 400);
    const { resetToken } = await reset("verify", { email, code });
    await reset("verify", { email, code }, 400);
    await request("/session", 401, { auth: resetToken });
    const updated = "changed-test-password";
    const body = { resetToken, password: updated, confirmPassword: updated };
    await reset("complete", { ...body, confirmPassword: "mismatch" }, 400);
    await reset("complete", { ...body, email: "admin@example.test" });
    await reset("complete", body, 400);
    await request("/session", 401, { auth: enabled.token });
    await request("/auth/login", 401, { method: "POST", body: { email, password } });
    const next = await request("/auth/login", 200, { method: "POST", body: { email, password: updated } });
    assert.deepEqual(next, { requiresTwoFactor: true });
    await request("/session", 200, { auth: admin });
});

test("doctor reset rejects expired codes, exhausted attempts and expired reset grants", async t => {
    const inbox = resetMail(t);
    const email = "reset-doctor@example.test";
    const auth = await register(email, "doctor");
    const { user } = await request("/session", 200, { auth });
    const age = () => client.query(`UPDATE password_resets SET requested_at=now()-interval '15 minutes',
        expires_at=now()-interval '1 minute' WHERE user_id=$1`, [user.id]);
    const send = async () => {
        await reset("request", { email });
        return inbox.at(-1).code;
    };
    const first = await send();
    const wrong = first === "000000" ? "111111" : "000000";
    for (let i = 0; i < 5; i++) await reset("verify", { email, code: wrong }, 400);
    await reset("verify", { email, code: first }, 400);
    await age();
    const second = await send();
    await age();
    await reset("verify", { email, code: second }, 400);
    const verify = async () => reset("verify", { email, code: await send() });
    const expired = await verify();
    await age();
    const updated = "doctor-new-password";
    const body = { password: updated, confirmPassword: updated };
    await reset("complete", { ...body, ...expired }, 400);
    await reset("complete", { ...body, ...await verify() });
    await request("/session", 401, { auth });
    const signedIn = await request("/auth/login", 200, { method: "POST", body: { email, password: updated } });
    assert.equal(signedIn.user.id, user.id);
    assert.equal(signedIn.user.role, "doctor");
    await request("/sharing", 403, { auth: signedIn.token });
});

test("repeated unsuccessful sign-ins are throttled", async () => {
    for (let attempt = 0; attempt <= 15; attempt++) {
        const response = await fetch(`${baseURL}/api/auth/login`, {
            method: "POST", headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ email: "absent@example.test", password }),
        });
        await response.json();
        if (response.status === 429) {
            assert.ok(Number(response.headers.get("retry-after")) > 0);
            return;
        }
        assert.equal(response.status, 401);
    }
    assert.fail("The login limit did not trigger");
});
