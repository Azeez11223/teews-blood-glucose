const express = require("express");
const auth = require("../middleware/authMiddleware");
const { allow, verifiedDoctor, activeGrants, grantFor, withPatient } = require("../middleware/permissions");
const { check, integer, text, transaction, notify } = require("../lib");
const { isCalendarDate } = require("../dates");

const router = express.Router();
router.use(auth, allow("patient", "doctor"), verifiedDoctor);

const categories = [
    "General health", "Diet and nutrition", "Physical activity", "Lifestyle",
    "Glucose monitoring", "Follow-up consultation", "Medication-related guidance",
];
const priorities = ["NORMAL", "IMPORTANT", "URGENT"];
const progress = ["PENDING", "READ", "ACKNOWLEDGED", "COMPLETED"];

async function content(db, body, patientId, existing = {}) {
    const fields = { ...existing, ...body };
    const title = text(fields.title, "Title", 140);
    const description = text(fields.description, "Description", 5000);
    const observation = fields.observation == null ? null : text(fields.observation, "Observation", 2000);
    const { category, priority = "NORMAL", follow_up_date: date = null } = fields;
    check(categories.includes(category), "Choose a valid category.");
    check(priorities.includes(priority), "Choose a valid priority.");
    if (date !== null) {
        check(isCalendarDate(date), "Choose a valid follow-up date.");
        if (date !== existing.follow_up_date) {
            const { rows } = await db.query("SELECT CURRENT_DATE AS today");
            check(date >= rows[0].today, "Follow-up dates cannot be in the past.");
        }
    }
    const reading = fields.reading_id == null ? null : integer(fields.reading_id);
    if (reading) {
        const owner = await db.query(
            "SELECT id FROM glucose_readings WHERE user_id=$1 AND id=$2 FOR KEY SHARE", [patientId, reading]);
        check(owner.rowCount, "Select a reading for this patient.");
    }
    return [title, description, observation, category, priority, date, reading];
}

const selectAdvice = `
    SELECT a.*, d.name AS doctor_name, dp.specialization, dp.verification_status,
           (g.revoked_at IS NULL AND d.is_active AND dp.verification_status='verified') AS active,
           (SELECT count(*)::int FROM advice_responses r WHERE r.advice_id=a.id) AS replies
    FROM doctor_advice a JOIN report_access g ON g.id=a.report_access_id
    JOIN users d ON d.id=a.doctor_id JOIN doctor_profiles dp ON dp.user_id=d.id`;

router.get("/", async (req, res) => {
    const { rows } = await withPatient(req, (db, patient, grant) => db.query(
        `${selectAdvice} WHERE a.patient_id=$1 AND ($2::int IS NULL OR g.id=$2)
         ORDER BY a.updated_at DESC, a.id DESC`, [patient, grant ?? null]));
    res.json({ advice: rows });
});

// The dashboard needs counts and recent titles, not the patient's entire history.
router.get("/summary", allow("patient"), async (req, res) => {
    const summary = await withPatient(req, async (db, patient) => {
        const { rows } = await db.query(`
            WITH records AS (
                SELECT status, follow_up_date >= CURRENT_DATE AND status NOT IN ('ARCHIVED','COMPLETED') AS upcoming,
                       follow_up_date FROM doctor_advice WHERE patient_id=$1
            )
            SELECT count(*) FILTER (WHERE status='PENDING')::int AS unread,
                   count(*) FILTER (WHERE upcoming)::int AS upcoming,
                   min(follow_up_date) FILTER (WHERE upcoming) AS next_date,
                   (SELECT count(*)::int ${activeGrants} AND a.patient_id=$1) AS doctors
            FROM records`, [patient]);
        const recent = await db.query(`SELECT a.id, a.title, d.name AS doctor_name, a.priority
            FROM doctor_advice a JOIN users d ON d.id=a.doctor_id WHERE a.patient_id=$1
            ORDER BY a.created_at DESC,a.id DESC LIMIT 3`, [patient]);
        return { ...rows[0], recent: recent.rows };
    });
    res.json(summary);
});

// The grant on the original record matters: re-sharing starts a new conversation.
async function thread(req, work, write = true) {
    return transaction(async db => {
        const doctor = req.user.role === "doctor";
        const { rows } = await db.query(
            `${selectAdvice} WHERE a.id=$1 AND ${doctor ? "a.doctor_id" : "a.patient_id"}=$2
             ${write ? "FOR UPDATE OF a" : ""}`, [integer(req.params.id), req.user.id]);
        const advice = rows[0];
        check(advice, "Advice not found.", 404);
        if (doctor) await grantFor(db, advice.patient_id, advice.doctor_id, advice.report_access_id);
        return work(db, advice);
    });
}

