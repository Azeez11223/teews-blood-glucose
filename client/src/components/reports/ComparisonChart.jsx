import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { formatDate } from "@/lib/date";

function ComparisonTip({ active, payload, compare }) {
  const point = payload?.[0]?.payload;
  if (!active || !point) return null;
  const value = average => average == null ? "No readings" : `${average.toFixed(1)} mg/dL`;
  return (
    <div className="bg-card grid gap-1 rounded-xl border p-3 text-xs shadow-md">
      <p>{formatDate(point.date)} · <strong>{value(point.average)}</strong></p>
      {compare && <p className="text-muted-foreground">{formatDate(point.priorDate)} · {value(point.prior)}</p>}
    </div>
  );
}

export default function ComparisonChart({ points, compare }) {
  return (
    <div className="h-56 min-w-0 text-xs">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ left: 0, top: 10, right: 16, bottom: 0 }}>
          <CartesianGrid vertical={false} stroke="var(--border)" strokeDasharray="4 4" />
          <XAxis dataKey="date" tickFormatter={date => formatDate(date).slice(0, -5)}
            tickMargin={8} minTickGap={20} axisLine={false} tickLine={false} stroke="var(--muted-foreground)" />
          <YAxis width={38} domain={["auto", "auto"]} axisLine={false} tickLine={false}
            allowDecimals={false} stroke="var(--muted-foreground)" />
          <Tooltip filterNull={false} content={<ComparisonTip compare={compare} />} />
          {compare && <Line dataKey="prior" name="Previous" stroke="var(--muted-foreground)"
            strokeDasharray="5 5" strokeWidth={1.5} dot={{ r: 2 }} isAnimationActive={false} />}
          <Line dataKey="average" name="Selected" stroke="var(--primary)" strokeWidth={2.5}
            dot={{ r: points.length > 30 ? 1.8 : 3, fill: "var(--primary)" }} isAnimationActive={false} />
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
