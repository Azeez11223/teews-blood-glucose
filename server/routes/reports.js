const express = require("express");
const pool = require("../db");
const auth = require("../middleware/authMiddleware");
const { isCalendarDate, reportRange } = require("../dates");
const { allow, verifiedDoctor, withPatient } = require("../middleware/permissions");

const router = express.Router();

function summarize(readings) {
    const values = readings.map((reading) => reading.glucose_value);
    const count = values.length;
    const sum = values.reduce((total, value) => total + value, 0);
    return {
        total_readings: count,
        highest: count ? Math.max(...values) : null,
        lowest: count ? Math.min(...values) : null,
        average: count ? (Math.round(sum * 10 / count) / 10).toFixed(1) : null,
    };
}

router.get("/:type", auth, allow("patient", "doctor"), verifiedDoctor, async (req, res) => {
    const { type } = req.params;
    if (!["daily", "monthly", "previous-month"].includes(type)) {
        return res.status(404).json({ message: "Unknown report type." });
    }
    let { date } = req.query;
    if (date === undefined && type !== "daily") {
        const { rows } = await pool.query("SELECT CURRENT_DATE AS today");
        date = rows[0].today;
    }
    if (!isCalendarDate(date) || (type === "previous-month" && date.startsWith("0001-01"))) {
        return res.status(400).json({ message: "Please select a valid report date." });
    }

    const { start, end } = reportRange(type, date);
    const cache = req.app.locals.reportCache;
    const range = `${start}:${end}`;
    // Resolve the owner and check the active grant before any cache lookup.
    const report = await withPatient(req, async (db, ownerId, grant, version) => {
        const hit = await cache?.get(version, range);
        res.set("X-Report-Cache", hit ? "HIT" : hit === null ? "MISS" : "BYPASS");
        if (hit) return hit;
        const { rows } = await db.query(
            `SELECT id, reading_date, slot, glucose_value, is_sample FROM glucose_readings
             WHERE user_id = $1 AND reading_date BETWEEN $2 AND $3
             ORDER BY reading_date, CASE slot
                 WHEN 'Morning fasting' THEN 1 WHEN 'After breakfast' THEN 2
                 WHEN 'After lunch' THEN 3 ELSE 4 END`,
            [ownerId, start, end]);
        const result = { summary: summarize(rows), readings: rows };
        if (hit === null) await cache.put(version, range, result);
        return result;
    });
    res.json({ date, start, end, ...report });
});

module.exports = router;
