import { useState } from "react";
import { BadgeCheck, Check, Search, Stethoscope } from "lucide-react";
import { ActionError, Confirm, Pager } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import api from "@/services/api";

function DoctorRow({ doctor, code, onShared }) {
  const { id, name, specialization, qualification, experience_years: years, connected, pending } = doctor;
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0 flex-1 basis-44 text-sm wrap-anywhere">
        <p className="flex items-center gap-1.5 font-semibold">
          <BadgeCheck className="text-primary size-4 shrink-0" aria-label="Approved" />{name}
        </p>
        <p>{specialization}</p>
        <p className="text-muted-foreground text-xs">{qualification} · {years} {years === 1 ? "year" : "years"} of experience</p>
      </div>
      {connected ? (
        <span className="text-primary flex items-center gap-1 text-sm font-medium"><Check className="size-4" />Connected</span>
      ) : pending && !code ? (
        <span className="bg-muted rounded-full px-3 py-1 text-xs font-medium">Awaiting approval</span>
      ) : (
        <Confirm title={code ? `Share now with ${name}?` : `Send a connection request to ${name}?`}
          description={`${code ? "Sharing starts immediately without doctor approval." : "The doctor sees your name and patient ID. Sharing starts only after they approve."} Once connected, this doctor can view your health details, download past and future glucose and consultation reports, send advice and chat. PDFs include your ID, name, phone and email. Revoke access anytime in My doctors.`}
          trigger={<Button size="sm" aria-label={`${code ? "Share now with" : "Connect with"} ${name}`}>{code ? "Share now" : "Connect"}</Button>}
          request={() => api.post("/sharing", code ? { doctorCode: code } : { doctorId: id })}
          onSuccess={onShared} confirm={code ? "Grant report access" : "Send request"} />
      )}
    </div>
  );
}

function Directory({ revision, refresh }) {
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);
  const params = new URLSearchParams({ search: search.trim(), page, limit: 5 });
  const { data, error, retry } = useResource(`/sharing/doctors?${params}`, revision, 30000);
  return (
    <div className="grid min-w-0 gap-2">
      <p className="text-muted-foreground text-sm">Connect sends a request. Your records stay private until the doctor approves.</p>
      <div className="relative">
        <Search className="text-muted-foreground absolute top-2.5 left-3 size-4" />
        <Input type="search" className="pl-9" aria-label="Search doctors by name or specialty"
          placeholder="Search by name or specialty" value={search} maxLength={120}
          onChange={e => { setSearch(e.target.value); setPage(1); }} />
      </div>
      {!data ? <LoadState error={error} retry={retry} /> : <>
        <ul className="divide-y">
          {data.doctors.map(doctor => (
            <li key={doctor.id}><DoctorRow doctor={doctor} onShared={refresh} /></li>
          ))}
        </ul>
        {!data.doctors.length && <p className="text-muted-foreground py-3 text-sm">
          {search.trim() ? "No matching doctors. Try another name or specialty." : "No approved doctors available right now."}
        </p>}
        <Pager data={data} setPage={setPage} />
      </>}
    </div>
  );
}

function CodeLookup({ refresh }) {
  const [code, setCode] = useState("");
  const [doctor, setDoctor] = useState(null);
  const lookup = useAction();

  function find(event) {
    event.preventDefault();
    setDoctor(null);
    lookup.run(() => api.post("/sharing/lookup", { doctorCode: code }), data => setDoctor(data.doctor));
  }

  return (
    <>
      <form className="grid gap-3" onSubmit={find}>
        <p className="text-muted-foreground text-sm">Have a doctor’s code? Confirm their name to share immediately, without waiting for approval.</p>
        <label className="grid gap-2 text-sm font-medium">
          Doctor code
          <Input required autoComplete="off" placeholder="12-character code" value={code} disabled={lookup.pending}
            onChange={event => { setDoctor(null); setCode(event.target.value.trim().toUpperCase()); }} />
        </label>
        <Button type="submit" disabled={lookup.pending || !code}>{lookup.pending ? "Searching…" : "Find doctor"}</Button>
        <ActionError error={lookup.error} />
      </form>
      {doctor && <DoctorRow doctor={doctor} code={code} onShared={() => {
        setDoctor(null);
        setCode("");
        refresh();
      }} />}
    </>
  );
}

export default function DoctorFinder({ revision, refresh }) {
  return (
    <Tabs defaultValue="directory" className="min-w-0 gap-4">
      <TabsList aria-label="Connect with a doctor" className="grid h-auto w-full grid-cols-2">
        <TabsTrigger value="directory" className="min-h-10 text-xs whitespace-normal sm:text-sm">Available doctors</TabsTrigger>
        <TabsTrigger value="code" className="min-h-10 text-xs whitespace-normal sm:text-sm">Use doctor code</TabsTrigger>
      </TabsList>
      <TabsContent value="directory"><Directory revision={revision} refresh={refresh} /></TabsContent>
      <TabsContent value="code"><CodeLookup key={revision} refresh={refresh} /></TabsContent>
    </Tabs>
  );
}

export function DashboardDoctors(props) {
  return (
    <Card className="min-w-0 gap-4 p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-xl font-semibold tracking-tight">
          <Stethoscope className="text-primary size-5" />Connect with a doctor
        </h2>
        <a href="#doctors" className="text-primary text-sm font-medium hover:underline">Manage access</a>
      </div>
      <DoctorFinder {...props} />
    </Card>
  );
}
