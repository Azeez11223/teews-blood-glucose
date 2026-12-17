const PDFDocument = require("pdfkit");
const { buffer } = require("node:stream/consumers");

const slots = ["Morning fasting", "After breakfast", "After lunch", "After dinner"];
const headings = ["Date", "Fasting", "After breakfast", "After lunch", "After dinner", "Daily avg."];
const columns = [46, 151, 218, 320, 407, 492];
const ink = "#163b36";
const muted = "#47645f";
const green = "#087562";

function dailyRows({ readings, start, end }) {
    const grouped = Object.groupBy(readings, row => row.reading_date);
    const rows = [];
    for (let day = Date.parse(start); day <= Date.parse(end); day += 86400000) {
        const date = new Date(day).toISOString().slice(0, 10);
        const entries = grouped[date] ?? [];
        const values = slots.map(slot => {
            const row = entries.find(entry => entry.slot === slot);
            return row ? `${row.glucose_value}${row.is_sample ? "*" : ""}` : "-";
        });
        const average = entries.length ? entries.reduce((sum, row) => sum + row.glucose_value, 0) / entries.length : null;
        rows.push({ date, values, average });
    }
    return rows;
}

// PDF's built-in Helvetica cannot render many patient and doctor names.
function profileText(doc, value, x, y, width, size = 10) {
    const parts = value.replace(/[\p{Cc}\p{Zl}\p{Zp}]+/gu, " ").normalize()
        .split(/([\u0b80-\u0bff]+|[\u0900-\u097f]+|[\u0400-\u04ff]+|[\u0370-\u03ff]+|[\u0100-\u024f\u1e00-\u1eff]+)/u)
        .filter(Boolean);
    doc.fillColor(ink).fontSize(size);
    parts.forEach((part, i) => {
        const subset = /\p{Script=Tamil}/u.test(part) ? "tamil"
            : /[\u0900-\u097f]/u.test(part) ? "devanagari"
            : /[\u0400-\u04ff]/u.test(part) ? "cyrillic"
            : /[\u0370-\u03ff]/u.test(part) ? "greek"
            : /[\u0100-\u024f\u1e00-\u1eff]/u.test(part) ? "latin-ext" : "latin";
        const family = ["tamil", "devanagari"].includes(subset) ? `noto-sans-${subset}` : "noto-sans";
        doc.font(require.resolve(`@fontsource/${family}/files/${family}-${subset}-400-normal.woff`));
        const options = { width, continued: i < parts.length - 1 };
        if (i === 0) doc.text(part, x, y, options);
        else doc.text(part, options);
    });
    return doc.y;
}

function drawTrend(doc, rows, summary, top) {
    const low = summary.lowest - 5;
    const high = summary.highest + 5;
    for (const [value, y] of [[high, top], [low, top + 50]]) {
        doc.font("Helvetica").fontSize(8).fillColor(muted).text(String(value), 40, y - 4);
        doc.moveTo(68, y).lineTo(551, y).strokeColor("#dce8e5").stroke();
    }
    let previous;
    rows.forEach(({ average }, index) => {
        if (average === null) {
            previous = null;
            return;
        }
        const x = 70 + index * 479 / (rows.length - 1);
        const y = top + 50 - (average - low) * 50 / (high - low);
        if (previous) doc.moveTo(previous.x, previous.y).lineTo(x, y).lineWidth(1.3).stroke(green);
        doc.circle(x, y, 1.8).fill(green);
        previous = { x, y };
    });
}

module.exports = async function reportPdf(report) {
    const { patient, doctors, start, end, summary, readings, daysRecorded } = report;
    const days = dailyRows(report);
    const samples = readings.filter(row => row.is_sample).length;
    const doc = new PDFDocument({ size: "A4", margin: 0, autoFirstPage: false,
        info: { Title: "Sweety - Blood glucose report", Author: "Sweety" } });
    const output = buffer(doc);
    const text = (value, x, y, size = 10, color = ink, bold = false) =>
        doc.font(bold ? "Helvetica-Bold" : "Helvetica").fontSize(size).fillColor(color)
            .text(String(value), x, y, { lineBreak: false });
    const range = start === end ? start : `${start} to ${end}`;
    const metrics = [
        ["Days logged", `${daysRecorded} / ${days.length}`], ["Readings", summary.total_readings],
        ["Average", summary.average], ["Lowest", summary.lowest], ["Highest", summary.highest],
    ];
    let page = 0;
    function newPage() {
        doc.addPage();
        page++;
        text("Sweety", 38, 32, 20, green, true);
        text(`Patient ID: ${patient.patient_code}`, 415, 38, 10, ink, true);
        text("BLOOD GLUCOSE REPORT", 38, 66, 14, ink, true);
        text(range, 414, 68, 11, green, true);
        text("All glucose values in mg/dL", 38, 87, 9, muted);
        text("A dash means no reading. The overall average uses all recorded values.", 38, 779, 9, muted);
        if (samples) text(`* Includes ${samples} synthetic sample readings, marked in the table.`, 38, 791, 9, "#935514", true);
        text("Private health record", 38, 809, 9, muted);
        text(`Page ${page}`, 517, 809, 9, muted);
        return 108;
    }

    let y = newPage();
    text("Patient name", 38, y + 3, 10, green, true);
    y = profileText(doc, patient.name, 125, y, 431, 11) + 3;
    text("Phone", 38, y + 2, 10, green, true);
    text(patient.phone || "Not provided", 125, y + 2, 10);
    y += 17;
    text("Email", 38, y + 3, 10, green, true);
    y = profileText(doc, patient.email, 125, y, 431) + 9;
    if (!doctors.length) {
        text("No doctor currently has access.", 38, y, 10, muted);
        y += 22;
    }
    for (const doctor of doctors) {
        if (y > 610) y = newPage();
        doc.rect(38, y, 518, 1).fill("#dce8e5");
        text("Doctor", 38, y + 10, 10, green, true);
        text(`Doctor code: ${doctor.doctor_code || "Not assigned"}`, 398, y + 10, 10, green, true);
        y = profileText(doc, doctor.name, 125, y + 7, 263, 11) + 2;
        y = profileText(doc, `${doctor.specialization} / ${doctor.qualification}`, 125, y, 431, 9) + 9;
    }
    if (y > 560) y = newPage();
    doc.roundedRect(38, y, 518, 49, 5).fill("#e5f4ef");
    metrics.forEach(([label, value], i) => {
        text(label, 49 + i * 103, y + 8, 9, muted);
        text(value, 49 + i * 103, y + 22, 15, green, true);
    });
    y += 61;
    if (days.length > 1) {
        text("Daily average  /  gaps indicate missing days", 38, y, 9, muted);
        drawTrend(doc, days, summary, y + 20);
        text(start, 68, y + 75, 8, muted);
        text(end, 510, y + 75, 8, muted);
        y += 96;
    }
    let index = 0;
    while (index < days.length) {
        if (index > 0) {
            y = newPage();
        }
        doc.rect(38, y, 518, 22).fill(green);
        headings.forEach((label, i) => text(label, columns[i], y + 7, 9, "#ffffff", true));
        y += 22;
        while (index < days.length && y + 18 <= 772) {
            const row = days[index++];
            if (index % 2 === 0) doc.rect(38, y, 518, 18).fill("#f1f6f5");
            [row.date, ...row.values, row.average?.toFixed(1) ?? "-"].forEach((value, i) =>
                text(value, columns[i], y + 5, 9, ink, i === 5));
            y += 18;
        }
    }
    doc.end();
    return output;
};
