import { useState } from "react";
import { CalendarClock, CalendarMinus, ChartColumn, ChevronRight, Search, Users } from "lucide-react";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";
import { Pager } from "@/components/Controls";
import { difference } from "@/lib/analytics";
import { formatDate } from "@/lib/date";

const limit = 10;

export default function PatientOverview({ patients, today, open }) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("all");
  const [sort, setSort] = useState("name");
  const [page, setPage] = useState(1);
  const filters = [
    ["all", "All patients", Users, () => true],
    ["active", "With readings", ChartColumn, p => p.days > 0],
    ["missing", "No readings", CalendarMinus, p => p.days === 0],
    ["due", "Follow-ups due", CalendarClock, p => p.follow_up && p.follow_up <= today],
  ];
  const matches = filters.find(([key]) => filter === key)[3];
  const results = patients.filter(p => matches(p) && `${p.name} ${p.email}`.toLowerCase().includes(query.trim().toLowerCase()));
  if (sort === "days") results.sort((a, b) => a.days - b.days);
  if (sort === "follow") results.sort((a, b) => (a.follow_up ?? "z").localeCompare(b.follow_up ?? "z"));
  const current = Math.min(page, Math.ceil(results.length / limit) || 1);
  return (
    <section aria-label="Patient overview" className="grid min-w-0 grid-cols-1 gap-4">
      <div>
        <h2 className="text-xl font-semibold tracking-tight">Patient overview</h2>
        <p className="text-muted-foreground mt-1 text-sm">
          Last 7 days through {formatDate(today)} · Patient-entered readings only
        </p>
      </div>
      <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
        {filters.map(([key, label, Icon, test]) => (
          <button type="button" key={key} aria-pressed={filter === key} onClick={() => { setFilter(key); setPage(1); }}
            className="bg-card hover:border-primary/60 aria-pressed:bg-accent aria-pressed:border-primary grid gap-2 rounded-xl border p-3 text-left sm:p-4">
            <span className="flex flex-wrap items-center gap-2 text-sm font-medium"><Icon className="text-primary size-4" />{label}</span>
            <span className="text-2xl font-semibold tabular-nums">{patients.filter(test).length}</span>
          </button>
        ))}
      </div>
      <Card className="min-w-0 gap-4 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="relative w-full sm:max-w-xs">
            <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
            <Input type="search" aria-label="Search patients" placeholder="Search by name or email" className="pl-9"
              value={query} onChange={e => { setQuery(e.target.value); setPage(1); }} />
          </div>
          <select className="bg-card rounded-md border p-2 text-sm" aria-label="Sort patients" value={sort}
            onChange={e => { setSort(e.target.value); setPage(1); }}>
            <option value="name">Name (A–Z)</option>
            <option value="follow">Earliest follow-up</option>
            <option value="days">Fewest days logged</option>
          </select>
        </div>
        <p className="text-muted-foreground text-xs" aria-live="polite">
          {results.length} of {patients.length} patients · Glucose in mg/dL · Change compares the two 7-day averages.
        </p>
        <div className="divide-y">
          {results.slice((current - 1) * limit, current * limit).map(p => {
            const change = difference(p.average, p.previous);
            const due = p.follow_up && p.follow_up <= today;
            return (
              <article key={p.access_id} className="grid min-w-0 grid-cols-2 items-center gap-4 py-4 text-sm xl:grid-cols-[minmax(0,2fr)_1fr_1.15fr_1fr_1.2fr_auto]">
                <div className="col-span-2 min-w-0 xl:col-span-1">
                  <h3 className="font-semibold wrap-anywhere">{p.name}</h3>
                  <p className="text-muted-foreground text-xs wrap-anywhere">{p.email}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Latest</p>
                  <strong>{p.latest ?? "—"}</strong>
                  {p.latest_date && <p className="text-muted-foreground text-xs">{formatDate(p.latest_date)}</p>}
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">7-day average</p>
                  <strong>{p.average?.toFixed(1) ?? "—"}</strong>
                  <p className="text-muted-foreground text-xs">{change === null ? "No comparison" : `Change ${change}`}</p>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Days logged</p>
                  <strong>{p.days} / 7</strong>
                  <div className="bg-muted mt-1 h-1.5 max-w-24 overflow-hidden rounded-full">
                    <div className="bg-primary h-full" style={{ width: `${p.days * 100 / 7}%` }} />
                  </div>
                </div>
                <div>
                  <p className="text-muted-foreground text-xs">Follow-up</p>
                  {p.follow_up ? (
                    <button type="button" className="text-primary text-left text-xs font-medium underline underline-offset-4"
                      onClick={() => open(p, "advice")}>
                      {formatDate(p.follow_up)}
                      {due && <span className="block text-amber-800 dark:text-amber-300">{p.follow_up === today ? "Due today" : "Overdue"}</span>}
                    </button>
                  ) : "—"}
                </div>
                <Button variant="outline" size="sm" className="col-span-2 xl:col-span-1" aria-label={`View trends for ${p.name}`}
                  onClick={() => open(p, "patients")}>Trends <ChevronRight /></Button>
              </article>
            );
          })}
        </div>
        {!results.length && <p className="text-muted-foreground py-4 text-center text-sm">
          {patients.length ? "No patients match your search and filter." : "Give patients your doctor code so they can share their reports."}
        </p>}
        <Pager data={{ total: results.length, limit, page: current }} setPage={setPage} />
      </Card>
    </section>
  );
}
