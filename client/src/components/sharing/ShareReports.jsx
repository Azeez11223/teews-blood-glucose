import { Stethoscope } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Confirm } from "@/components/Controls";
import { Card } from "@/components/ui/card";
import useResource from "@/hooks/useResource";
import api from "@/services/api";
import Chat from "./Chat";
import DoctorFinder from "./DoctorFinder";
import ConnectionRequests from "./ConnectionRequests";

function AccessSettings({ refresh, revision, history }) {
  const { data, error, retry } = useResource("/sharing", revision, 30000);

  return (
    <>
      <ConnectionRequests refresh={refresh} revision={revision} />
      <DoctorFinder refresh={refresh} revision={revision} />
      <h3 className="border-t pt-4 text-sm font-medium">Doctors with access</h3>
      {!data ? <LoadState error={error} retry={retry} /> : !data.contacts.length ? (
        <p className="text-muted-foreground text-sm">No doctor has access to your reports.</p>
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
                  trigger={<Button size="sm" variant="outline">Revoke</Button>}
                  request={() => api.delete(`/sharing/${doctor.id}`)}
                  onSuccess={refresh} confirm="Revoke access" destructive />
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

const disclosure = "Choose an approved doctor or enter their 12-character code. You control doctor access. Administrators can separately view read-only glucose records, and those views are logged.";

export function MyDoctors({ refresh, revision }) {
  return (
    <Card className="min-w-0 gap-4 p-6">
      <h2 className="text-xl font-semibold">My doctors</h2>
      <p className="text-muted-foreground text-sm">{disclosure}</p>
      <AccessSettings refresh={refresh} revision={revision} history />
    </Card>
  );
}

export default function ShareReports({ refresh, revision }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="outline" className="bg-card"><Stethoscope />Share reports</Button>
      </DialogTrigger>
      <DialogContent>
        <DialogTitle>Share reports</DialogTitle>
        <DialogDescription>{disclosure}</DialogDescription>
        <AccessSettings refresh={refresh} revision={revision} />
      </DialogContent>
    </Dialog>
  );
}
