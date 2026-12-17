// The API returns consecutive, equal-length windows ordered by date and time slot.
// Use UTC calendar arithmetic so daylight-saving changes don't shift a reading.
function summarize(readings) {
  const values = readings.map(row => row.glucose_value);
  const count = values.length;
  const average = count ? values.reduce((sum, value) => sum + value, 0) / count : null;
  const variance = count > 1
    ? values.reduce((sum, value) => sum + (value - average) ** 2, 0) / count
    : null;
  return {
    count, average,
    low: count ? Math.min(...values) : null,
    high: count ? Math.max(...values) : null,
    deviation: variance === null ? null : Math.sqrt(variance),
  };
}

export function difference(value, previous) {
  if (value == null || previous == null) return null;
  const change = Number((value - previous).toFixed(1));
  return `${change > 0 ? "+" : ""}${change.toFixed(1)}`;
}

export function analyze({ start, readings }, days, includeSamples = false) {
  const entries = includeSamples ? readings : readings.filter(row => !row.is_sample);
  const grouped = Object.groupBy(entries, row => row.reading_date);
  const first = Date.parse(start);
  const dateAt = index => new Date(first + index * 86400000).toISOString().slice(0, 10);
  const currentStart = dateAt(days);
  const current = entries.filter(row => row.reading_date >= currentStart);
  const previous = entries.filter(row => row.reading_date < currentStart);
  const points = Array.from({ length: days }, (_, i) => {
    const date = dateAt(i + days);
    const priorDate = dateAt(i);
    const rows = grouped[date] ?? [];
    return {
      date, priorDate, rows,
      average: summarize(rows).average,
      prior: summarize(grouped[priorDate] ?? []).average,
    };
  });
  const bySlot = slot => {
    const match = entry => entry.slot === slot;
    return { ...summarize(current.filter(match)), previous: summarize(previous.filter(match)).average };
  };
  return {
    ...summarize(current), previous: summarize(previous), currentStart, points, bySlot,
    logged: points.filter(point => point.rows.length).length,
  };
}
