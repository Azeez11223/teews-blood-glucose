import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDate } from "@/lib/date";

function dailyAverages(readings, start, end) {
  const days = Object.groupBy(readings, (reading) => reading.reading_date);
  const first = Date.parse(start);
  const length = (Date.parse(end) - first) / 86400000 + 1;
  return Array.from({ length }, (_, i) => {
    const date = new Date(first + i * 86400000).toISOString().slice(0, 10);
    const entries = days[date] ?? [];
    const total = entries.reduce((sum, entry) => sum + entry.glucose_value, 0);
    // Missing days stay blank, rather than implying a glucose value of zero.
    return { date, average: entries.length ? total / entries.length : null };
  });
}

export default function TrendChart({ readings, start, end }) {
  return (
    <figure className="min-w-0">
      <figcaption className="mb-2 text-sm font-medium">Daily average · mg/dL</figcaption>
      <div className="h-40 text-xs">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={dailyAverages(readings, start, end)} margin={{ left: 0, right: 16, top: 8 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
            <XAxis dataKey="date" tickFormatter={date => formatDate(date).slice(0, -5)}
              axisLine={false} tickLine={false} stroke="var(--muted-foreground)" minTickGap={16} />
            <YAxis width={36} tickCount={4} axisLine={false} tickLine={false}
              stroke="var(--muted-foreground)" domain={["auto", "auto"]} />
            <Tooltip
              labelFormatter={(date) => date && formatDate(date)}
              formatter={(value) => [`${value.toFixed(1)} mg/dL`, "Average"]}
              contentStyle={{ background: "var(--card)", borderColor: "var(--border)", borderRadius: 10 }}
            />
            <Line dataKey="average" stroke="var(--primary)" strokeWidth={2.5}
              dot={{ r: 3, fill: "var(--card)" }} activeDot={{ r: 4 }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
      </div>
    </figure>
  );
}
