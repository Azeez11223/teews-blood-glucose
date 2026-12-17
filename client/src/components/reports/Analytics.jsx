import { lazy, Suspense, useState } from "react";
import { Activity, CalendarDays, ChartNoAxesCombined, Clock3, MoveVertical, Waves } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import useResource from "@/hooks/useResource";
import { analyze, difference } from "@/lib/analytics";
import { formatDate, todayISO } from "@/lib/date";
import { slots } from "@/lib/slots";

const ComparisonChart = lazy(() => import("./ComparisonChart"));

function Metrics({ stats, days }) {
  const change = difference(stats.average, stats.previous.average);
  const metrics = [
    [Activity, "Average", stats.average.toFixed(1), change === null ? "No previous data" : `${change} vs previous`],
    [MoveVertical, "Low – high", `${stats.low}–${stats.high}`, `${stats.count} ${stats.count === 1 ? "reading" : "readings"}`],
    [Waves, "Variability", stats.deviation?.toFixed(1) ?? "—", stats.count > 1 ? "Standard deviation" : "Needs 2 readings"],
    [CalendarDays, "Days logged", `${stats.logged} / ${days}`, `${Math.round(stats.logged * 100 / days)}% of days`],
  ];
  return (
    <dl className="grid grid-cols-2 gap-3 xl:grid-cols-4">
      {metrics.map(([Icon, label, value, caption], index) => (
        <div key={label} className={`rounded-xl border p-3 sm:p-4 ${index === 0 ? "bg-accent border-primary/20" : "bg-card"}`}>
          <dt className="flex items-center gap-2 text-sm font-medium"><Icon className="text-primary size-4" />{label}</dt>
          <dd className="mt-2 flex flex-wrap items-baseline gap-x-1 text-xl font-semibold tracking-tight tabular-nums sm:text-2xl">
            {value}{index !== 3 && <span className="text-muted-foreground text-xs font-normal">mg/dL</span>}
          </dd>
          <dd className="text-muted-foreground mt-1 text-xs">{caption}</dd>
        </div>
      ))}
    </dl>
  );
}

function TimePatterns({ stats }) {
  const rows = Object.entries(slots).map(([slot, info]) => ({ ...info, ...stats.bySlot(slot) }));
  const max = Math.max(...rows.map(row => row.average ?? 0));
  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-5">
      <div>
        <h3 className="flex items-center gap-2 font-semibold"><Clock3 className="text-primary size-4" />By time of day</h3>
        <p className="text-muted-foreground mt-1 text-xs">Average mg/dL · change vs previous</p>
      </div>
      {rows.map(({ label, icon: Icon, color, count, average, previous }) => (
        <div key={label} className="grid gap-1.5">
          <div className="flex flex-wrap items-center gap-1.5 text-sm">
            <Icon className={`size-4 ${color}`} />
            <span>{label}</span>
            <strong className="ml-auto tabular-nums">{average?.toFixed(1) ?? "—"}</strong>
          </div>
          <div className="bg-muted h-1.5 overflow-hidden rounded-full">
            <div className="bg-primary h-full rounded-full" style={{ width: `${(average ?? 0) * 100 / max}%` }} />
          </div>
          <div className="text-muted-foreground flex justify-between text-xs">
            <span>{count} {count === 1 ? "reading" : "readings"}</span>
            <span>{difference(average, previous) ?? "No comparison"}</span>
          </div>
        </div>
      ))}
    </Card>
  );
}

