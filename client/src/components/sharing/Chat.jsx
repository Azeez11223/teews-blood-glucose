import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { ArrowLeft, ChevronRight, LockKeyhole, MessagesSquare, Send } from "lucide-react";
import LoadState from "@/components/LoadState";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import useResource from "@/hooks/useResource";
import api, { errorMessage } from "@/services/api";

function Badge({ count }) {
  return count > 0 && (
    <span className="bg-primary text-primary-foreground rounded-full px-1.5 text-xs font-semibold">
      {count > 99 ? "99+" : count}<span className="sr-only"> unread</span>
    </span>
  );
}

function ChatList({ role, select }) {
  const { data, error, retry } = useResource("/chats", 0, 5000);
  if (!data) return <LoadState error={error} retry={retry} />;
  if (!data.chats.length) return (
    <div className="text-muted-foreground m-auto max-w-xs p-4 text-center text-sm">
      <MessagesSquare className="text-primary mx-auto mb-3 size-8" />
      <p className="text-foreground mb-1 font-semibold">No chats yet</p>
      {role === "patient" ? "Share reports with an approved doctor to start chatting."
        : "Patients will appear here when they share their reports with you."}
    </div>
  );
  return (
    <ul className="divide-y overflow-y-auto p-2">
      {data.chats.map(chat => (
        <li key={chat.access_id}>
          <button className="hover:bg-muted flex w-full items-center gap-3 rounded-lg p-3 text-left"
            onClick={() => select(chat.access_id)}>
            <span className="bg-accent text-primary grid size-10 shrink-0 place-items-center rounded-full font-semibold">
              {chat.name.slice(0, 1).toUpperCase()}
            </span>
            <span className="min-w-0 flex-1 text-sm">
              <span className="block truncate font-semibold">{chat.name}</span>
              <span className="text-muted-foreground block truncate">{chat.email}</span>
              <span className="text-muted-foreground text-xs">
                {chat.revoked_at ? `Closed · ${new Date(chat.revoked_at).toLocaleString()}`
                  : !chat.active ? "Paused" : chat.last_at ? new Date(chat.last_at).toLocaleString() : "Start a chat"}
              </span>
            </span>
            <Badge count={chat.unread} />
            <ChevronRight className="text-muted-foreground size-4" />
          </button>
        </li>
      ))}
    </ul>
  );
}

