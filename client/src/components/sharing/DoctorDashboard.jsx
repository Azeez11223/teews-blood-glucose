import { useState } from "react";
import { Copy, RefreshCw, Users } from "lucide-react";
import LoadState from "@/components/LoadState";
import Reports from "@/components/reports/Reports";
import Analytics from "@/components/reports/Analytics";
import PatientOverview from "./PatientOverview";
import ConnectionRequests from "./ConnectionRequests";
import MedicalProfile from "./MedicalProfile";
import ReadingHistory from "@/components/readings/ReadingHistory";
import { AdviceList } from "@/components/advice/Advice";
import Chat from "./Chat";
import { Button } from "@/components/ui/button";
import { Card, CardDescription, CardTitle } from "@/components/ui/card";
import { todayISO } from "@/lib/date";
import useResource from "@/hooks/useResource";

export default function DoctorDashboard({ date, setDate, section, revision, refresh, accessId, setAccessId }) {
  const today = todayISO();
  const overview = section === "overview";
  const { data, error, retry, reload } = useResource(overview ? `/reports/overview?date=${today}` : "/sharing", overview ? revision : 0, 30000);
  const [copyMessage, setCopyMessage] = useState("");

  if (!data) return <LoadState error={error} retry={retry} />;
  const { contacts, doctorCode } = data;

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(doctorCode);
      setCopyMessage("Copied");
    } catch {
      setCopyMessage("Select the code and copy it manually.");
    }
  }

  function open(patient, destination) {
    setAccessId(patient.access_id);
    setDate(today);
    location.hash = destination;
  }

  if (overview) return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="bg-accent flex flex-wrap items-center gap-2 rounded-lg px-3 py-1 text-sm">
          Your doctor code <code className="font-semibold tracking-wider select-all">{doctorCode}</code>
          <Button size="icon" variant="ghost" aria-label="Copy doctor code" onClick={copyCode}><Copy /></Button>
          {copyMessage && <span role="status">{copyMessage}</span>}
        </div>
        <Button variant="outline" size="sm" onClick={refresh}><RefreshCw />Refresh patients</Button>
      </div>
      <ConnectionRequests incoming revision={revision} refresh={refresh} />
      <PatientOverview patients={data.patients} today={today} open={open} />
    </>
  );

  const selected = accessId === null ? contacts[0] : contacts.find(patient => patient.access_id === accessId);
  return (
    <div className="grid min-w-0 grid-cols-1 gap-5">
      <div className="flex min-w-0 items-center gap-2">
        <Users className="text-primary size-5 shrink-0" />
        <select className="bg-card min-w-0 flex-1 truncate rounded-lg border p-2 text-sm" aria-label="Select patient"
          value={selected?.access_id ?? ""} onChange={event => { setAccessId(Number(event.target.value)); setDate(today); }}>
          {!selected && <option value="" disabled>Select patient</option>}
          {contacts.map(p => <option key={p.access_id} value={p.access_id}>{p.name} · {p.email}</option>)}
        </select>
        <Button size="icon" variant="outline" aria-label="Refresh patients" onClick={reload}><RefreshCw /></Button>
      </div>
      {selected ? (
        <section key={selected.access_id} className="grid min-w-0 gap-4">
          <div className="text-sm wrap-anywhere">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg font-semibold">{selected.name}</h2>
              <Chat role="doctor" accessId={selected.access_id} />
            </div>
            <p className="text-muted-foreground">{selected.email} · Joined {new Date(selected.created_at).toLocaleDateString()}</p>
            <p className="text-muted-foreground">Read-only records · {selected.granted_at
              ? `Shared ${new Date(selected.granted_at).toLocaleDateString()}` : "Existing grant"}</p>
          </div>
          {section === "patients" && <>
            <MedicalProfile patientId={selected.id} />
            <Analytics date={date} setDate={setDate} patientId={selected.id} />
            <Reports date={date} setDate={setDate} patientId={selected.id} />
          </>}
          {section === "readings" && <ReadingHistory patient={selected} revision={revision} onChange={refresh} />}
          {["advice", "follow-ups"].includes(section) && (
            <AdviceList patient={selected} followUps={section === "follow-ups"} revision={revision} refresh={refresh} />
          )}
        </section>
      ) : (
        <Card className="items-center gap-3 px-6 py-16 text-center">
          <Users className="text-primary size-8" />
          <CardTitle>{contacts.length ? "Select a patient" : "No shared reports yet"}</CardTitle>
          <CardDescription>{contacts.length
            ? "The previous share is unavailable. Choose an active share from your patient list."
            : "When a patient grants access, refresh your patient list to view their reports."}</CardDescription>
        </Card>
      )}
    </div>
  );
}
