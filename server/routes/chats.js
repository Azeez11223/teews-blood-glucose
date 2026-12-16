const express = require("express");
const auth = require("../middleware/authMiddleware");
const { allow, verifiedDoctor, grantTables, grantActive } = require("../middleware/permissions");
const { check, integer, text, transaction } = require("../lib");
const pool = require("../db");

const router = express.Router();
router.use(auth, allow("patient", "doctor"), verifiedDoctor);

// Patients retain their own archives. Doctors cannot even list a closed thread.
function scope(role) {
    const doctor = role === "doctor";
    const peer = doctor ? "p" : "d";
    return {
        fields: `a.id AS access_id, a.revoked_at, (${grantActive}) AS active,
                 ${peer}.name, ${peer}.email`,
        where: doctor ? `a.doctor_id=$1 AND ${grantActive}` : "a.patient_id=$1",
    };
}

// The collapsed header only needs a count, not the user's contact list.
router.get("/unread", async (req, res) => {
    const { where } = scope(req.user.role);
    const { rows } = await pool.query(
        `SELECT count(*)::int AS unread ${grantTables}
         JOIN chat_messages m ON m.access_id=a.id
         WHERE ${where} AND m.sender_role<>$2 AND NOT m.is_read`, [req.user.id, req.user.role]);
    res.json(rows[0]);
});

router.get("/", async (req, res) => {
    const { fields, where } = scope(req.user.role);
    const { rows } = await pool.query(
        `SELECT ${fields},
            (SELECT created_at FROM chat_messages WHERE access_id=a.id ORDER BY id DESC LIMIT 1) AS last_at,
            (SELECT count(*)::int FROM chat_messages
             WHERE access_id=a.id AND sender_role<>$2 AND NOT is_read) AS unread
         ${grantTables} WHERE ${where}
         ORDER BY active DESC, last_at DESC NULLS LAST, a.id DESC`, [req.user.id, req.user.role]);
    res.json({ chats: rows });
});

function withChat(req, work) {
    const accessId = integer(req.params.accessId);
    const { fields, where } = scope(req.user.role);
    return transaction(async db => {
        // Keep the permission check and operation atomic with revocation or suspension.
        const { rows } = await db.query(
            `SELECT ${fields} ${grantTables} WHERE ${where} AND a.id=$2
             FOR SHARE OF a, p, d, dp`, [req.user.id, accessId]);
        check(rows.length, "This chat is no longer available.", 403);
        return work(db, rows[0]);
    });
}

router.get("/:accessId", async (req, res) => {
    const before = req.query.before === undefined ? null : integer(req.query.before);
    const page = await withChat(req, async (db, chat) => {
        const { rows } = await db.query(
            `SELECT id, sender_role, message, created_at, is_read FROM chat_messages
             WHERE access_id=$1 AND ($2::int IS NULL OR id<$2) ORDER BY id DESC LIMIT 51`,
            [chat.access_id, before]);
        return { chat, messages: rows.slice(0, 50).reverse(), hasMore: rows.length > 50 };
    });
    res.json(page);
});

router.post("/:accessId", async (req, res) => {
    const message = text(req.body?.message, "Message", 3000);
    const sent = await withChat(req, async (db, chat) => {
        check(chat.active, "Sharing has ended or is paused. This chat is read-only.", 403);
        const { rows } = await db.query(
            `INSERT INTO chat_messages(access_id, sender_role, message) VALUES ($1,$2,$3)
             RETURNING id, sender_role, message, created_at, is_read`,
            [chat.access_id, req.user.role, message]);
        return rows[0];
    });
    res.status(201).json({ sent });
});

router.patch("/:accessId/read", async (req, res) => {
    const through = integer(req.body?.through);
    const result = await withChat(req, (db, chat) => db.query(
        `UPDATE chat_messages SET is_read=true
         WHERE access_id=$1 AND sender_role<>$2 AND id<=$3 AND NOT is_read`,
        [chat.access_id, req.user.role, through]));
    res.json({ marked: result.rowCount });
});

module.exports = router;