function MessageLog({ messages, role, url, hasMore, older }) {
  const log = useRef(null);
  const follow = useRef(true);
  const last = messages.at(-1);
  const unread = messages.findLast(item => item.sender_role !== role && !item.is_read);

  useLayoutEffect(() => {
    if (follow.current || last?.sender_role === role) log.current.scrollTop = log.current.scrollHeight;
  }, [last?.id, last?.sender_role, role]);

  useEffect(() => {
    if (!unread || document.hidden) return;
    // The next poll retries failed acknowledgments. Never mark a later arrival read.
    api.patch(`${url}/read`, { through: unread.id }).catch(() => {});
  }, [url, unread]);

  return (
    <div className="bg-background min-h-0 flex-1 overflow-y-auto p-4" ref={log}
      onScroll={({ currentTarget: el }) => { follow.current = el.scrollHeight - el.clientHeight - el.scrollTop < 60; }}>
      {hasMore && <Button variant="outline" size="sm" className="mx-auto mb-4 flex" onClick={older}>Older messages</Button>}
      {!messages.length && <p className="text-muted-foreground py-8 text-center text-sm">No messages yet.</p>}
      <ol role="log" aria-label="Chat messages" className="space-y-3">
        {messages.map(item => {
          const mine = item.sender_role === role;
          return (
            <li key={item.id} className={`w-fit max-w-[85%] rounded-2xl px-3.5 py-2.5 text-sm shadow-xs ${
              mine ? "bg-primary text-primary-foreground ml-auto rounded-br-sm" : "bg-card rounded-bl-sm border"}`}>
              <span className="sr-only">{mine ? "You" : item.sender_role}: </span>
              <p className="wrap-anywhere whitespace-pre-wrap">{item.message}</p>
              <div className={`mt-1 text-right text-xs ${mine ? "opacity-90" : "text-muted-foreground"}`}>
                <time dateTime={item.created_at}>{new Date(item.created_at).toLocaleString(undefined,
                  { dateStyle: "short", timeStyle: "short" })}</time>
                {mine && (item.is_read ? " · Read" : " · Sent")}
              </div>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

function Thread({ accessId, role }) {
  const [pages, setPages] = useState([]);
  const [draft, setDraft] = useState("");
  const [sending, setSending] = useState(false);
  const [failure, setFailure] = useState("");
  const url = `/chats/${accessId}`;
  const before = pages.at(-1);
  const { data, error, retry, reload } = useResource(before ? `${url}?before=${before}` : url, 0, 3000);

  async function send(event) {
    event.preventDefault();
    if (sending || !draft.trim() || !data?.chat.active) return;
    setFailure("");
    setSending(true);
    try {
      await api.post(url, { message: draft.trim() });
      setDraft("");
      reload();
    } catch (err) {
      if (err.response?.status === 403) {
        // Discard any stale poll and hide the conversation until access is rechecked.
        setDraft("");
        retry();
      }
      setFailure(`Message not sent. ${errorMessage(err)}`);
    } finally {
      setSending(false);
    }
  }

  if (!data) return <LoadState error={error} retry={retry} />;
  const { chat, messages, hasMore } = data;
  return (
    <>
      <div className="border-b px-5 py-3 text-sm wrap-anywhere">
        <h3 className="font-semibold">{chat.name}</h3>
        <p className="text-muted-foreground">{chat.email}</p>
      </div>
      <MessageLog messages={messages} role={role} url={url} hasMore={hasMore}
        older={() => setPages([...pages, messages[0].id])} />
      <div className="space-y-3 border-t p-4">
        {failure && <p role="alert" className="text-destructive text-sm">{failure}</p>}
        {before && (
          <div className="flex justify-between gap-2">
            <Button variant="outline" size="sm" onClick={() => setPages(pages.slice(0, -1))}>Newer messages</Button>
            <Button variant="ghost" size="sm" onClick={() => setPages([])}>Jump to latest</Button>
          </div>
        )}
        {!chat.active ? (
          <p role="status" className="text-muted-foreground flex items-center gap-2 text-sm">
            <LockKeyhole className="size-4 shrink-0" />
            {chat.revoked_at ? "Access revoked." : "Sharing paused."} This chat is read-only.
          </p>
        ) : !before && (
          <form onSubmit={send} className="flex items-end gap-2">
            <textarea aria-label="Message" placeholder="Write a message…" maxLength={3000} rows={2}
              className="border-input focus-visible:ring-ring/50 min-w-0 flex-1 resize-none rounded-xl border p-3 text-sm focus-visible:ring-2"
              value={draft} readOnly={sending} onChange={event => setDraft(event.target.value)}
              onKeyDown={event => {
                if (event.key === "Enter" && !event.shiftKey && !event.nativeEvent.isComposing) {
                  event.preventDefault();
                  event.currentTarget.form.requestSubmit();
                }
              }} />
            <Button type="submit" size="icon" className="size-11 rounded-full" aria-label="Send message"
              disabled={sending || !draft.trim()}><Send /></Button>
          </form>
        )}
      </div>
    </>
  );
}

export default function Chat({ role, accessId }) {
  const [open, setOpen] = useState(false);
  const [selected, setSelected] = useState(accessId);
  const header = !accessId;
  const { data } = useResource(header && !open ? "/chats/unread" : null, 0, 15000);
  const unread = data?.unread ?? 0;
  return (
    <Dialog open={open} onOpenChange={value => { setOpen(value); setSelected(accessId); }}>
      <DialogTrigger asChild>
        <Button variant={header ? "ghost" : "outline"} size="sm" aria-label={unread ? `Chat: ${unread} unread` : "Chat"}
          className={header ? "relative max-sm:size-9 max-sm:p-0" : ""}>
          <MessagesSquare />
          <span className={header ? "hidden sm:inline" : ""}>Chat</span>
          {unread > 0 && <span className="absolute -top-2 -right-1"><Badge count={unread} /></span>}
        </Button>
      </DialogTrigger>
      <DialogContent side="right">
        <div className="flex items-center gap-2 border-b p-4">
          {selected ? (
            <Button variant="ghost" size="icon" aria-label="All chats" onClick={() => setSelected(null)}><ArrowLeft /></Button>
          ) : <MessagesSquare className="text-primary size-5" />}
          <DialogTitle>Chat</DialogTitle>
          <DialogDescription className="sr-only">Private messages between a patient and their doctor.</DialogDescription>
        </div>
        {selected ? <Thread key={selected} accessId={selected} role={role} />
          : <ChatList role={role} select={setSelected} />}
      </DialogContent>
    </Dialog>
  );
}
