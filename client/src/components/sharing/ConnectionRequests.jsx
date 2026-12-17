import { UserRoundPlus } from "lucide-react";
import { ActionError } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import api from "@/services/api";

export default function ConnectionRequests({ incoming = false, revision, refresh }) {
  const { data, error, retry } = useResource("/sharing/requests", revision, 15000);
  const action = useAction();
  if (error) return <LoadState error={error} retry={retry} />;
  if (!data?.requests.length) return null;

  function resolve(id, decision) {
    const path = `/sharing/requests/${id}`;
    action.run(() => incoming ? api.patch(path, { decision }) : api.delete(path), refresh);
  }

  return (
    <Card className="min-w-0 gap-2 p-4">
      <h3 className="flex items-center gap-2 font-semibold">
        <UserRoundPlus className="text-primary size-5" />
        {incoming ? "Connection requests" : "Waiting for approval"} ({data.requests.length})
      </h3>
      <p className="text-muted-foreground text-sm">
        {incoming ? "Approve to view this patient’s shared records and start a conversation."
          : "These doctors cannot see your records yet. You can also connect immediately with a doctor code."}
      </p>
      <ul className="divide-y">
        {data.requests.map(request => (
          <li key={request.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
            <div className="min-w-0 text-sm wrap-anywhere">
              <p className="font-medium">{request.name}</p>
              <p className="text-muted-foreground text-xs">
                {incoming && `${request.patient_code} · `}Requested {new Date(request.created_at).toLocaleDateString()}
              </p>
            </div>
            <div className="flex flex-wrap gap-2">
              {incoming && <Button size="sm" disabled={action.pending}
                onClick={() => resolve(request.id, "approved")}>Approve</Button>}
              <Button size="sm" variant="outline" disabled={action.pending}
                onClick={() => resolve(request.id, "declined")}>{incoming ? "Decline" : "Cancel request"}</Button>
            </div>
          </li>
        ))}
      </ul>
      <ActionError error={action.error} />
    </Card>
  );
}
