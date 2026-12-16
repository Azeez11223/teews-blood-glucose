const express = require("express");
const bcrypt = require("bcrypt");
const pool = require("../db");
const auth = require("../middleware/authMiddleware");
const { allow, activeGrants } = require("../middleware/permissions");
const { check, integer, text, accountFields, pagination, transaction, audit, notify } = require("../lib");

const router = express.Router();
const superOnly = allow("super_admin");
router.use(auth, allow("admin", "super_admin"));

router.get("/stats", async (req, res) => {
    const { rows } = await pool.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE role='patient')::int AS patients,
        count(*) FILTER (WHERE role='doctor')::int AS doctors,
        count(*) FILTER (WHERE role='admin')::int AS admins,
        count(*) FILTER (WHERE is_active)::int AS active,
        count(*) FILTER (WHERE NOT is_active)::int AS inactive,
        count(*) FILTER (WHERE verification_status='verified')::int AS verified,
        count(*) FILTER (WHERE verification_status='pending')::int AS pending,
        (SELECT count(*)::int ${activeGrants}) AS grants,
        (SELECT count(*)::int FROM report_access WHERE revoked_at IS NOT NULL) AS revoked
        FROM users u LEFT JOIN doctor_profiles dp ON dp.user_id=u.id`);
    const stats = rows[0];
    if (req.user.role === "super_admin") {
        const counts = await pool.query(`SELECT count(*)::int AS advice,
            count(*) FILTER (WHERE status='COMPLETED')::int AS completed,
            (SELECT count(*)::int FROM advice_responses) AS responses FROM doctor_advice`);
        Object.assign(stats, counts.rows[0]);
        const trend = await pool.query(`SELECT to_char(m,'Mon YYYY') AS month, count(u.id)::int AS registrations
            FROM generate_series(date_trunc('month',CURRENT_DATE)-interval '5 months',
                date_trunc('month',CURRENT_DATE),interval '1 month') m
            LEFT JOIN users u ON u.created_at>=m AND u.created_at<m+interval '1 month'
            GROUP BY m ORDER BY m`);
        stats.trend = trend.rows;
    }
    res.json(stats);
});

router.get("/users", async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { role = "", status = "", verification = "", search = "" } = req.query;
    const roles = req.user.role === "super_admin"
        ? ["patient", "doctor", "admin", "super_admin"] : ["patient", "doctor"];
    check(!role || roles.includes(role), "Invalid role filter.");
    check(["", "active", "inactive"].includes(status), "Invalid status filter.");
    check(["", "verified", "pending", "rejected"].includes(verification), "Invalid review filter.");
    check(typeof search === "string" && !search.includes("\0") && search.length <= 150, "Invalid search.");
    const { rows } = await pool.query(
        `SELECT u.id,u.name,u.email,u.role,u.is_active,u.created_at,dp.specialization,
                dp.verification_status,dp.verified_at,dp.verified_by, count(*) OVER()::int AS total
         FROM users u LEFT JOIN doctor_profiles dp ON dp.user_id=u.id
         WHERE u.role=ANY($1::text[]) AND ($2='' OR u.is_active=($2='active'))
           AND ($3='' OR dp.verification_status=$3)
           AND strpos(lower(u.name || ' ' || u.email),lower($4))>0
         ORDER BY u.id DESC LIMIT $5 OFFSET $6`,
        [role ? [role] : roles, status, verification, search.trim(), limit, offset]);
    res.json({ users: rows, page, limit, total: rows[0]?.total ?? 0 });
});

router.get("/doctors/:id", async (req, res) => {
    const { rows } = await pool.query(
        `SELECT dp.*,u.name,u.email,u.is_active,reviewer.name AS reviewer
         FROM doctor_profiles dp JOIN users u ON u.id=dp.user_id
         LEFT JOIN users reviewer ON reviewer.id=dp.verified_by WHERE dp.user_id=$1`,
        [integer(req.params.id)]);
    check(rows.length, "Profile not found.", 404);
    res.json({ profile: rows[0] });
});

router.patch("/doctors/:id", async (req, res) => {
    const id = integer(req.params.id);
    const { decision, submission, reviewed, note } = req.body ?? {};
    check(["verified", "rejected"].includes(decision), "Choose approve or reject.");
    check(reviewed === true, "Confirm that you reviewed the submitted credentials.");
    const review = text(note, "Review note", 500);
    await transaction(async db => {
        const { rows } = await db.query(
            `SELECT dp.* FROM doctor_profiles dp JOIN users u ON u.id=dp.user_id
             WHERE dp.user_id=$1 AND u.role='doctor' AND u.is_active FOR UPDATE OF dp`, [id]);
        const profile = rows[0];
        check(profile, "Active doctor not found.", 404);
        check(profile.verification_status === "pending" && profile.submission === submission,
            "Profile changed. Reopen it before reviewing.", 409);
        check(profile.registration_number && profile.qualification && profile.specialization &&
            profile.experience_years !== null, "The doctor must complete the profile first.");
        await db.query(`UPDATE doctor_profiles SET verification_status=$1, verified_by=$2,
            verified_at=now(), review_note=$3 WHERE user_id=$4`, [decision, req.user.id, review, id]);
        await audit(db, req.user.id, `verification.${decision}`, "verification", id);
        await notify(db, id, "verification", id,
            decision === "verified" ? "Profile approved" : "Profile needs changes",
            "Open your professional profile to see the review.");
    });
    res.json({ message: decision === "verified" ? "Doctor approved." : "Profile returned for changes." });
});

router.patch("/users/:id/status", async (req, res) => {
    const target = integer(req.params.id);
    const active = req.body?.is_active;
    check(typeof active === "boolean", "Choose an account status.");
    await transaction(async db => {
        const { rows } = await db.query("SELECT role,is_active FROM users WHERE id=$1 FOR UPDATE", [target]);
        const user = rows[0];
        check(user, "Account not found.", 404);
        // Super Admin accounts cannot be deactivated, including the last active one.
        check(user.role !== "super_admin" && (user.role !== "admin" || req.user.role === "super_admin"),
            "You cannot modify this account.", 403);
        check(user.is_active !== active, "Account already has this status.", 409);
        await db.query("UPDATE users SET is_active=$1, session_version=session_version+1 WHERE id=$2",
            [active, target]);
        await audit(db, req.user.id, active ? "account.activated" : "account.deactivated", "account", target);
    });
    res.json({ message: active ? "Account activated." : "Account deactivated. Sessions revoked." });
});

router.get("/audit", async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const types = ["account", "verification"];
    if (req.user.role === "super_admin") types.push("sharing", "setting");
    const type = req.query.type;
    check(!type || types.includes(type), "Invalid event type.");
    const { rows } = await pool.query(
        `SELECT a.*,u.name AS actor_name,count(*) OVER()::int AS total FROM audit_logs a
         LEFT JOIN users u ON u.id=a.actor_id WHERE a.resource_type=ANY($1::text[])
         AND ($2::boolean OR u.role IN ('patient','doctor','admin'))
         ORDER BY a.id DESC LIMIT $3 OFFSET $4`,
        [type ? [type] : types, req.user.role === "super_admin", limit, offset]);
    res.json({ events: rows, page, limit, total: rows[0]?.total ?? 0 });
});

router.post("/admins", superOnly, async (req, res) => {
    check(req.body?.role === undefined || req.body.role === "admin", "Only Admin accounts can be created.");
    const { name, email, password } = accountFields(req.body, true);
    const hash = await bcrypt.hash(password, 12);
    const user = await transaction(async db => {
        const { rows } = await db.query(`INSERT INTO users(name,email,password_hash,role)
            VALUES($1,$2,$3,'admin') RETURNING id,name,email,role`, [name, email, hash]);
        await audit(db, req.user.id, "role.assigned.admin", "account", rows[0].id);
        return rows[0];
    });
    res.status(201).json({ user, message: "Admin account created." });
});

router.patch("/admins/:id", superOnly, async (req, res) => {
    const id = integer(req.params.id);
    const name = text(req.body?.name, "Name", 100);
    const email = text(req.body?.email, "Email", 150).toLowerCase();
    check(/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email), "Enter a valid email address.");
    check(Object.keys(req.body).every(key => ["name", "email"].includes(key)), "Only name and email can be edited.");
    await transaction(async db => {
        const updated = await db.query(`UPDATE users SET name=$1,email=$2,session_version=session_version+1
            WHERE id=$3 AND role='admin'`, [name, email, id]);
        check(updated.rowCount, "Admin not found.", 404);
        await audit(db, req.user.id, "admin.updated", "account", id);
    });
    res.json({ message: "Admin details updated." });
});

router.get("/settings", superOnly, async (req, res) => {
    const { rows } = await pool.query("SELECT setting_value AS days FROM system_settings WHERE setting_key='follow_up_days'");
    res.json(rows[0]);
});

router.patch("/settings", superOnly, async (req, res) => {
    const days = integer(req.body?.days, 0, 30);
    await transaction(async db => {
        const result = await db.query(`UPDATE system_settings SET setting_value=$1,updated_by=$2,updated_at=now()
            WHERE setting_key='follow_up_days' RETURNING id`, [days, req.user.id]);
        await audit(db, req.user.id, "reminder.window.updated", "setting", result.rows[0].id);
    });
    res.json({ message: "Reminder window updated." });
});

module.exports = router;
