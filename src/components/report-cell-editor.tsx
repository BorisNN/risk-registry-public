import { useState } from "react";
import { Button, ErrorNote, Field, Modal, SelectInput, TextArea } from "@/components/ui";
import { useResilienceEditor } from "@/components/resilience-form";
import { putReportCell } from "@/lib/registry/reporting/api";
import { COLUMNS, type OverrideInput, type ReportCell, type ReportOverride, type SectionId } from "@/lib/registry/reporting/report-model";

export type CellTarget = { section: SectionId; rowKey?: string; column: string; value: ReportCell; override?: ReportOverride };
const CONTACTS = ["domain", "uri", "ipv4", "ipv6", "phone"];

export function ReportCellEditor({ packId, target, close }: { packId: number; target: CellTarget; close: () => void }) {
  const [column, setColumn] = useState(target.column);
  const [value, setValue] = useState(target.value == null ? "" : String(target.value));
  const [reason, setReason] = useState("");
  const { busy, error, run } = useResilienceEditor(close);
  const add = target.rowKey === undefined;
  const label = COLUMNS[target.section].find(item => item.key === column)?.label ?? "Значение";
  function send(action: OverrideInput["action"]) {
    if (!reason.trim() || busy) return;
    void run(() => putReportCell({ data: { id: packId, section: target.section, rowKey: target.rowKey, column, value, reason, action } }));
  }
  return <Modal open onClose={() => { if (!busy) close(); }} title={add ? "Добавить контакт в сборник" : "Ручное значение"}>
    <form className="grid gap-3" onSubmit={event => { event.preventDefault(); send(add ? "add" : "save"); }}>
      {target.override ? <p className="text-sm text-muted">Последняя правка · {target.override.author} · {target.override.updatedAt.slice(0, 10)}<br />
        {target.override.reason}</p> : null}
      {add ? <Field label="Тип контакта"><SelectInput disabled={busy} value={column} onChange={event => setColumn(event.target.value)}>
        {COLUMNS["4"].filter(item => CONTACTS.includes(item.key)).map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
      </SelectInput></Field> : null}
      <Field label={label}><TextArea required={add} disabled={busy} maxLength={8000} value={value} onChange={event => setValue(event.target.value)} /></Field>
      <Field label="Обоснование"><TextArea required disabled={busy} maxLength={2000} value={reason} onChange={event => setReason(event.target.value)} /></Field>
      {error ? <ErrorNote message={error} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy || !reason.trim()}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
        {target.override ? <Button variant="secondary" disabled={busy || !reason.trim()} onClick={() => send("reset")}>Вернуть расчётное значение</Button> : null}
      </div>
    </form>
  </Modal>;
}
