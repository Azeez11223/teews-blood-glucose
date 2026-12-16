import { useState } from "react";
import { ChevronLeft, ChevronRight, History, Pencil, Trash2 } from "lucide-react";
import LoadState from "@/components/LoadState";
import GlucoseForm from "@/components/readings/GlucoseForm";
import { ReadingAdvice } from "@/components/advice/Advice";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import useResource from "@/hooks/useResource";
import { formatDate } from "@/lib/date";
import { slots } from "@/lib/slots";
import api, { errorMessage } from "@/services/api";

function ReadingAction({ reading, onChange, remove = false }) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const title = remove ? "Delete reading" : "Edit reading";
  const description = `${slots[reading.slot].label} · ${formatDate(reading.reading_date)}`;

  async function confirmDelete() {
    setBusy(true);
    try {
      const { data } = await api.delete(`/readings/${reading.id}`);
      onChange(data);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { setOpen(next); setError(""); }}>
      <DialogTrigger asChild>
        <Button size="icon" variant="ghost" title={title} aria-label={`${title}: ${description}`}
          className={remove ? "text-muted-foreground hover:text-destructive hover:bg-destructive/10" : "text-muted-foreground"}>
          {remove ? <Trash2 /> : <Pencil />}
        </Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}{remove && "?"}</DialogTitle>
        <DialogDescription>{description} · {reading.glucose_value} mg/dL</DialogDescription>
        {remove ? (
          <>
            <p className="text-sm">This reading will be removed from your history and reports.</p>
            {error && <p className="text-destructive text-sm" role="alert">{error}</p>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancel</Button>
              <Button variant="destructive" disabled={busy} onClick={confirmDelete}>Delete reading</Button>
            </div>
          </>
        ) : (
          <GlucoseForm reading={reading} onSaved={onChange} onCancel={() => setOpen(false)} />
        )}
      </DialogContent>
    </Dialog>
  );
}

export default function ReadingHistory({ revision, onChange, patient }) {
  const [page, setPage] = useState(1);
  const owner = patient ? `&patientId=${patient.id}` : "";
  const { data, loading, error, retry } = useResource(`/readings?page=${page}&limit=8${owner}`, revision);
  const readings = data?.readings ?? [];

  function handleDelete(result) {
    if (readings.length === 1 && page > 1) setPage(page - 1);
    onChange(result);
  }

  return (
    <Card className="min-w-0 gap-4">
      <CardHeader>
        <CardTitle className="flex items-center gap-2 text-xl tracking-tight">
          <History className="text-primary size-5" />Reading history
          {data && <Badge variant="secondary">{data.total}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent>
        {(loading || error) && <LoadState error={error} retry={retry} />}
        {data && !readings.length && page > 1 && (
          <Button variant="outline" onClick={() => setPage(1)}>Back to first page</Button>
        )}
        {data && !readings.length && page === 1 && (
          <p className="text-muted-foreground py-8 text-center text-sm">No readings recorded yet.</p>
        )}
        {readings.length > 0 && (
          <ul className="divide-y border-t">
            {readings.map((reading) => {
              const { icon: Icon, label, color } = slots[reading.slot];
              return (
                <li key={reading.id} className="grid grid-cols-[1fr_auto] items-center gap-x-2 gap-y-1 py-3 text-sm sm:grid-cols-[1fr_1.4fr_1fr_auto]">
                  <time className="text-muted-foreground text-xs sm:text-sm" dateTime={reading.reading_date}>
                    {formatDate(reading.reading_date)}
                  </time>
                  <span className="row-start-2 flex flex-wrap items-center gap-2 font-medium sm:row-auto">
                    <Icon className={`size-4 ${color}`} />{label}
                    {reading.is_sample && <Badge variant="outline">Sample</Badge>}
                  </span>
                  <span className="text-right sm:text-left">
                    <strong className="text-base font-semibold tabular-nums">{reading.glucose_value}</strong>
                    <span className="text-muted-foreground ml-1 text-xs">mg/dL</span>
                  </span>
                  {patient ? (
                    <ReadingAdvice reading={reading} patient={patient} refresh={onChange} />
                  ) : (
                    <div className="flex justify-end">
                      <ReadingAction reading={reading} onChange={onChange} />
                      <ReadingAction reading={reading} onChange={handleDelete} remove />
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {data?.totalPages > 1 && (
          <nav aria-label="History pages" className="flex flex-wrap items-center justify-between gap-2 border-t pt-4">
            <span className="text-muted-foreground text-sm" aria-live="polite">Page {page} of {data.totalPages}</span>
            <div className="flex gap-2">
              <Button variant="outline" size="sm" aria-label="Previous page" disabled={page === 1} onClick={() => setPage(page - 1)}>
                <ChevronLeft /><span className="hidden sm:inline">Previous</span>
              </Button>
              <Button variant="outline" size="sm" aria-label="Next page" disabled={page === data.totalPages} onClick={() => setPage(page + 1)}>
                <span className="hidden sm:inline">Next</span><ChevronRight />
              </Button>
            </div>
          </nav>
        )}
      </CardContent>
    </Card>
  );
}
