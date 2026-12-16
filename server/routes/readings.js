const express = require("express");
const pool = require("../db");
const auth = require("../middleware/authMiddleware");
const { isCalendarDate } = require("../dates");
const { allow, verifiedDoctor, withPatient } = require("../middleware/permissions");
const { pagination } = require("../lib");

const router = express.Router();
const slots = ["Morning fasting", "After breakfast", "After lunch", "After dinner"];
router.use(auth, allow("patient", "doctor"), verifiedDoctor);

router.param("id", (req, res, next, id) => {
    if (!/^[1-9]\d*$/.test(id) || Number(id) > 2147483647) {
        return res.status(400).json({ message: "Invalid reading ID." });
    }
    next();
});

function validateReading(date, slot, value) {
    if (!isCalendarDate(date)) return "Please enter a valid date (YYYY-MM-DD).";
    if (!slots.includes(slot)) return "Please select a valid time slot.";
    if (value == null || (typeof value === "string" && !value.trim())) {
        return "Please enter a glucose value.";
    }
    const number = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
    if (!Number.isInteger(number) || number < 40 || number > 600) {
        return "Value must be a whole number between 40 and 600 mg/dL.";
    }
}

async function saveReading(req, res) {
    const { reading_date: date, slot, glucose_value: value } = req.body ?? {};
    const { id } = req.params;
    const error = validateReading(date, slot, value);
    if (error) return res.status(400).json({ message: error });

    const { rows } = await pool.query("SELECT CURRENT_DATE AS today");
    if (date > rows[0].today) {
        return res.status(400).json({ message: "Date cannot be in the future." });
    }

    const params = [req.user.id, date, slot, Number(value)];
    try {
        const result = id
            ? await pool.query(
                `UPDATE glucose_readings SET reading_date = $2, slot = $3, glucose_value = $4
                 WHERE user_id = $1 AND id = $5 RETURNING *`, [...params, id])
            : await pool.query(
                `INSERT INTO glucose_readings (user_id, reading_date, slot, glucose_value)
                 VALUES ($1, $2, $3, $4) RETURNING *`, params);
        if (!result.rowCount) return res.status(404).json({ message: "Reading not found." });
        await req.app.locals.reportCache?.clear(req.reportVersion);
        res.status(id ? 200 : 201).json({
            message: id ? "Reading updated." : "Reading added.",
            reading: result.rows[0],
        });
    } catch (err) {
        if (err.code !== "23505") throw err;
        // Four allowed slots + the unique key enforce the cap even for concurrent saves.
        // Exclude the edited row when deciding which conflict to show.
        const others = await pool.query(
            `SELECT slot FROM glucose_readings
             WHERE user_id = $1 AND reading_date = $2 AND id IS DISTINCT FROM $3`,
            [req.user.id, date, id ?? null]
        );
        const label = slot === "Morning fasting" ? "Morning (fasting)" : slot;
        const message = others.rowCount >= slots.length
            ? "You can add only 4 readings per day."
            : `You already have ${slot === "Morning fasting" ? "a" : "an"} ${label} reading for this date.`;
        res.status(409).json({ message });
    }
}

router.post("/", allow("patient"), saveReading);
router.put("/:id", allow("patient"), saveReading);

router.get("/", async (req, res) => {
    const { page, limit, offset } = pagination(req.query);
    const data = await withPatient(req, async (db, id) => {
        const count = await db.query("SELECT count(*)::int AS total FROM glucose_readings WHERE user_id=$1", [id]);
        const total = count.rows[0].total;
        const { rows } = await db.query(
            `SELECT * FROM glucose_readings WHERE user_id=$1
             ORDER BY reading_date DESC, created_at DESC, id DESC LIMIT $2 OFFSET $3`,
            [id, limit, offset]);
        return { readings: rows, page, limit, total, totalPages: Math.ceil(total / limit) };
    });
    res.json(data);
});

router.delete("/:id", allow("patient"), async (req, res) => {
    const result = await pool.query(
        "DELETE FROM glucose_readings WHERE id = $1 AND user_id = $2",
        [req.params.id, req.user.id]
    );
    if (!result.rowCount) return res.status(404).json({ message: "Reading not found." });
    await req.app.locals.reportCache?.clear(req.reportVersion);
    res.json({ message: "Reading deleted." });
});

module.exports = router;
