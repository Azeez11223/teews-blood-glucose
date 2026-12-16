import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import useAction from "@/hooks/useAction";

export function Field({ label, options, multiline, ...props }) {
  const id = useId();
  const style = "border-input bg-card focus-visible:ring-ring/50 min-w-0 w-full rounded-md border p-2 text-sm focus-visible:ring-2";
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{label}</Label>
      {options ? (
        <select className={style} id={id} {...props}>
          {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
        </select>
      ) : multiline ? (
        <textarea id={id} rows={3} className={style} {...props} />
      ) : <Input id={id} {...props} />}
    </div>
  );
}

export function ActionError({ error }) {
  return error ? <p role="alert" className="text-destructive text-sm">{error}</p> : null;
}

export function Confirm({ trigger, title, description, request, onSuccess, confirm = "Confirm", destructive = false }) {
  const [open, setOpen] = useState(false);
  const action = useAction();
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription>{description}</DialogDescription>
        <ActionError error={action.error} />
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild><Button variant="outline">Cancel</Button></DialogClose>
          <Button variant={destructive ? "destructive" : "default"} disabled={action.pending}
            onClick={() => action.run(request, () => { setOpen(false); onSuccess(); })}>
            {confirm}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

export function Pager({ data, setPage }) {
  const pages = Math.ceil(data.total / data.limit);
  if (pages <= 1 && data.page === 1) return null;
  return (
    <nav aria-label="Pages" className="flex flex-wrap items-center justify-between gap-3 border-t pt-4 text-sm">
      <span>{data.total ? `Page ${data.page} of ${pages}` : "No more results"}</span>
      <div className="flex gap-2">
        <Button size="sm" variant="outline" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</Button>
        <Button size="sm" variant="outline" disabled={data.page >= pages} onClick={() => setPage(data.page + 1)}>Next</Button>
      </div>
    </nav>
  );
}
