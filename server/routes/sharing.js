const express = require("express");
const pool = require("../db");
const auth = require("../middleware/authMiddleware");
const { allow, verifiedDoctor, activeGrants } = require("../middleware/permissions");
const { transaction, audit, notify, check, integer, pagination, patientCode } = require("../lib");

const router = express.Router();
router.use(auth, allow("doctor", "patient"), verifiedDoctor);

router.get("/", async (req, res) => {
    const doctor = req.user.role === "doctor";
    const { rows } = await pool.query(
        doctor
            ? `SELECT p.id, p.name, p.email, p.created_at, a.granted_at, a.id AS access_id
               ${activeGrants} AND a.doctor_id=$1 ORDER BY p.name,p.id`
            : `SELECT u.id, u.name, u.email, u.is_active, dp.specialization, dp.verification_status,
                      a.granted_at, a.revoked_at, a.id AS access_id FROM report_access a
               JOIN users u ON u.id = a.doctor_id JOIN doctor_profiles dp ON dp.user_id=u.id
               WHERE a.patient_id=$1 ORDER BY a.id DESC`,
        [req.user.id]
    );
    res.json({ contacts: rows.filter(row => !row.revoked_at), history: doctor ? [] : rows,
        doctorCode: req.user.doctor_code });
});

router.get("/requests", async (req, res) => {
    const incoming = req.user.role === "doctor";
    const { rows } = await pool.query(`
        SELECT r.id, r.created_at, u.name, u.id AS account_id
        FROM connection_requests r JOIN users u ON u.id=${incoming ? "r.patient_id" : "r.doctor_id"}
        WHERE ${incoming ? "r.doctor_id" : "r.patient_id"}=$1 AND r.status='pending'
        ${incoming ? "AND u.is_active AND u.role='patient'" : ""}
        ORDER BY r.id DESC`, [req.user.id]);
    res.json({ requests: rows.map(({ account_id, ...row }) =>
        incoming ? { ...row, patient_code: patientCode(account_id) } : row) });
});

async function grantAccess(db, patient, doctor, actor) {
    const added = await db.query(
        `INSERT INTO report_access (patient_id, doctor_id) VALUES ($1,$2)
         ON CONFLICT DO NOTHING RETURNING id`, [patient, doctor]);
    check(added.rowCount, "This doctor already has access.", 409);
    const id = added.rows[0].id;
    await audit(db, actor, "access.granted", "sharing", id);
    return id;
}

router.patch("/requests/:id", allow("doctor"), async (req, res) => {
    const id = integer(req.params.id);
    const { decision } = req.body ?? {};
    check(["approved", "declined"].includes(decision), "Approve or decline the request.");
    await transaction(async db => {
        const { rows: [request] } = await db.query(`
            SELECT r.patient_id, d.name FROM connection_requests r
            JOIN users p ON p.id=r.patient_id AND p.is_active AND p.role='patient'
            JOIN users d ON d.id=r.doctor_id AND d.is_active AND d.role='doctor'
            JOIN doctor_profiles dp ON dp.user_id=d.id AND dp.verification_status='verified'
            WHERE r.id=$1 AND r.doctor_id=$2 AND r.status='pending'
            FOR SHARE OF p,d,dp`, [id, req.user.id]);
        check(request, "Pending request not found.", 404);
        // Only one decision, cancellation or code-based connection can win.
        const result = await db.query(`UPDATE connection_requests SET status=$2,resolved_at=now()
            WHERE id=$1 AND status='pending'`, [id, decision]);
        check(result.rowCount, "This request is no longer pending.", 409);
        if (decision === "approved") await grantAccess(db, request.patient_id, req.user.id, req.user.id);
        await audit(db, req.user.id, `connection.${decision}`, "sharing", id);
        await notify(db, request.patient_id, "connection", id, `Connection ${decision}`,
            `${request.name} ${decision} your request. Check My doctors for access details.`);
    });
    res.json({ message: `Connection ${decision}.` });
});

router.use(allow("patient"));

router.delete("/requests/:id", async (req, res) => {
    const id = integer(req.params.id);
    await transaction(async db => {
        const cancelled = await db.query(`UPDATE connection_requests SET status='cancelled',resolved_at=now()
            WHERE id=$1 AND patient_id=$2 AND status='pending'`, [id, req.user.id]);
        check(cancelled.rowCount, "Request no longer pending. Refresh My doctors to check access.", 404);
        await audit(db, req.user.id, "connection.cancelled", "sharing", id);
    });
    res.json({ message: "Connection request cancelled." });
});

const approvedDoctors = `FROM users u JOIN doctor_profiles dp ON dp.user_id=u.id
    WHERE u.role='doctor' AND u.is_active AND dp.verification_status='verified'`;
