import { useEffect, useRef, useState } from "react";
import { Download, FileText, HeartPulse, Upload } from "lucide-react";
import { ActionError, Confirm, Field } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import { formatDate, todayISO } from "@/lib/date";
import api from "@/services/api";
import downloadFile from "@/services/download";

const path = "/profile/medical";
const groups = ["A+", "A-", "B+", "B-", "AB+", "AB-", "O+", "O-"];
const options = { "": "Unknown / not provided", ...Object.fromEntries(groups.map(group => [group, group])) };

function HealthForm({ profile, reload }) {
  const action = useAction();
  function save(event) {
    event.preventDefault();
    const body = Object.fromEntries(new FormData(event.currentTarget));
    body.medical_conditions = body.medical_conditions.trim();
    action.run(() => api.put(path, body), reload);
  }
  return (
    <form className="grid min-w-0 gap-4" onSubmit={save}>
      <div className="grid min-w-0 gap-4 sm:grid-cols-3">
        <Field name="blood_group" label="Blood group" options={options} defaultValue={profile.blood_group ?? ""} />
        <Field name="height_cm" label="Height (cm)" type="number" min="20" max="300" step="0.1"
          defaultValue={profile.height_cm ?? ""} />
        <Field name="weight_kg" label="Weight (kg)" type="number" min="0.1" max="700" step="0.1"
          defaultValue={profile.weight_kg ?? ""} />
      </div>
      <Field name="medical_conditions" label="Medical conditions and history" multiline maxLength={2000}
        placeholder="Any serious or ongoing conditions, allergies or past surgeries" defaultValue={profile.medical_conditions ?? ""} />
      <ActionError error={action.error} />
      <Button className="justify-self-start" disabled={action.pending}>Save health details</Button>
    </form>
  );
}

function HealthSummary({ profile }) {
  return (
    <dl className="grid min-w-0 grid-cols-3 gap-3 text-sm">
      {[
        ["Blood group", profile.blood_group],
        ["Height", profile.height_cm && `${profile.height_cm} cm`],
        ["Weight", profile.weight_kg && `${profile.weight_kg} kg`],
      ].map(([label, value]) => <div key={label}>
        <dt className="text-muted-foreground">{label}</dt>
        <dd className="font-semibold">{value || "—"}</dd>
      </div>)}
      <div className="col-span-3">
        <dt className="text-muted-foreground">Medical conditions and history</dt>
        <dd className="whitespace-pre-wrap wrap-anywhere">{profile.medical_conditions || "Not provided"}</dd>
      </div>
    </dl>
  );
}

function ReportUpload({ reload }) {
  const action = useAction();
  function upload(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const body = new FormData(form);
    action.run(() => api.post(`${path}/reports`, body, { timeout: 60000 }), () => {
      form.reset();
      reload();
    });
  }
  return (
    <form className="grid min-w-0 gap-3" onSubmit={upload}>
      <div className="grid min-w-0 gap-3 sm:grid-cols-2">
        <Field label="Report title" name="title" placeholder="Doctor or clinic and visit type" maxLength={120} required />
        <Field label="Consultation date (optional)" name="consultation_date" type="date" max={todayISO()} />
      </div>
      <Field label="Report file" name="report" type="file" accept=".pdf,.jpg,.jpeg,.png" required
        onChange={e => e.target.setCustomValidity(e.target.files[0]?.size > 5 * 1024 * 1024 ? "Choose a file up to 5 MB." : "")} />
      <p className="text-muted-foreground text-xs">PDF, JPEG or PNG · Up to 5 MB per report · 20 reports maximum</p>
      <ActionError error={action.error} />
      <Button disabled={action.pending} className="justify-self-start"><Upload />{action.pending ? "Uploading…" : "Upload report"}</Button>
    </form>
  );
}

function Consultation({ report, query, reload }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const request = useRef(null);
  useEffect(() => () => request.current?.abort(), []);
  const url = `${path}/reports/${report.id}`;
  async function download() {
    const controller = new AbortController();
    request.current = controller;
    setBusy(true);
    setError("");
    try {
      await downloadFile(url + query, report.file_type, controller.signal);
    } catch (e) {
      if (controller.signal.aborted) return;
      if ([403, 404].includes(e.response?.status)) reload();
      setError("Report unavailable. Please try again.");
    } finally {
      if (!controller.signal.aborted) setBusy(false);
    }
  }
  return (
    <li className="flex min-w-0 flex-wrap items-center justify-between gap-3 py-3 text-sm">
      <div className="min-w-0 flex-1 basis-48">
        <p className="font-medium wrap-anywhere">{report.title}</p>
        <p className="text-muted-foreground text-xs">
          {report.consultation_date ? formatDate(report.consultation_date) : `Uploaded ${new Date(report.uploaded_at).toLocaleDateString()}`}
          {" · "}{report.file_type.toUpperCase()} · {Math.ceil(report.size / 1024)} KB
        </p>
        <ActionError error={error} />
      </div>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={busy} onClick={download}><Download />Download</Button>
        {!query && <Confirm title="Remove consultation report?" destructive
          description="This permanently deletes the uploaded file. Connected doctors will lose access to it."
          trigger={<Button size="sm" variant="ghost">Remove</Button>}
          request={() => api.delete(url)} onSuccess={reload} confirm="Remove report" />}
      </div>
    </li>
  );
}

export default function MedicalProfile({ patientId }) {
  const query = patientId ? `?patientId=${patientId}` : "";
  const { data, error, retry, reload } = useResource(path + query, 0, patientId ? 15000 : 0);
  if (!data) return <LoadState error={error} retry={retry} />;
  const { profile, reports } = data;
  return (
    <Card className="min-w-0 gap-4 p-5">
      <h2 className="flex items-center gap-2 text-xl font-semibold"><HeartPulse className="text-primary size-5" />Health details</h2>
      {patientId ? <HealthSummary profile={profile} /> : <>
        <p className="text-muted-foreground text-sm">
          These fields are optional. Doctors with active access can see your health details and download consultation reports you upload here.
        </p>
        <HealthForm profile={profile} reload={reload} />
      </>}
      <h3 className="flex items-center gap-2 border-t pt-4 font-semibold">
        <FileText className="text-primary size-5 shrink-0" />Previous consultation reports ({reports.length})
      </h3>
      {!patientId && reports.length < 20 && <ReportUpload reload={reload} />}
      {reports.length ? <ul className="min-w-0 divide-y">
        {reports.map(report => <Consultation key={report.id} report={report} query={query} reload={reload} />)}
      </ul> : <p className="text-muted-foreground text-sm">No consultation reports uploaded.</p>}
    </Card>
  );
}
