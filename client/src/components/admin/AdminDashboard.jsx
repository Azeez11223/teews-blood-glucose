import { useState } from "react";
import { BarChart, Bar, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import LoadState from "@/components/LoadState";
import { ActionError, Field, Pager } from "@/components/Controls";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import useResource from "@/hooks/useResource";
import useAction from "@/hooks/useAction";
import api from "@/services/api";
import Management from "./Management";

function Audit({ isSuper, revision }) {
  const [page, setPage] = useState(1);
  const [type, setType] = useState("");
  const { data, retry, error } = useResource(`/admin/audit?type=${type}&page=${page}&limit=15`, revision);
  const types = { "": "All permitted events", account: "Accounts and roles", verification: "Doctor reviews", record: "Patient record views" };
  if (isSuper) Object.assign(types, {
    sharing: "Report access", setting: "Settings", medical: "Health profile changes", consultation: "Consultation files",
  });
  return (
    <Card className="min-w-0 p-5">
      <h2 className="text-xl font-semibold">Audit log</h2>
      <Field label="Event type" value={type} options={types} onChange={e => { setType(e.target.value); setPage(1); }} />
      {!data ? <LoadState error={error} retry={retry} /> : (
        <>
          {!data.events.length && <p className="text-sm">No events yet.</p>}
          <ol className="divide-y text-sm">
            {data.events.map(event => (
              <li className="flex flex-wrap items-center justify-between gap-2 py-3 wrap-anywhere" key={event.id}>
                <div>
                  <p className="font-medium capitalize">{event.action.replaceAll(".", " ").replaceAll("_", " ")}</p>
                  <p className="text-muted-foreground">By {event.actor_name} · {event.resource_type} #{event.resource_id}</p>
                </div>
                <time>{new Date(event.created_at).toLocaleString()}</time>
              </li>
            ))}
          </ol>
          <Pager data={data} setPage={setPage} />
        </>
      )}
    </Card>
  );
}

function Settings({ refresh, revision }) {
  const { data, error, retry } = useResource("/admin/settings", revision);
  const action = useAction();
  if (!data) return <LoadState error={error} retry={retry} />;
  function submit(event) {
    event.preventDefault();
    const days = new FormData(event.currentTarget).get("days");
    action.run(() => api.patch("/admin/settings", { days }), refresh);
  }
  return (
    <Card className="p-6">
      <h2 className="text-xl font-semibold">Reminder settings</h2>
      <p className="text-muted-foreground text-sm">Patients see an in-app reminder when a follow-up falls within this window. Set 0 for the day itself.</p>
      <form className="grid max-w-sm gap-4" onSubmit={submit}>
        <Field name="days" label="Days before follow-up" defaultValue={data.days} type="number" min={0} max={30} required />
        <ActionError error={action.error} />
        <Button disabled={action.pending}>Save settings</Button>
      </form>
    </Card>
  );
}

const metrics = {
  total: "All accounts", patients: "Patients", doctors: "Doctors", admins: "Admins",
  verified: "Verified doctors", pending: "Pending review", active: "Active accounts",
  inactive: "Inactive accounts", grants: "Active shares", revoked: "Revoked shares",
  advice: "Advice issued", completed: "Completed advice", responses: "Conversation replies",
};

function Analytics({ revision }) {
  const { data, error, retry } = useResource("/admin/stats", revision, 30000);
  if (!data) return <LoadState error={error} retry={retry} />;
  return (
    <>
      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Object.entries(metrics).map(([key, label]) => data[key] !== undefined && (
          <div className="bg-card rounded-xl border p-4 first:bg-accent" key={key}>
            <dt className="text-muted-foreground text-sm">{label}</dt>
            <dd className="mt-1 text-3xl font-semibold tabular-nums">{data[key]}</dd>
          </div>
        ))}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button asChild><a href="#users">Manage patients and doctors</a></Button>
        <Button asChild variant="outline"><a href="#verification">Review doctors ({data.pending})</a></Button>
      </div>
      {data.trend && (
        <Card className="min-w-0 p-5">
          <h2 className="text-lg font-semibold">Registrations · Last six months</h2>
          <div className="h-52 min-w-0 text-xs">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data.trend}>
                <XAxis dataKey="month" stroke="var(--muted-foreground)" />
                <YAxis allowDecimals={false} width={28} stroke="var(--muted-foreground)" />
                <Tooltip contentStyle={{ background: "var(--card)" }} />
                <Bar dataKey="registrations" fill="var(--primary)" radius={[5, 5, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </Card>
      )}
    </>
  );
}

export default function AdminDashboard(props) {
  if (props.section === "overview") return <Analytics {...props} />;
  if (props.section === "audit") return <Audit {...props} />;
  if (props.section === "settings") return <Settings {...props} />;
  return <Management key={props.section} {...props} />;
}
