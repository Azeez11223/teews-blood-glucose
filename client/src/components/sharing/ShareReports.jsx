import { useState } from "react";
import { Stethoscope } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Confirm } from "@/components/Controls";
import { Card } from "@/components/ui/card";
import useResource from "@/hooks/useResource";
import api, { errorMessage } from "@/services/api";
import Chat from "./Chat";

function AccessSettings({ refresh, history }) {
  const { data, error, retry } = useResource("/sharing", 0, 30000);
  const [code, setCode] = useState("");
  const [pending, setPending] = useState(false);
  const [message, setMessage] = useState("");
  const [failure, setFailure] = useState("");

  async function updateAccess() {
    setPending(true);
    setMessage("");
    setFailure("");
    try {
      const response = await api.post("/sharing", { doctorCode: code });
      setMessage(response.data.message);
      setCode("");
      retry();
      refresh();
    } catch (error) {
      setFailure(errorMessage(error));
    } finally {
      setPending(false);
    }
  }

  return (
    <>
      <form className="grid gap-3" onSubmit={(event) => {
        event.preventDefault();
        updateAccess();
      }}>
        <Label htmlFor="doctor-code">Doctor code</Label>
        <Input id="doctor-code" required value={code} autoComplete="off"
          placeholder="12-character code" onChange={(event) => setCode(event.target.value)} />
        <Button type="submit" disabled={pending || !code.trim()}>Grant report access</Button>
      </form>
      {failure && <p role="alert" className="text-destructive text-sm">{failure}</p>}
      {message && <p role="status" className="text-primary text-sm wrap-anywhere">{message}</p>}
      <h3 className="border-t pt-4 text-sm font-medium">Doctors with access</h3>
      {!data ? <LoadState error={error} retry={retry} /> : !data.contacts.length ? (
        <p className="text-muted-foreground text-sm">Only you can see your reports.</p>
      ) : (
        <ul className="divide-y">
          {data.contacts.map((doctor) => (
            <li key={doctor.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
              <div className="min-w-0 text-sm wrap-anywhere">
                <p className="font-medium">{doctor.name}</p>
                <p className="text-muted-foreground">{doctor.email}</p>
                <p>{doctor.specialization || "Profile incomplete"} · {doctor.verification_status}</p>
                {(!doctor.is_active || doctor.verification_status !== "verified") && (
                  <p className="text-muted-foreground">Access paused until active and approved.</p>
                )}
              </div>
              <div className="flex items-center gap-2">
                <Chat role="patient" accessId={doctor.access_id} />
                <Confirm title={`Revoke access for ${doctor.name}?`}
                  description="Neither of you can send more messages. Your doctor loses access to your records and conversations. You keep your chat history and advice."
                  trigger={<Button size="sm" variant="outline" disabled={pending}>Revoke</Button>}
                  request={() => api.delete(`/sharing/${doctor.id}`)}
                  onSuccess={() => { retry(); refresh(); setMessage(""); }} confirm="Revoke access" destructive />
              </div>
            </li>
          ))}
        </ul>
      )}
      {history && data && (
        <section className="space-y-3 border-t pt-4 text-sm">
          <h3 className="font-semibold">Sharing history</h3>
          {!data.history.length && <p>No previous grants.</p>}
          {data.history.map(item => (
            <div key={item.access_id} className="bg-muted/50 rounded-lg p-3">
              <strong>{item.name}</strong>
              <p>{item.granted_at ? `Shared ${new Date(item.granted_at).toLocaleString()}` : "Shared before activity tracking began"}</p>
              {item.revoked_at && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p>Revoked {new Date(item.revoked_at).toLocaleString()}</p>
                  <Chat role="patient" accessId={item.access_id} />
                </div>
              )}
            </div>
          ))}
        </section>
      )}
    </>
  );
}

const disclosure = "Use the code from an approved doctor. They can see your name, email, readings and reports, chat with you and send advice until you revoke access. They cannot change your readings.";

export function MyDoctors({ refresh }) {
  return (
    <Card className="min-w-0 gap-4 p-6">
      <h2 className="text-xl font-semibold">My doctors</h2>
      <p className="text-muted-foreground text-sm">{disclosure}</p>
      <AccessSettings refresh={refresh} history />
    </Card>
  );
}

export default function ShareReports({ refresh }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-card"><Stethoscope />Share reports</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Share reports</DialogTitle>
        <DialogDescription>{disclosure}</DialogDescription>
        <AccessSettings refresh={refresh} />
      </DialogContent>
    </Dialog>
  );
}
