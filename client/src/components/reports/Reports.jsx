import { lazy, Suspense, useEffect, useRef, useState } from "react";
import { Activity, ArrowDown, ArrowUp, CalendarDays, ChartNoAxesCombined, Download, Hash } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Field } from "@/components/Controls";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import useResource from "@/hooks/useResource";
import { formatDate, todayISO } from "@/lib/date";
import { slots } from "@/lib/slots";
import downloadFile from "@/services/download";

const TrendChart = lazy(() => import("./TrendChart"));

const periods = {
  daily: "Selected date",
  week: "Last 7 days",
  fortnight: "Last 15 days",
  thirty: "Last 30 days",
  "previous-month": "Last month",
  ninety: "Last 90 days",
  monthly: "Month to date",
};
const rollingDays = { week: 7, fortnight: 15, thirty: 30, ninety: 90 };

function DownloadReport({ url, report, retry }) {
  const [pending, setPending] = useState(null);
  const [failure, setFailure] = useState("");
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);

  async function download(format) {
    if (pending) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(format);
    setFailure("");
    try {
      await downloadFile(`${url}&format=${format}`, format, controller.signal);
    } catch (error) {
      if (controller.signal.aborted) return;
      if ([403, 422].includes(error.response?.status)) retry();
      else setFailure("Could not download the report. Please try again.");
    } finally {
      if (!controller.signal.aborted) setPending(null);
    }
  }

  return (
    <div className="grid gap-2 sm:col-span-2 lg:col-span-1">
      <div className="flex flex-wrap gap-2">
        <Button disabled={!!pending || !report?.eligible} onClick={() => download("pdf")}>
          <Download />{pending === "pdf" ? "Preparing PDF…" : "Download PDF"}
        </Button>
        <Button variant="outline" disabled={!!pending || !report?.csvEligible} onClick={() => download("csv")}>
          <Download />{pending === "csv" ? "Preparing CSV…" : "Download CSV"}
        </Button>
      </div>
      {failure && <p role="alert" className="text-destructive text-sm">{failure}</p>}
    </div>
  );
}

const metrics = [
  { key: "average", label: "Average", icon: Activity },
  { key: "highest", label: "Highest", icon: ArrowUp },
  { key: "lowest", label: "Lowest", icon: ArrowDown },
  { key: "total_readings", label: "Readings", icon: Hash },
];

function ReportDetails({ data, daily }) {
  const { start, end, summary, readings, daysRecorded, minimumDays, eligible } = data;
  const sampleCount = readings.filter(reading => reading.is_sample).length;
  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground flex flex-wrap items-center gap-2 text-sm">
        <CalendarDays className="size-4" />
        {formatDate(start)}{start !== end && ` – ${formatDate(end)}`}
        {!daily && <span>· {daysRecorded} {daysRecorded === 1 ? "day" : "days"} recorded</span>}
      </p>
      {minimumDays > 1 && (
        <p className="bg-muted rounded-lg p-3 text-sm">
          {eligible ? "90-day PDF available." : "Not enough data for a 90-day PDF."} Readings on at least {minimumDays} different days are required.
        </p>
      )}
      {sampleCount > 0 && (
        <p className="bg-accent text-accent-foreground rounded-lg px-3 py-2 text-sm">
          Sample data: {sampleCount} of {readings.length} readings are synthetic and included in these statistics.
          {" "}CSV excludes samples.{!data.csvEligible && ` Only ${data.csvDays} of ${minimumDays} required days have non-sample readings.`}
        </p>
      )}
      {!summary.total_readings ? (
        <div className="bg-muted/40 grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-9 text-center">
          <ChartNoAxesCombined className="text-primary mb-2 size-7" />
          <h3 className="font-semibold">No data for this {daily ? "day" : "period"}</h3>
          <p className="text-muted-foreground text-sm">Select a different date to see a report with readings.</p>
        </div>
      ) : (
        <>
          <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {metrics.map(({ key, label, icon: Icon }) => (
              <div className="bg-muted/60 rounded-xl p-3 first:bg-accent" key={key}>
                <dt className="text-muted-foreground flex items-center gap-1.5 text-xs font-medium">
                  <Icon className="text-primary size-3.5" />{label}
                </dt>
                <dd className="mt-1 text-2xl font-semibold tracking-tight tabular-nums">
                  {summary[key]}
                  {key !== "total_readings" && <span className="text-muted-foreground ml-1 text-xs font-normal">mg/dL</span>}
                </dd>
              </div>
            ))}
          </dl>
          {daily ? (
            <ul className="divide-y text-sm">
              {readings.map(({ id, slot, glucose_value, is_sample }) => {
                const { label, icon: Icon, color } = slots[slot];
                return (
                  <li key={id} className="flex flex-wrap items-center gap-2 py-2">
                    <Icon className={`size-4 ${color}`} />{label}
                    {is_sample && <span className="text-muted-foreground text-xs">Sample</span>}
                    <span className="ml-auto font-medium">{glucose_value} mg/dL</span>
                  </li>
                );
              })}
            </ul>
          ) : (
            <Suspense fallback={<p role="status" className="text-sm">Loading chart…</p>}>
              <TrendChart readings={readings} start={start} end={end} />
            </Suspense>
          )}
        </>
      )}
    </div>
  );
}

export default function Reports({ date, setDate, revision, patientId }) {
  const [period, setPeriod] = useState("daily");
  const query = new URLSearchParams({ date });
  const days = rollingDays[period];
  if (days) query.set("days", days);
  if (patientId) query.set("patientId", patientId);
  const today = todayISO();
  const url = date && date <= today ? `/reports/${days ? "rolling" : period}?${query}` : null;
  const { data, error, retry } = useResource(url, revision, patientId ? 30000 : 0);

  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-xl tracking-tight">
          <ChartNoAxesCombined className="text-primary size-5" />Glucose reports
        </CardTitle>
      </CardHeader>
      <CardContent className="grid min-w-0 grid-cols-1 gap-4">
        <div className="grid items-end gap-3 sm:grid-cols-2 lg:grid-cols-[1fr_1fr_auto]">
          <Field label="Report period" options={periods} value={period} onChange={e => setPeriod(e.target.value)} />
          <Label className="grid min-w-0 gap-2">
            Report date
            <Input type="date" max={today} value={date} onChange={e => setDate(e.target.value)} />
          </Label>
          <DownloadReport key={url} url={url} report={data} retry={retry} />
        </div>
        <p className="text-muted-foreground text-xs">CSV contains only the date, time slot and glucose value for each non-sample reading.</p>
        <div aria-live="polite" className="min-w-0">
          {!url ? <p className="text-sm">Select a report date up to today.</p>
            : data ? <ReportDetails data={data} daily={period === "daily"} />
            : <LoadState error={error} retry={retry} />}
        </div>
      </CardContent>
    </Card>
  );
}
