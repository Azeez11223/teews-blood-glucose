const express = require("express");
const auth = require("../middleware/authMiddleware");
const pool = require("../db");
const { check, integer, pagination } = require("../lib");

const router = express.Router();
router.use(auth);

// The inbox is polled while signed in. A unique key makes concurrent reminder checks idempotent.
router.get("/", async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const { id, role } = req.user;
    if (role === "patient") {
        await pool.query(`INSERT INTO notifications(user_id,type,reference_id,title,message,reminder_date)
            SELECT patient_id,'follow_up',id,'Upcoming follow-up','Check your follow-up list.',follow_up_date
            FROM doctor_advice WHERE patient_id=$1 AND status NOT IN ('ARCHIVED','COMPLETED')
              AND follow_up_date BETWEEN CURRENT_DATE AND CURRENT_DATE +
                (SELECT setting_value FROM system_settings WHERE setting_key='follow_up_days')
            ON CONFLICT DO NOTHING`, [id]);
    }
    const { rows } = await pool.query(`SELECT * FROM notifications WHERE user_id=$1
        ORDER BY id DESC LIMIT $2 OFFSET $3`, [id, limit, offset]);
    const counts = await pool.query(`SELECT count(*)::int AS total,
        count(*) FILTER (WHERE NOT is_read)::int AS unread FROM notifications WHERE user_id=$1`, [id]);
    res.json({ notifications: rows, page, limit, ...counts.rows[0] });
});

router.patch("/read-all", async (req, res) => {
    await pool.query("UPDATE notifications SET is_read=true WHERE user_id=$1 AND NOT is_read", [req.user.id]);
    res.json({ message: "All notifications marked as read." });
});

router.patch("/:id/read", async (req, res) => {
    const updated = await pool.query("UPDATE notifications SET is_read=true WHERE user_id=$1 AND id=$2",
        [req.user.id, integer(req.params.id)]);
    check(updated.rowCount, "Notification not found.", 404);
    res.json({ message: "Notification marked as read." });
});

module.exports = router;
