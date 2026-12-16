import { useState } from "react";
import { CalendarDays, MessageCircle, Stethoscope } from "lucide-react";
import AdviceForm from "./AdviceForm";
import { ActionError, Confirm, Field } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import { formatDate, todayISO } from "@/lib/date";
import api from "@/services/api";

const statuses = { PENDING: "Unread", READ: "Read", ACKNOWLEDGED: "Acknowledged", COMPLETED: "Completed", ARCHIVED: "Archived" };
const categories = Object.fromEntries([
  "General health", "Diet and nutrition", "Physical activity", "Lifestyle",
  "Glucose monitoring", "Follow-up consultation", "Medication-related guidance",
].map(label => [label, label]));

function Timeline({ id, refresh }) {
  const { data, retry, error } = useResource(`/advice/${id}`, 0, 30000);
  const action = useAction();
  if (!data) return <LoadState error={error} retry={retry} />;

  function reply(event) {
    event.preventDefault();
    const message = new FormData(event.currentTarget).get("message");
    action.run(() => api.post(`/advice/${id}/responses`, { message }), refresh);
  }

  return (
    <div className="grid gap-4 border-t pt-4 text-sm">
      <h4 className="font-semibold">Conversation & revisions</h4>
      <ol className="ml-1 grid gap-3 border-l pl-4">
        <li>Created {new Date(data.advice.created_at).toLocaleString()}</li>
        {[...data.revisions, ...data.responses].sort((a, b) => a.created_at.localeCompare(b.created_at)).map(item => {
          const old = item.previous_content;
          return (
            <li className="bg-muted/60 rounded-lg p-3" key={`${old ? "edit" : "reply"}-${item.id}`}>
              <p className="text-muted-foreground mb-1 text-xs">
                {old ? "Advice revised" : `${item.sender_name} · ${item.sender_role}`} · {new Date(item.created_at).toLocaleString()}
              </p>
              {old ? (
                <details>
                  <summary className="cursor-pointer font-medium">Previous version: {old.title}</summary>
                  <p className="mt-2">{old.category} · {old.priority} · {statuses[old.status]}</p>
                  <p className="whitespace-pre-wrap">{old.observation}</p>
                  <p className="whitespace-pre-wrap">{old.description}</p>
                  {old.follow_up_date && <p>Follow-up: {formatDate(old.follow_up_date)}</p>}
                </details>
              ) : <p className="whitespace-pre-wrap">{item.message}</p>}
            </li>
          );
        })}
      </ol>
      {data.advice.active && data.advice.status !== "ARCHIVED" && (
        <form onSubmit={reply} className="grid gap-2">
          <Field multiline label="Your reply" name="message" required maxLength={3000} />
          <ActionError error={action.error} />
          <Button className="justify-self-start" size="sm" disabled={action.pending}>Send reply</Button>
        </form>
      )}
    </div>
  );
}

