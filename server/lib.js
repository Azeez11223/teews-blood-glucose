const pool = require("./db");

function check(condition, message, status = 400) {
    if (!condition) throw Object.assign(new Error(message), { publicStatus: status });
}

function integer(value, min = 1, max = 2147483647) {
    const valid = Number.isInteger(value) || (typeof value === "string" && /^\d+$/.test(value));
    check(valid && Number(value) >= min && Number(value) <= max, `Expected an integer from ${min} to ${max}.`);
    return Number(value);
}

// The account primary key is permanent, unique, and assigned on every signup path.
function patientCode(id) {
    return `PAT-${String(id).padStart(8, "0")}`;
}

function text(value, label, max) {
    check(typeof value === "string" && !value.includes("\0") && value.trim() && value.trim().length <= max,
        `${label} is required (up to ${max} characters).`);
    return value.trim();
}

function emailAddress(value) {
    const email = text(value, "Email", 150).toLowerCase();
    check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid email address.");
    return email;
}

function validatePassword(password, privileged = false) {
    const min = privileged ? 12 : 6;
    check(typeof password === "string" && password.trim().length >= min && Buffer.byteLength(password) <= 72,
        `Password must be at least ${min} characters and at most 72 bytes.`);
    return password;
}

function accountFields(body, privileged = false) {
    const name = text(body?.name, "Name", 100);
    const email = emailAddress(body?.email);
    const password = validatePassword(body.password, privileged);
    return { name, email, password };
}

function pagination(query) {
    const page = integer(query.page ?? 1, 1, 10000000);
    const limit = integer(query.limit ?? 20, 1, 100);
    return { page, limit, offset: (page - 1) * limit };
}

async function transaction(work) {
    const client = await pool.connect();
    try {
        await client.query("BEGIN");
        const result = await work(client);
        await client.query("COMMIT");
        return result;
    } catch (error) {
        await client.query("ROLLBACK");
        throw error;
    } finally {
        client.release();
    }
}

function audit(db, actor, action, resource, id) {
    return db.query(`INSERT INTO audit_logs(actor_id, action, resource_type, resource_id)
                     VALUES ($1, $2, $3, $4)`, [actor, action, resource, id]);
}

function notify(db, userId, type, reference, title, message) {
    return db.query(`INSERT INTO notifications(user_id, type, reference_id, title, message)
                     VALUES ($1,$2,$3,$4,$5)`, [userId, type, reference, title, message]);
}

function notifyReviewers(db, userId) {
    return db.query(`INSERT INTO notifications(user_id, type, reference_id, title, message)
        SELECT id, 'verification', $1, 'Doctor review required', 'Review the pending profile in Doctors.'
        FROM users WHERE is_active AND role IN ('admin','super_admin')`, [userId]);
}

module.exports = { check, integer, patientCode, text, emailAddress, validatePassword, accountFields, pagination, transaction, audit, notify, notifyReviewers };
