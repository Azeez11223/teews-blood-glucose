import { useState } from "react";
import { PenLine } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Field, ActionError } from "@/components/Controls";
import useAction from "@/hooks/useAction";
import { todayISO } from "@/lib/date";
import api from "@/services/api";

export default function AdviceForm({ patient, advice, reading, categories, refresh }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const label = advice ? "Edit advice" : reading ? "Advise" : "New advice";
  const originalDate = advice?.follow_up_date;
  function submit(event) {
    event.preventDefault();
    const values = Object.fromEntries(new FormData(event.currentTarget));
    values.follow_up_date ||= null;
    values.observation = values.observation.trim() || null;
    action.run(() => advice
      ? api.patch(`/advice/${advice.id}`, values)
      : api.post("/advice", { ...values, patient_id: patient.id, report_access_id: patient.access_id, reading_id: reading?.id }),
    () => { setOpen(false); refresh(); });
  }
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant={reading || advice ? "outline" : "default"}><PenLine />{label}</Button>
      </DialogTrigger>
      <DialogContent className="max-w-lg">
        <DialogTitle>{label} · {patient.name}</DialogTitle>
        <DialogDescription>
          {reading?.is_sample && "Synthetic sample · "}
          {reading && `${reading.reading_date} · ${reading.slot} · ${reading.glucose_value} mg/dL. `}
          The patient can see observations and previous versions. Updates require a fresh acknowledgment.
        </DialogDescription>
        <form onSubmit={submit} className="grid gap-4">
          <Field label="Title" name="title" required maxLength={140} defaultValue={advice?.title} />
          <Field multiline label="Clinical observations (optional)" name="observation" maxLength={2000}
            defaultValue={advice?.observation ?? ""} />
          <Field multiline label="Personalized advice" name="description" required maxLength={5000}
            defaultValue={advice?.description} />
          <Field label="Category" name="category" options={categories} defaultValue={advice?.category} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Priority" name="priority" options={{ NORMAL: "Normal", IMPORTANT: "Important", URGENT: "Urgent" }}
              defaultValue={advice?.priority} />
            <Field label="Follow-up date (optional)" type="date" name="follow_up_date"
              defaultValue={originalDate ?? ""} min={originalDate && originalDate < todayISO() ? originalDate : todayISO()} />
          </div>
          <ActionError error={action.error} />
          <Button disabled={action.pending}>{advice ? "Save revision" : "Send advice"}</Button>
        </form>
      </DialogContent>
    </Dialog>
  );
}