function AdviceCard({ item, patient, refresh }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  const archived = item.status === "ARCHIVED";
  const change = status => api.patch(`/advice/${item.id}/status`, { status });
  const progress = { READ: "Mark read", ACKNOWLEDGED: "Acknowledge", COMPLETED: "Mark completed" };
  const steps = Object.keys(statuses);
  return (
    <Card className="min-w-0 gap-3 p-5 text-sm wrap-anywhere">
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant={item.priority === "URGENT" ? "destructive" : "secondary"}>{item.priority}</Badge>
        <Badge variant="outline">{statuses[item.status]}</Badge>
        <span className="text-muted-foreground">{item.category}</span>
        <time className="text-muted-foreground sm:ml-auto">{new Date(item.created_at).toLocaleDateString()}</time>
      </div>
      <h3 className="text-lg font-semibold">{item.title}</h3>
      {!patient && <p className="text-muted-foreground flex items-center gap-2">
        <Stethoscope className="size-4 shrink-0" />{item.doctor_name} · {item.specialization}
      </p>}
      {item.reading_id && <p className="text-muted-foreground">Linked reading #{item.reading_id}</p>}
      {item.observation && <p className="bg-muted/60 rounded-md p-3 whitespace-pre-wrap"><strong>Observation: </strong>{item.observation}</p>}
      <p className="leading-relaxed whitespace-pre-wrap">{item.description}</p>
      {item.follow_up_date && <p className="text-primary flex items-center gap-2 font-medium">
        <CalendarDays className="size-4" />Follow-up: {formatDate(item.follow_up_date)}
      </p>}
      {!item.active && <p className="text-muted-foreground">Sharing is inactive. This conversation is read-only.</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" aria-expanded={open} onClick={() => setOpen(!open)}>
          <MessageCircle />{open ? "Hide conversation" : `Conversation (${item.replies})`}
        </Button>
        {!patient && !archived && Object.entries(progress).map(([status, label]) =>
          steps.indexOf(status) > steps.indexOf(item.status) && (
            <Button size="sm" variant={status === "ACKNOWLEDGED" ? "default" : "secondary"} key={status}
              disabled={action.pending} onClick={() => action.run(() => change(status), refresh)}>{label}</Button>
          ))}
        {patient && !archived && (
          <>
            <AdviceForm advice={item} patient={patient} categories={categories} refresh={refresh} />
            <Confirm title="Archive this advice?" description="Replies and edits will close. The patient will keep their history."
              trigger={<Button variant="ghost" size="sm">Archive</Button>}
              request={() => change("ARCHIVED")} onSuccess={refresh} confirm="Archive" />
          </>
        )}
      </div>
      <ActionError error={action.error} />
      {open && <Timeline id={item.id} refresh={refresh} />}
    </Card>
  );
}

function upcoming(items) {
  const today = todayISO();
  return items.filter(item => item.follow_up_date && item.follow_up_date >= today && !["ARCHIVED", "COMPLETED"].includes(item.status))
    .sort((a, b) => a.follow_up_date.localeCompare(b.follow_up_date));
}

export function CareSummary({ revision }) {
  const { data, error, retry } = useResource("/advice/summary", revision, 30000);
  if (!data) return <LoadState error={error} retry={retry} />;
  const links = [
    ["advice", "Unread advice", data.unread, "View doctor advice"],
    ["doctors", "Active doctors", data.doctors, "Manage sharing"],
    ["follow-ups", "Upcoming follow-ups", data.upcoming, data.next_date ? formatDate(data.next_date) : "None scheduled"],
  ];
  return (
    <div className="grid min-w-0 gap-3 sm:grid-cols-3">
      {links.map(([href, label, count, detail]) => (
        <a key={href} href={`#${href}`} className="bg-card hover:border-primary flex min-w-0 items-center justify-between gap-3 rounded-xl border p-4">
          <div className="min-w-0">
            <p className="text-sm font-medium">{label}</p>
            <p className="text-muted-foreground truncate text-xs">{detail}</p>
          </div>
          <span className="text-primary text-2xl font-semibold">{count}</span>
        </a>
      ))}
      {data.recent.length > 0 && (
        <details className="bg-card min-w-0 rounded-xl border px-4 py-3 text-sm sm:col-span-3">
          <summary className="cursor-pointer truncate font-medium">
            Recent doctor advice · <span className="text-muted-foreground">{data.recent[0].title}</span>
          </summary>
          <ul className="mt-2 divide-y">
            {data.recent.map(item => (
              <li key={item.id}>
                <a href="#advice" className="flex flex-wrap items-center justify-between gap-2 py-2 wrap-anywhere">
                  <span>{item.title} · {item.doctor_name}</span>
                  <Badge variant={item.priority === "URGENT" ? "destructive" : "outline"}>{item.priority}</Badge>
                </a>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

export function AdviceList({ patient, followUps = false, revision, refresh }) {
  const [category, setCategory] = useState("");
  const [status, setStatus] = useState("");
  const [date, setDate] = useState("");
  const path = patient ? `/advice?patientId=${patient.id}` : "/advice";
  const { data, error, retry } = useResource(path, revision, 30000);
  if (!data) return <LoadState error={error} retry={retry} />;
  const filtered = followUps ? upcoming(data.advice) : data.advice.filter(item =>
    (!category || item.category === category) && (!status || item.status === status) &&
    (!date || item.created_at.slice(0, 10) === date));
  return (
    <section className="grid min-w-0 gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-xl font-semibold">{followUps ? "Upcoming follow-ups" : "Doctor advice"}</h2>
        {patient && <AdviceForm patient={patient} categories={categories} refresh={refresh} />}
      </div>
      {!followUps && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Category" options={{ "": "All categories", ...categories }} value={category} onChange={e => setCategory(e.target.value)} />
          <Field label="Status" options={{ "": "All statuses", ...statuses }} value={status} onChange={e => setStatus(e.target.value)} />
          <Field label="Created on (UTC)" type="date" value={date} onChange={e => setDate(e.target.value)} />
        </div>
      )}
      {filtered.map(item => <AdviceCard key={item.id} item={item} patient={patient} refresh={refresh} />)}
      {!filtered.length && <Card className="text-muted-foreground p-8 text-center text-sm">
        {followUps ? "No follow-ups scheduled." : "No advice to show for this selection."}
      </Card>}
    </section>
  );
}

export function ReadingAdvice(props) {
  return <AdviceForm categories={categories} {...props} />;
}
