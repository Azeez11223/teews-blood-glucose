import { useState } from "react";
import { Pager } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import useResource from "@/hooks/useResource";
import { formatDate } from "@/lib/date";
import { slots } from "@/lib/slots";

function RecordDetails({ id }) {
  const [page, setPage] = useState(1);
  const { data, error, retry } = useResource(`/admin/patients/${id}/record?page=${page}&limit=8`);
  if (!data) return <LoadState error={error} retry={retry} />;
  const { patient, summary, readings } = data;
  const stats = { Readings: data.total, Average: summary.average, Lowest: summary.lowest, Highest: summary.highest };
  return <>
    <div className="grid gap-1 text-sm wrap-anywhere">
      <p>{patient.email} · {patient.phone || "No phone number"}</p>
      <p className="text-muted-foreground">{patient.is_active ? "Active" : "Inactive"} · Joined {new Date(patient.created_at).toLocaleDateString()}</p>
    </div>
    <h3 className="font-semibold">All-time glucose summary · mg/dL</h3>
    <dl className="grid grid-cols-2 gap-2 sm:grid-cols-4">
      {Object.entries(stats).map(([label, value]) => (
        <div key={label} className="bg-muted rounded-lg p-3">
          <dt className="text-muted-foreground text-xs">{label}</dt>
          <dd className="text-lg font-semibold">{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
    {summary.samples > 0 && <p className="text-muted-foreground text-sm">Includes {summary.samples} sample readings.</p>}
    {!readings.length && <p className="text-sm">No readings on this page.</p>}
    <ul className="divide-y text-sm">
      {readings.map(row => (
        <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
          <div>
            <time dateTime={row.reading_date}>{formatDate(row.reading_date)}</time>
            <p className="text-muted-foreground text-xs">{slots[row.slot].label}</p>
          </div>
          {row.is_sample && <Badge variant="outline">Sample</Badge>}
          <strong>{row.glucose_value} mg/dL</strong>
        </li>
      ))}
    </ul>
    <Pager data={data} setPage={setPage} />
  </>;
}

export default function PatientRecord({ account }) {
  return (
    <Dialog>
      <DialogTrigger asChild><Button size="sm" variant="outline">Patient record</Button></DialogTrigger>
      <DialogContent className="max-w-2xl">
        <DialogTitle className="wrap-anywhere">{account.name} · Patient record</DialogTitle>
        <DialogDescription>Read-only glucose history. Record views are logged.</DialogDescription>
        <RecordDetails id={account.id} />
      </DialogContent>
    </Dialog>
  );
}