function DailyBreakdown({ points }) {
  return (
    <details className="bg-card min-w-0 rounded-xl border text-sm">
      <summary className="cursor-pointer p-4 font-medium">Daily breakdown · mg/dL</summary>
      <div className="max-h-80 overflow-auto">
        <table className="w-full text-right text-xs whitespace-nowrap tabular-nums">
          <thead className="bg-muted sticky top-0">
            <tr className="[&>th]:p-3">
              <th className="text-left">Day</th>
              {Object.values(slots).map(slot => <th key={slot.label}>{slot.label}</th>)}
              <th>Average</th><th>Previous period · average</th>
            </tr>
          </thead>
          <tbody>
            {points.toReversed().map(({ date, rows, average, priorDate, prior }) => (
              <tr key={date} className="border-t [&>*]:p-3">
                <th scope="row" className="text-left">{formatDate(date)}</th>
                {Object.keys(slots).map(slot => <td key={slot}>{rows.find(row => row.slot === slot)?.glucose_value ?? "—"}</td>)}
                <td className="font-semibold">{average?.toFixed(1) ?? "—"}</td>
                <td>{formatDate(priorDate)} · {prior?.toFixed(1) ?? "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </details>
  );
}

function Trends({ data, days }) {
  const [samples, setSamples] = useState(false);
  const [compare, setCompare] = useState(true);
  const [slot, setSlot] = useState("");
  const count = data.readings.filter(row => row.is_sample).length;
  const stats = analyze(data, days, samples);
  const series = slot ? analyze({ ...data, readings: data.readings.filter(row => row.slot === slot) }, days, samples) : stats;
  const overlay = compare && series.previous.count > 0;
  const latest = stats.points.findLast(point => point.rows.length)?.rows.at(-1);
  const priorEnd = stats.points.at(-1).priorDate;
  return (
    <>
      {count > 0 && (
        <label className="bg-accent flex items-center gap-2 rounded-lg p-3 text-sm">
          <input type="checkbox" className="accent-primary" checked={samples} onChange={e => setSamples(e.target.checked)} />
          Include {count} synthetic sample readings across both periods
        </label>
      )}
      <div className="text-muted-foreground flex flex-wrap justify-between gap-1 text-xs">
        <span>{formatDate(stats.currentStart)} – {formatDate(data.end)}</span>
        <span>Previous: {formatDate(data.start)} – {formatDate(priorEnd)} · {stats.previous.count} readings</span>
      </div>
      {stats.count ? (
        <>
          <Metrics stats={stats} days={days} />
          <p className="text-muted-foreground text-sm">
            Latest in period: <strong className="text-foreground">{latest.glucose_value} mg/dL</strong>
            {latest.is_sample && " (sample)"} · {slots[latest.slot].label} · {formatDate(latest.reading_date)}
          </p>
          <div className="grid min-w-0 gap-4 xl:grid-cols-[minmax(0,1fr)_330px]">
            <Card className="min-w-0 justify-between gap-4 p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="font-semibold">Daily trend · mg/dL</h3>
                <select aria-label="Chart time slot" className="bg-card rounded-md border p-1.5 text-xs"
                  value={slot} onChange={e => setSlot(e.target.value)}>
                  <option value="">Daily average</option>
                  {Object.entries(slots).map(([key, item]) => <option key={key} value={key}>{item.label}</option>)}
                </select>
              </div>
              {series.count > 0 ? (
                <Suspense fallback={<LoadState />}>
                  <ComparisonChart points={series.points} compare={overlay} />
                </Suspense>
              ) : <p className="text-muted-foreground py-10 text-center text-sm">No readings for this time slot in the selected period.</p>}
              <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-2 text-xs">
                <span className="flex items-center gap-1"><span className="border-primary w-5 border-t-2" />Selected</span>
                {series.count > 0 && series.previous.count > 0 && (
                  <label className="text-muted-foreground flex items-center gap-2 text-xs">
                    <input type="checkbox" className="accent-primary" checked={compare} onChange={e => setCompare(e.target.checked)} />
                    <span className="w-5 border-t-2 border-dashed border-current" />Previous {days} days
                  </label>
                )}
                <span>Gaps indicate days without readings.</span>
              </div>
            </Card>
            <TimePatterns stats={stats} />
          </div>
          <DailyBreakdown points={stats.points} />
        </>
      ) : (
        <Card className="items-center gap-2 p-6 text-center">
          <ChartNoAxesCombined className="text-primary size-7" />
          <h3 className="font-semibold">No readings in these {days} days</h3>
          <p className="text-muted-foreground text-sm">Try a longer period or an earlier end date.</p>
        </Card>
      )}
    </>
  );
}

export default function Analytics({ date, setDate, revision, patientId }) {
  const [days, setDays] = useState(patientId ? 7 : 30);
  const today = todayISO();
  const params = new URLSearchParams({ date, days });
  if (patientId) params.set("patientId", patientId);
  const valid = date && date <= today;
  const { data, error, retry } = useResource(valid ? `/reports/trends?${params}` : null, revision, patientId ? 30000 : 0);
  return (
    <section aria-label="Glucose analytics" className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <ChartNoAxesCombined className="text-primary size-5" />Glucose trends
        </h2>
        <div className="flex flex-wrap items-center gap-2">
          <div role="group" aria-label="Analytics period" className="bg-muted flex rounded-lg p-1">
            {[7, 30, 90].map(n => (
              <Button key={n} variant="ghost" size="sm" aria-pressed={days === n} onClick={() => setDays(n)}
                className="aria-pressed:bg-card aria-pressed:text-primary aria-pressed:shadow-sm">{n} days</Button>
            ))}
          </div>
          <label className="text-muted-foreground flex items-center gap-2 text-xs">
            Ending
            <Input type="date" className="bg-card text-foreground w-auto" max={today} value={date} onChange={e => setDate(e.target.value)} />
          </label>
          {date !== today && <Button variant="link" size="sm" onClick={() => setDate(today)}>Today</Button>}
        </div>
      </div>
      {!valid ? <p className="text-sm">Choose an end date up to today.</p>
        : data ? <Trends data={data} days={days} />
        : <LoadState error={error} retry={retry} />}
    </section>
  );
}