router.get("/:id", async (req, res) => {
    const result = await thread(req, async (db, advice) => {
        const responses = await db.query(`SELECT r.*, u.name AS sender_name, u.role AS sender_role
            FROM advice_responses r JOIN users u ON u.id=r.sender_id
            WHERE advice_id=$1 ORDER BY r.id`, [advice.id]);
        const revisions = await db.query(`SELECT * FROM advice_revisions
            WHERE advice_id=$1 ORDER BY id DESC`, [advice.id]);
        return { advice, responses: responses.rows, revisions: revisions.rows };
    }, false);
    res.json(result);
});

router.post("/", allow("doctor"), async (req, res) => {
    const patient = integer(req.body?.patient_id);
    const advice = await transaction(async db => {
        const expected = req.body.report_access_id;
        const { id: grant } = await grantFor(db, patient, req.user.id, expected == null ? null : integer(expected));
        const values = await content(db, req.body, patient);
        const { rows } = await db.query(
            `INSERT INTO doctor_advice(doctor_id,patient_id,report_access_id,title,description,
                observation,category,priority,follow_up_date,reading_id)
             VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *`,
            [req.user.id, patient, grant, ...values]);
        await notify(db, patient, "advice", rows[0].id, "New doctor advice", "Open Doctor advice to review it.");
        return rows[0];
    });
    res.status(201).json({ advice, message: "Advice sent." });
});

router.patch("/:id", allow("doctor"), async (req, res) => {
    const editable = ["title", "description", "category", "priority", "observation", "follow_up_date", "reading_id"];
    const keys = Object.keys(req.body ?? {});
    check(keys.length && keys.every(key => editable.includes(key)), "Only advice content can be edited.");
    const advice = await thread(req, async (db, item) => {
        check(item.status !== "ARCHIVED", "Archived advice is read-only.", 409);
        const values = await content(db, req.body, item.patient_id, item);
        const previous = Object.fromEntries([...editable, "status"].map(key => [key, item[key]]));
        await db.query(`INSERT INTO advice_revisions(advice_id, previous_content, updated_by)
                        VALUES($1,$2,$3)`, [item.id, previous, req.user.id]);
        const { rows } = await db.query(`UPDATE doctor_advice SET title=$1, description=$2,
            observation=$3, category=$4, priority=$5, follow_up_date=$6, reading_id=$7,
            status='PENDING', updated_at=now() WHERE id=$8 RETURNING *`, [...values, item.id]);
        await notify(db, item.patient_id, "updated", item.id, "Advice updated", "Review the updated advice.");
        return rows[0];
    });
    res.json({ advice, message: "Advice updated." });
});

router.patch("/:id/status", async (req, res) => {
    const status = req.body?.status;
    const advice = await thread(req, async (db, item) => {
        check(item.status !== "ARCHIVED", "Archived advice is read-only.", 409);
        if (req.user.role === "doctor") {
            check(status === "ARCHIVED", "Only the patient can update progress.", 403);
        } else {
            check(progress.indexOf(status) > progress.indexOf(item.status), "Invalid progress change.");
        }
        const { rows } = await db.query(`UPDATE doctor_advice SET status=$1, updated_at=now()
            WHERE id=$2 RETURNING *`, [status, item.id]);
        if (status === "ACKNOWLEDGED" && item.active) {
            await notify(db, item.doctor_id, "acknowledgment", item.id,
                "Advice acknowledged", "A patient acknowledged your advice.");
        }
        return rows[0];
    });
    res.json({ advice, message: "Status updated." });
});

router.post("/:id/responses", async (req, res) => {
    const message = text(req.body?.message, "Message", 3000);
    await thread(req, async (db, item) => {
        if (req.user.role === "patient") {
            await grantFor(db, item.patient_id, item.doctor_id, item.report_access_id);
        }
        check(item.status !== "ARCHIVED", "Archived advice is read-only.", 409);
        await db.query("INSERT INTO advice_responses(advice_id,sender_id,message) VALUES($1,$2,$3)",
            [item.id, req.user.id, message]);
        await db.query("UPDATE doctor_advice SET updated_at=now() WHERE id=$1", [item.id]);
        const recipient = req.user.role === "patient" ? item.doctor_id : item.patient_id;
        await notify(db, recipient, "response", item.id, "New reply", "You have a new message in an advice conversation.");
    });
    res.status(201).json({ message: "Reply sent." });
});

module.exports = router;
