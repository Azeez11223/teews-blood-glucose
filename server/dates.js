// Compare the round trip too: JavaScript rolls e.g. February 30 into March.
function isCalendarDate(value) {
    if (typeof value !== "string" || !/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) {
        return false;
    }
    const date = new Date(value);
    return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function reportRange(type, date, days) {
    if (type === "trends" || type === "rolling") {
        // Only the analytics chart needs the preceding comparison window.
        const length = type === "trends" ? 2 * days : days;
        const start = new Date(date);
        start.setUTCDate(start.getUTCDate() - length + 1);
        return { start: start.toISOString().slice(0, 10), end: date };
    }
    const first = `${date.slice(0, 7)}-01`;
    if (type === "daily") return { start: date, end: date };
    if (type === "monthly") return { start: first, end: date };

    // Day zero is the last day of the preceding month, including leap years.
    const previous = new Date(first);
    previous.setUTCDate(0);
    const end = previous.toISOString().slice(0, 10);
    return { start: `${end.slice(0, 7)}-01`, end };
}

module.exports = { isCalendarDate, reportRange };
