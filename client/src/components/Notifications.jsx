import { useEffect, useRef, useState } from "react";
import { Bell, CheckCheck } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { ActionError, Pager } from "@/components/Controls";
import LoadState from "@/components/LoadState";
import useAction from "@/hooks/useAction";
import useResource from "@/hooks/useResource";
import api from "@/services/api";

function Inbox({ resource, refresh, setPage }) {
  const { data, error, retry } = resource;
  const action = useAction();
  if (!data) return <LoadState error={error} retry={retry} />;
  const mark = path => action.run(() => api.patch(`/notifications/${path}`), refresh);
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold">Notifications ({data.unread})</h2>
        <Button variant="ghost" size="sm" disabled={action.pending || !data.unread} onClick={() => mark("read-all")}>
          <CheckCheck />Mark all as read
        </Button>
      </div>
      <ActionError error={action.error} />
      {!data.notifications.length && <p className="text-muted-foreground text-sm">No notifications yet.</p>}
      <ul className="divide-y">
        {data.notifications.map(item => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 py-3 text-sm">
            <div className="min-w-44 flex-1">
              <p className={item.is_read ? "font-medium" : "text-primary font-semibold"}>{item.title}</p>
              <p className="text-muted-foreground">{item.message}</p>
              <time className="text-muted-foreground text-xs">{new Date(item.created_at).toLocaleString()}</time>
            </div>
            {!item.is_read && (
              <Button variant="outline" size="sm" disabled={action.pending} onClick={() => mark(`${item.id}/read`)}>Mark read</Button>
            )}
          </li>
        ))}
      </ul>
      {setPage && <Pager data={data} setPage={setPage} />}
    </div>
  );
}

export function NotificationBell({ revision, refresh }) {
  const [open, setOpen] = useState(false);
  const ref = useRef(null);
  const inbox = useResource("/notifications?limit=5", revision, 30000);
  const unread = inbox.data?.unread || 0;
  useEffect(() => {
    const close = e => {
      if (e.key === "Escape" || !ref.current?.contains(e.target)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, []);
  return (
    <div ref={ref}>
      <Button size="icon" variant="ghost" className="relative" aria-expanded={open}
        aria-label={`Notifications: ${unread} unread`} onClick={() => { if (!open) inbox.retry(); setOpen(!open); }}>
        <Bell />
        {unread > 0 && <span className="bg-primary text-primary-foreground absolute -top-1 -right-1 rounded-full px-1.5 text-xs">{unread}</span>}
      </Button>
      {open && (
        <Card className="absolute top-full right-2 z-40 max-h-[78dvh] w-[min(25rem,95vw)] gap-2 overflow-auto p-4 shadow-lg">
          <Inbox resource={inbox} refresh={refresh} />
          <a className="text-primary text-center text-sm font-semibold" href="#notifications" onClick={() => setOpen(false)}>
            View notification history
          </a>
        </Card>
      )}
    </div>
  );
}

export function NotificationHistory({ revision, refresh }) {
  const [page, setPage] = useState(1);
  const inbox = useResource(`/notifications?page=${page}&limit=12`, revision, 30000);
  return <Card className="p-5"><Inbox resource={inbox} refresh={refresh} setPage={setPage} /></Card>;
}
