import { lazy, Suspense, useState } from "react";
import { Activity, ArrowDown, ArrowUp, CalendarDays, ChartNoAxesCombined, Hash } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import useResource from "@/hooks/useResource";
import { formatDate } from "@/lib/date";
import { slots } from "@/lib/slots";

const TrendChart = lazy(() => import("./TrendChart"));

const periods = {
  daily: "Daily",
  monthly: "Month to date",
  "previous-month": "Previous month",
};

const metrics = [
  { key: "average", label: "Average", icon: Activity },
  { key: "highest", label: "Highest", icon: ArrowUp },
  { key: "lowest", label: "Lowest", icon: ArrowDown },
  { key: "total_readings", label: "Readings", icon: Hash },
];

function ReportDetails({ data, daily }) {
  const { start, end, summary, readings } = data;
  const sampleCount = readings.filter(reading => reading.is_sample).length;
  return (
    <div className="grid gap-4">
      <p className="text-muted-foreground flex items-center gap-2 text-sm">
        <CalendarDays className="size-4" />
        {formatDate(start)}{start !== end && ` – ${formatDate(end)}`}
      </p>
      {sampleCount > 0 && (
        <p className="bg-accent text-accent-foreground rounded-lg px-3 py-2 text-sm">
          Sample data: {sampleCount} of {readings.length} readings are synthetic and included in these statistics.
        </p>
      )}
      {!summary.total_readings ? (
        <div className="bg-muted/40 grid justify-items-center gap-2 rounded-xl border border-dashed px-4 py-9 text-center">
          <ChartNoAxesCombined className="text-primary mb-2 size-7" />
          <h3 className="font-semibold">No readings for this {daily ? "day" : "period"}</h3>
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
              <TrendChart readings={readings} end={end} />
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
  if (patientId) query.set("patientId", patientId);
  const url = date ? `/reports/${period}?${query}` : null;
  const { data, error, retry } = useResource(url, revision);

  return (
    <Card className="min-w-0 gap-4">
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <CardTitle className="flex items-center gap-2 text-xl tracking-tight">
          <ChartNoAxesCombined className="text-primary size-5" />Glucose reports
        </CardTitle>
        <Label className="text-muted-foreground text-xs">
          Report date
          <Input type="date" value={date} onChange={(e) => setDate(e.target.value)}
            className="text-foreground w-auto" />
        </Label>
      </CardHeader>
      <CardContent>
        <Tabs value={period} onValueChange={setPeriod} className="gap-5">
          <TabsList aria-label="Report period" className="grid h-auto w-full grid-cols-[.7fr_1fr_1fr] sm:grid-cols-3">
            {Object.entries(periods).map(([key, label]) => (
              <TabsTrigger key={key} value={key}
                className="min-h-10 px-1 text-xs whitespace-normal data-[state=active]:bg-card data-[state=active]:text-primary sm:text-sm">
                {label}
              </TabsTrigger>
            ))}
          </TabsList>
          <TabsContent value={period} aria-live="polite">
            {!date ? <p className="text-sm">Select a date to see your report.</p>
              : data ? <ReportDetails data={data} daily={period === "daily"} />
              : <LoadState error={error} retry={retry} />}
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
