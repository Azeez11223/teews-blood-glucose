const express = require("express");
const pool = require("../db");
const auth = require("../middleware/authMiddleware");
const { allow, verifiedDoctor, activeGrants } = require("../middleware/permissions");
const { transaction, audit, notify, check } = require("../lib");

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

router.use(allow("patient"));

router.post("/", async (req, res) => {
    const code = req.body?.doctorCode;
    if (typeof code !== "string" || !/^[a-f0-9]{12}$/i.test(code.trim())) {
        return res.status(400).json({ message: "Enter the 12-character code from your doctor." });
    }
    const doctor = await transaction(async db => {
        const { rows } = await db.query(
            `SELECT u.id, u.name FROM users u JOIN doctor_profiles dp ON dp.user_id=u.id
             WHERE u.role='doctor' AND u.doctor_code=$1 AND u.is_active
             AND dp.verification_status='verified' FOR SHARE`, [code.trim().toUpperCase()]);
        check(rows.length, "No active, approved doctor found with this code.", 404);
        const doctor = rows[0];
        const added = await db.query(
            `INSERT INTO report_access (patient_id, doctor_id) VALUES ($1,$2)
             ON CONFLICT DO NOTHING RETURNING id`, [req.user.id, doctor.id]);
        check(added.rowCount, "This doctor already has access.", 409);
        const accessId = added.rows[0].id;
        await audit(db, req.user.id, "access.granted", "sharing", accessId);
        await notify(db, doctor.id, "grant", accessId, "Report access granted", "A patient has shared their reports.");
        return doctor;
    });
    res.status(201).json({ message: `Reports shared with ${doctor.name}.` });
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
