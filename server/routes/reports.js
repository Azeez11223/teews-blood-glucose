const express = require("express");
const pool = require("../db");
const auth = require("../middleware/authMiddleware");
const { isCalendarDate, reportRange } = require("../dates");
const { allow, verifiedDoctor, withPatient, activeGrants } = require("../middleware/permissions");
const { check, patientCode } = require("../lib");
const reportPdf = require("../report-pdf");

const router = express.Router();
router.use(auth, allow("patient", "doctor"), verifiedDoctor);

const slotOrder = `CASE slot WHEN 'Morning fasting' THEN 1 WHEN 'After breakfast' THEN 2
    WHEN 'After lunch' THEN 3 ELSE 4 END`;

// One bounded query for the whole list. Do not send individual histories to the overview.
router.get("/overview", allow("doctor"), async (req, res) => {
    const { date } = req.query;
    check(isCalendarDate(date), "Please select a valid end date.");
    const { rows } = await pool.query(`
        WITH patients AS (
            SELECT a.id AS access_id, p.id, p.name, p.email
            ${activeGrants} AND a.doctor_id=$1 FOR SHARE OF a,p,d,dp
        )
        SELECT p.*, stats.*, care.follow_up
        FROM patients p
        CROSS JOIN LATERAL (
            SELECT count(DISTINCT reading_date) FILTER (WHERE reading_date >= $2::date-6)::int AS days,
                   (avg(glucose_value) FILTER (WHERE reading_date >= $2::date-6))::float8 AS average,
                   (avg(glucose_value) FILTER (WHERE reading_date < $2::date-6))::float8 AS previous,
                   max(reading_date) FILTER (WHERE reading_date >= $2::date-6) AS latest_date,
                   (array_agg(glucose_value ORDER BY reading_date DESC, ${slotOrder} DESC)
                       FILTER (WHERE reading_date >= $2::date-6))[1] AS latest
            FROM glucose_readings
            WHERE user_id=p.id AND NOT is_sample AND reading_date BETWEEN $2::date-13 AND $2::date
        ) stats
        CROSS JOIN LATERAL (
            SELECT min(follow_up_date) AS follow_up FROM doctor_advice
            WHERE report_access_id=p.access_id AND status NOT IN ('ARCHIVED','COMPLETED')
        ) care
        ORDER BY p.name,p.id`, [req.user.id, date]);
    res.json({ patients: rows, doctorCode: req.user.doctor_code });
});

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

async function pdfProfiles(db, ownerId, grant) {
    const { rows: [patient] } = await db.query(
        "SELECT name,phone,email FROM users WHERE id=$1", [ownerId]);
    patient.patient_code = patientCode(ownerId);
    // A doctor's copy identifies that doctor only. Never put contact details or codes in Redis.
    const { rows: doctors } = await db.query(`
        SELECT d.name, d.doctor_code, dp.specialization, dp.qualification
        ${activeGrants} AND a.patient_id=$1 AND ($2::int IS NULL OR a.id=$2)
        ORDER BY a.id DESC FOR SHARE OF a,p,d,dp`, [ownerId, grant]);
    return { patient, doctors };
}

function pdfFilename(patient) {
    const name = patient.name.normalize().replace(/[^\p{L}\p{M}\p{N} .'\u2019-]+/gu, " ")
        .replace(/\s+/g, " ").replace(/^[. ]+|[. ]+$/g, "");
    return `${name ? `${name}-` : ""}${patient.patient_code}.pdf`;
}

function readingsCsv(readings) {
    // All three fields are constrained by the schema: ISO date, one of four slots, integer.
    const rows = readings.map(row => `${row.reading_date},${row.slot},${row.glucose_value}`);
    return `Date,Time slot,Glucose (mg/dL)\r\n${rows.join("\r\n")}\r\n`;
}

router.get("/:type", async (req, res) => {
    const { type } = req.params;
    if (!["daily", "monthly", "previous-month", "rolling", "trends"].includes(type)) {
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

    const { days, format } = req.query;
    const download = format === "pdf" || format === "csv";
    check(format === undefined || (download && type !== "trends"), "Invalid report format.");
    if (type === "trends") {
        check(["7", "30", "90"].includes(days), "Choose 7, 30 or 90 days.");
    } else if (type === "rolling") {
        check(["7", "15", "30", "90"].includes(days), "Choose 7, 15, 30 or 90 days.");
    }
    const { start, end } = reportRange(type, date, Number(days));
    check(isCalendarDate(start), "Please select a later end date.");
    // A download rechecks both the current grant and the data, even after a cached preview.
    const cache = download ? null : req.app.locals.reportCache;
    const range = `${start}:${end}`;
    // Resolve the owner and check the active grant before any cache lookup.
    const report = await withPatient(req, async (db, ownerId, grant, version) => {
        const hit = await cache?.get(version, range);
        res.set("X-Report-Cache", hit ? "HIT" : hit === null ? "MISS" : "BYPASS");
        if (hit) return hit;
        const { rows } = await db.query(
            `SELECT id, reading_date, slot, glucose_value, is_sample FROM glucose_readings
             WHERE user_id = $1 AND reading_date BETWEEN $2 AND $3
             ORDER BY reading_date, ${slotOrder}`,
            [ownerId, start, end]);
        const result = { summary: summarize(rows), readings: rows };
        if (format === "pdf") return { ...result, ...await pdfProfiles(db, ownerId, grant) };
        if (hit === null) await cache.put(version, range, result);
        return result;
    });
    if (type === "trends") return res.json({ date, start, end, ...report });
    const daysRecorded = new Set(report.readings.map(row => row.reading_date)).size;
    const minimumDays = type === "rolling" && days === "90" ? 60 : 1;
    const eligible = daysRecorded >= minimumDays;
    const records = report.readings.filter(row => !row.is_sample);
    const csvDays = new Set(records.map(row => row.reading_date)).size;
    const csvEligible = csvDays >= minimumDays;
    const details = { date, start, end, ...report, daysRecorded, minimumDays, eligible, csvDays, csvEligible };
    if (!download) return res.json(details);
    if (format === "csv") {
        check(csvEligible, csvDays ? `At least ${minimumDays} days of non-sample readings are required.`
            : "No non-sample readings for this period.", 422);
        return res.attachment(`Readings-${start}${start === end ? "" : `-to-${end}`}.csv`).send(readingsCsv(records));
    }
    check(eligible, daysRecorded ? `Only ${daysRecorded} days recorded. At least ${minimumDays} days are required.`
        : "No data for this period.", 422);
    const pdf = await reportPdf(details);
    res.attachment(pdfFilename(report.patient)).send(pdf);
});

module.exports = router;
