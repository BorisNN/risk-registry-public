import { useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, TextArea, TextInput } from "@/components/ui";
import { messageOf } from "@/lib/registry/format";
import type { Transition } from "@/lib/registry/on/resilience";
import { useRefresh } from "@/lib/registry/use-data";

export function useResilienceEditor(close: () => void) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useRefresh();
  async function run(action: () => Promise<unknown>) {
    setBusy(true);
    setError("");
    try {
      await action();
      await refresh();
      toast.success("Изменения сохранены");
      close();
    } catch (failure) { setError(messageOf(failure)); }
    finally { setBusy(false); }
  }
  return { busy, error, run };
}

export function NumberField({ label, value, change, min = 0, max = 527040, step = 1 }: {
  label: string; value: number; change: (next: number) => void; min?: number; max?: number; step?: number;
}) {
  return <Field label={label}><TextInput type="number" min={min} max={max} step={step} required
    value={Number.isFinite(value) ? value : ""} onChange={e => change(e.target.valueAsNumber)} /></Field>;
}

export function RecordForm({ busy, error, editable, save, children, saveLabel = "Сохранить черновик" }: {
  busy: boolean; error: string; editable: boolean; save: () => void; children: ReactNode; saveLabel?: string;
}) {
  return <form className="grid gap-3" onSubmit={event => { event.preventDefault(); if (editable && !busy) save(); }}>
    <fieldset className="grid gap-3" disabled={busy || !editable}>{children}</fieldset>
    {error ? <ErrorNote message={error} /> : null}
    {editable ? <Button type="submit" className="justify-self-start" disabled={busy}>{busy ? "Сохраняем…" : saveLabel}</Button> : null}
  </form>;
}

export type Action = { key: string; label: string; confirm?: string };
export function WorkflowActions({ id, busy, actions, change }: {
  id: number; busy: boolean; actions: Action[]; change: (input: Transition) => void;
}) {
  const [comment, setComment] = useState("");
  const [confirming, setConfirming] = useState<Action | null>(null);
  if (!actions.length) return null;
  return <div className="mt-4 grid gap-3 border-t border-line pt-4">
    {actions.some(action => action.key !== "delete") ? <Field label="Комментарий к согласованию">
      <TextArea value={comment} disabled={busy} maxLength={4000} onChange={event => setComment(event.target.value)} />
    </Field> : null}
    {confirming ? <div className="grid gap-2" role="group" aria-label="Подтверждение">
      <p className="text-sm">{confirming.confirm}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" disabled={busy} onClick={() => change({ id, action: confirming.key, comment })}>Подтвердить</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirming(null)}>Отмена</Button>
      </div>
    </div> : <div className="flex flex-wrap gap-2">
      {actions.map(action => <Button key={action.key} variant="secondary" disabled={busy} onClick={() => {
        if (action.confirm) setConfirming(action);
        else change({ id, action: action.key, comment });
      }}>{action.label}</Button>)}
    </div>}
  </div>;
}
