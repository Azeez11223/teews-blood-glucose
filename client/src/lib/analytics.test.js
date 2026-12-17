import { expect, test } from "vitest";
import { analyze, difference } from "./analytics";

const report = {
  start: "2024-02-22",
  readings: [
    { reading_date: "2024-02-22", slot: "Morning fasting", glucose_value: 110 },
    { reading_date: "2024-02-29", slot: "Morning fasting", glucose_value: 80 },
    { reading_date: "2024-02-29", slot: "After lunch", glucose_value: 100 },
    { reading_date: "2024-03-01", slot: "After lunch", glucose_value: 500, is_sample: true },
    { reading_date: "2024-03-06", slot: "Morning fasting", glucose_value: 150 },
  ],
};

test("analytics weight readings equally and align dates without filling gaps", () => {
  const stats = analyze(report, 7);
  expect(stats).toMatchObject({ currentStart: "2024-02-29", count: 3, logged: 2, average: 110, low: 80, high: 150 });
  expect(stats.deviation).toBeCloseTo(29.439, 2);
  expect(stats.points[0]).toMatchObject({ average: 90, prior: 110 });
  expect(stats.points[1]).toMatchObject({ date: "2024-03-01", average: null, prior: null });
  expect(stats.points.at(-1)).toMatchObject({ date: "2024-03-06", average: 150, priorDate: "2024-02-28" });
  const morning = stats.bySlot("Morning fasting");
  expect(difference(morning.average, morning.previous)).toBe("+5.0");
  expect(difference(stats.average, stats.previous.average)).toBe("0.0");
  expect(analyze(report, 7, true)).toMatchObject({ logged: 3, average: 207.5, high: 500 });
});

test("empty or single-reading windows do not invent averages, variation or comparisons", () => {
  const empty = analyze({ ...report, readings: [] }, 90);
  expect(empty).toMatchObject({ count: 0, average: null, low: null, high: null, deviation: null });
  expect(empty.points).toHaveLength(90);
  const one = analyze({ ...report, readings: report.readings.slice(-1) }, 7);
  expect(one.deviation).toBeNull();
  expect(difference(one.average, one.previous.average)).toBeNull();
});
