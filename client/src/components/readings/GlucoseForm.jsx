import { useId, useState } from "react";
import { LoaderCircle, Plus, Save } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { todayISO } from "@/lib/date";
import { slots } from "@/lib/slots";
import api, { errorMessage } from "@/services/api";

function validate(date, value) {
  if (!date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return "Please enter a valid date.";
  if (date > todayISO()) return "Date cannot be in the future.";
  if (!value.trim()) return "Please enter a glucose value.";
  if (!/^\d+$/.test(value) || Number(value) < 40 || Number(value) > 600) {
    return "Value must be a whole number between 40 and 600 mg/dL.";
  }
}

export default function GlucoseForm({ reading, onSaved, onCancel }) {
  const id = useId();
  const [date, setDate] = useState(reading?.reading_date ?? todayISO());
  const [slot, setSlot] = useState(reading?.slot ?? "Morning fasting");
  const [value, setValue] = useState(String(reading?.glucose_value ?? ""));
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const invalid = validate(date, value);
    if (invalid) {
      setError(invalid);
      return;
    }
    setSaving(true);
    setError("");
    try {
      const body = { reading_date: date, slot, glucose_value: Number(value) };
      const response = reading
        ? await api.put(`/readings/${reading.id}`, body)
        : await api.post("/readings", body);
      setValue("");
      onSaved(response.data);
    } catch (error) {
      setError(errorMessage(error));
    } finally {
      setSaving(false);
    }
  }

  return (
    <form noValidate onSubmit={submit} onChange={() => setError("")} aria-describedby={error ? `${id}-error` : undefined}>
      <fieldset className="grid min-w-0 gap-4" disabled={saving}>
        <div className="grid min-w-0 gap-2">
          <Label htmlFor={`${id}-date`}>Date</Label>
          <Input type="date" id={`${id}-date`} className="h-11" value={date}
            max={todayISO()} required onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-slot`}>Time slot</Label>
          <Select value={slot} onValueChange={setSlot} disabled={saving}>
            <SelectTrigger id={`${id}-slot`} className="h-11 [&>span]:flex [&>span]:items-center [&>span]:gap-2">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {Object.entries(slots).map(([key, { label, icon: Icon, color }]) => (
                <SelectItem key={key} value={key}>
                  <Icon className={`size-4 ${color}`} />{label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor={`${id}-value`}>Glucose value</Label>
          <div className="relative">
            <Input id={`${id}-value`} inputMode="numeric" placeholder="e.g. 95" required
              className="h-11 pr-20" value={value} onChange={(e) => setValue(e.target.value)} />
            <span className="text-muted-foreground absolute top-3 right-3 text-sm">mg/dL</span>
          </div>
          <p className="text-muted-foreground text-xs">Whole numbers from 40 to 600</p>
        </div>
        {error && <p role="alert" id={`${id}-error`} className="text-destructive text-sm">{error}</p>}
        <div className="mt-1 flex gap-3">
          {onCancel && <Button type="button" className="h-11" variant="outline" onClick={onCancel}>Cancel</Button>}
          <Button className="h-11 flex-1" type="submit" disabled={saving}>
            {saving ? <LoaderCircle className="animate-spin" /> : reading ? <Save /> : <Plus />}
            {reading ? "Save changes" : "Add reading"}
          </Button>
        </div>
      </fieldset>
    </form>
  );
}
