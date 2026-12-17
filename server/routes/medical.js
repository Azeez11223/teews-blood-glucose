const express = require("express");
const multer = require("multer");
const auth = require("../middleware/authMiddleware");
const { allow, verifiedDoctor, withPatient } = require("../middleware/permissions");
const { check, text, integer, audit } = require("../lib");
const { isCalendarDate } = require("../dates");

const router = express.Router();
router.use(auth, allow("patient", "doctor"), verifiedDoctor);

router.get("/", async (req, res) => {
    const result = await withPatient(req, async (db, patient) => {
        const { rows: [profile] } = await db.query(`SELECT blood_group,height_cm,weight_kg,medical_conditions
            FROM patient_profiles WHERE patient_id=$1`, [patient]);
        const { rows: reports } = await db.query(`SELECT id,title,consultation_date,uploaded_at,file_type,
            octet_length(content) AS size FROM consultation_reports WHERE patient_id=$1
            ORDER BY consultation_date DESC NULLS LAST,id DESC`, [patient]);
        return { profile: profile ?? {}, reports };
    });
    res.json(result);
});

router.get("/reports/:id", async (req, res) => {
    const id = integer(req.params.id);
    const file = await withPatient(req, async (db, patient) => {
        const { rows: [report] } = await db.query(`SELECT file_type,content FROM consultation_reports
            WHERE id=$1 AND patient_id=$2`, [id, patient]);
        check(report, "Consultation report not found.", 404);
        await audit(db, req.user.id, "consultation.downloaded", "consultation", id);
        return report;
    });
    res.set("X-Content-Type-Options", "nosniff").attachment(`Consultation-${id}.${file.file_type}`).send(file.content);
});

router.use(allow("patient"));

function measure(value, min, max, label) {
    if (value == null || value === "") return null;
    check(["number", "string"].includes(typeof value) && /^\d{1,3}(\.\d)?$/.test(value) &&
        Number(value) >= min && Number(value) <= max, `${label} must be ${min}–${max} with at most one decimal place.`);
    return Number(value);
}

router.put("/", async (req, res) => {
    const body = req.body ?? {};
    const fields = ["blood_group", "height_cm", "weight_kg", "medical_conditions"];
    check(fields.every(key => Object.hasOwn(body, key)) && Object.keys(body).length === fields.length,
        "Provide the four medical profile fields. Leave unknown values blank.");
    const blood = body.blood_group;
    check(blood == null || ["", "A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"].includes(blood),
        "Choose a valid blood group.");
    const height = measure(body.height_cm, 20, 300, "Height (cm)");
    const weight = measure(body.weight_kg, 0.1, 700, "Weight (kg)");
    const conditions = body.medical_conditions;
    const notes = conditions == null || conditions === "" ? null : text(conditions, "Medical conditions", 2000);
    await withPatient(req, async (db, patient) => {
        await db.query(`INSERT INTO patient_profiles(patient_id,blood_group,height_cm,weight_kg,medical_conditions)
            VALUES($1,$2,$3,$4,$5) ON CONFLICT (patient_id) DO UPDATE SET
            blood_group=excluded.blood_group,height_cm=excluded.height_cm,weight_kg=excluded.weight_kg,
            medical_conditions=excluded.medical_conditions`, [patient, blood || null, height, weight, notes]);
        await audit(db, patient, "medical.updated", "medical", patient);
    });
    res.json({ message: "Health details saved." });
});

const upload = multer({
    storage: multer.memoryStorage(),
    limits: { files: 1, fileSize: 5 * 1024 * 1024, fields: 2, fieldSize: 1024, parts: 4 },
}).single("report");

function receiveReport(req, res, next) {
    upload(req, res, error => {
        if (!error) return next();
        if (error.code === "LIMIT_FILE_SIZE") return res.status(413).json({ message: "Choose a file up to 5 MB." });
        res.status(400).json({ message: "Upload one PDF, JPEG or PNG file." });
    });
}

function fileType({ mimetype, buffer }) {
    if (mimetype === "application/pdf" && buffer.subarray(0, 5).toString() === "%PDF-" &&
        buffer.subarray(-1024).includes("%%EOF")) return "pdf";
    if (mimetype === "image/jpeg" && buffer.subarray(0, 3).toString("hex") === "ffd8ff" &&
        buffer.subarray(-2).toString("hex") === "ffd9") return "jpg";
    if (mimetype === "image/png" && buffer.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" &&
        buffer.subarray(-8).toString("hex") === "49454e44ae426082") return "png";
    check(false, "Choose a valid PDF, JPEG or PNG file.");
}

router.post("/reports", receiveReport, async (req, res) => {
    check(req.file, "Select a consultation report.");
    const type = fileType(req.file);
    const title = text(req.body.title, "Report title", 120);
    const date = req.body.consultation_date || null;
    check(!date || isCalendarDate(date), "Enter a valid consultation date.");
    const id = await withPatient(req, async (db, patient) => {
        // Serialize uploads so simultaneous posts cannot exceed the per-patient limit.
        const { rows: [account] } = await db.query(`SELECT CURRENT_DATE AS today FROM users
            WHERE id=$1 AND is_active AND session_version=$2 FOR NO KEY UPDATE`, [patient, req.sessionVersion]);
        check(account, "Session no longer active.", 401);
        check(!date || date <= account.today, "Consultation date cannot be in the future.");
        const { rows: [count] } = await db.query(
            "SELECT count(*)::int AS total FROM consultation_reports WHERE patient_id=$1", [patient]);
        check(count.total < 20, "Remove a report before adding another. The limit is 20.", 409);
        const { rows: [report] } = await db.query(`INSERT INTO consultation_reports
            (patient_id,title,consultation_date,file_type,content) VALUES($1,$2,$3,$4,$5) RETURNING id`,
        [patient, title, date, type, req.file.buffer]);
        await audit(db, patient, "consultation.uploaded", "consultation", report.id);
        return report.id;
    });
    res.status(201).json({ id, message: "Consultation report uploaded." });
});

router.delete("/reports/:id", async (req, res) => {
    const id = integer(req.params.id);
    await withPatient(req, async (db, patient) => {
        const deleted = await db.query("DELETE FROM consultation_reports WHERE id=$1 AND patient_id=$2", [id, patient]);
        check(deleted.rowCount, "Consultation report not found.", 404);
        await audit(db, patient, "consultation.deleted", "consultation", id);
    });
    res.json({ message: "Consultation report removed." });
});

module.exports = router;