const publicProfile = `u.id, u.name, dp.specialization, dp.qualification, dp.experience_years,
    EXISTS (SELECT 1 FROM report_access a WHERE a.patient_id=$1 AND a.doctor_id=u.id
            AND a.revoked_at IS NULL) AS connected,
    EXISTS (SELECT 1 FROM connection_requests r WHERE r.patient_id=$1 AND r.doctor_id=u.id
            AND r.status='pending') AS pending`;

function doctorCode(value) {
    check(typeof value === "string" && /^[a-f0-9]{12}$/i.test(value.trim()),
        "Enter the 12-character code from your doctor.");
    return value.trim().toUpperCase();
}

router.get("/doctors", async (req, res) => {
    const { search = "" } = req.query;
    check(typeof search === "string" && search.length <= 120 && !search.includes("\0"), "Invalid doctor search.");
    const { page, limit, offset } = pagination(req.query);
    const { rows } = await pool.query(
        `SELECT ${publicProfile}, count(*) OVER()::int AS total ${approvedDoctors}
         AND (strpos(lower(u.name),lower($2)) > 0 OR strpos(lower(dp.specialization),lower($2)) > 0)
         ORDER BY lower(u.name), u.id LIMIT $3 OFFSET $4`,
        [req.user.id, search.trim(), limit, offset]);
    res.json({ doctors: rows.map(({ total, ...profile }) => profile), total: rows[0]?.total ?? 0, page, limit });
});

// Keep codes out of URLs and return the same limited profile as the directory.
router.post("/lookup", async (req, res) => {
    const { rows } = await pool.query(
        `SELECT ${publicProfile} ${approvedDoctors} AND u.doctor_code=$2`,
        [req.user.id, doctorCode(req.body?.doctorCode)]);
    check(rows.length, "No active, approved doctor found with this code.", 404);
    res.json({ doctor: rows[0] });
});

router.post("/", async (req, res) => {
    const { doctorId, doctorCode: code } = req.body ?? {};
    check((doctorId === undefined) !== (code === undefined), "Choose one doctor or enter a doctor code.");
    const byId = doctorId !== undefined;
    const identifier = byId ? integer(doctorId) : doctorCode(code);
    const patient = req.user.id;
    const result = await transaction(async db => {
        // Serialize directory requests and code shares for this patient across browser tabs.
        const account = await db.query(`SELECT id FROM users WHERE id=$1 AND role='patient'
            AND is_active AND session_version=$2 FOR NO KEY UPDATE`, [patient, req.sessionVersion]);
        check(account.rowCount, "Session no longer active.", 401);
        const { rows } = await db.query(
            `SELECT u.id, u.name ${approvedDoctors}
             AND ${byId ? "u.id" : "u.doctor_code"}=$1 FOR SHARE`, [identifier]);
        check(rows.length, byId ? "This doctor is no longer available." : "No active, approved doctor found with this code.", 404);
        const doctor = rows[0];
        if (byId) {
            const existing = await db.query(`SELECT 1 FROM report_access
                WHERE patient_id=$1 AND doctor_id=$2 AND revoked_at IS NULL`, [patient, doctor.id]);
            check(!existing.rowCount, "This doctor already has access.", 409);
            const { rows: [request] } = await db.query(`INSERT INTO connection_requests(patient_id,doctor_id)
                VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id`, [patient, doctor.id]);
            check(request, "A connection request is already pending.", 409);
            await audit(db, patient, "connection.requested", "sharing", request.id);
            await notify(db, doctor.id, "connection", request.id, "New connection request",
                "Review this patient's request on your dashboard.");
            return { message: `Request sent to ${doctor.name}. Waiting for approval.`, requestId: request.id };
        }
        await db.query(`UPDATE connection_requests SET status='code',resolved_at=now()
            WHERE patient_id=$1 AND doctor_id=$2 AND status='pending'`, [patient, doctor.id]);
        const accessId = await grantAccess(db, patient, doctor.id, patient);
        await notify(db, doctor.id, "grant", accessId, "Report access granted", "A patient has shared their reports.");
        return { message: `Reports shared with ${doctor.name}.` };
    });
    res.status(201).json(result);
});

router.delete("/:doctorId", async (req, res) => {
    const { doctorId } = req.params;
    if (!/^[1-9]\d*$/.test(doctorId) || Number(doctorId) > 2147483647) {
        return res.status(400).json({ message: "Invalid doctor ID." });
    }
    await transaction(async db => {
        const removed = await db.query(
            `UPDATE report_access SET revoked_at=now() WHERE patient_id=$1 AND doctor_id=$2
             AND revoked_at IS NULL RETURNING id`, [req.user.id, doctorId]);
        check(removed.rowCount, "Access not found.", 404);
        const accessId = removed.rows[0].id;
        await audit(db, req.user.id, "access.revoked", "sharing", accessId);
        await notify(db, doctorId, "revocation", accessId, "Report access revoked",
            "A patient ended sharing. Their reports and conversations are no longer available.");
    });
    res.json({ message: "Report access removed." });
});

module.exports = router;
