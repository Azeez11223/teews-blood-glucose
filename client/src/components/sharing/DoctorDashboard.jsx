import { useState } from "react";
import { Copy, RefreshCw, Users } from "lucide-react";
import LoadState from "@/components/LoadState";
import Reports from "@/components/reports/Reports";
import ReadingHistory from "@/components/readings/ReadingHistory";
import { AdviceList } from "@/components/advice/Advice";
import Chat from "./Chat";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import useResource from "@/hooks/useResource";

export default function DoctorDashboard({ date, setDate, section, revision, refresh, accessId, setAccessId }) {
  const { data, error, retry } = useResource("/sharing", 0, 30000);
  const [copyMessage, setCopyMessage] = useState("");

  if (!data) return <LoadState error={error} retry={retry} />;
  const { contacts, doctorCode } = data;
  const selected = accessId === null ? contacts[0] : contacts.find(patient => patient.access_id === accessId);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(doctorCode);
      setCopyMessage("Copied");
    } catch {
      setCopyMessage("Select the code and copy it manually.");
    }
  }

  return (
    <div className="grid min-w-0 items-start gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
      <Card className="min-w-0">
        <CardHeader>
          <CardTitle>Your doctor code</CardTitle>
          <CardDescription>Give this code to patients to use in Share reports.</CardDescription>
          <div className="bg-accent mt-2 flex flex-wrap items-center justify-between gap-1 rounded-lg p-2">
            <code className="pl-1 font-semibold tracking-wider select-all">{doctorCode}</code>
            <Button size="icon" variant="ghost" aria-label="Copy doctor code" onClick={copyCode}><Copy /></Button>
          </div>
          {copyMessage && <p role="status" className="text-primary text-sm">{copyMessage}</p>}
        </CardHeader>
        <CardContent className="space-y-2">
          <div className="flex items-center justify-between border-t pt-3">
            <h2 className="flex items-center gap-2 font-semibold"><Users className="size-4" />Patients ({contacts.length})</h2>
            <Button size="icon" variant="ghost" aria-label="Refresh patients" title="Refresh patients" onClick={retry}>
              <RefreshCw />
            </Button>
          </div>
          {contacts.map((patient) => (
            <button type="button" key={patient.id} aria-pressed={selected?.id === patient.id}
              className="hover:bg-muted aria-pressed:bg-accent block w-full rounded-lg p-3 text-left text-sm wrap-anywhere"
              onClick={() => setAccessId(patient.access_id)}>
              <span className="block font-medium">{patient.name}</span>
              <span className="text-muted-foreground">{patient.email}</span>
            </button>
          ))}
        </CardContent>
      </Card>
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
          {section === "patients" && <Reports date={date} setDate={setDate} patientId={selected.id} />}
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
