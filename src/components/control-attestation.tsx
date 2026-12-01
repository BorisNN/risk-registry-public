import { useRef, useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button, ErrorNote, Field, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { controlAttestationScope } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { getControlAttestation, listControlAttestationSignals, submitControlAttestation } from "@/lib/registry/attestation/api";
import { ATTESTATION_RESULT, type AttestationCard, type AttestationResult } from "@/lib/registry/attestation/model";
import { measureReference } from "@/lib/registry/framework/catalog";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

function displayDate(day: string) {
  return day.split("-").reverse().join(".");
}

export function ControlAttestation({ controlId }: { controlId: string }) {
  const access = useAuthedQuery(["access"], () => getAccess()).data;
  const userId = useCurrentUserState().user?.id;
  if (!userId || !controlAttestationScope(access)) return null;
  return <AttestationDetails key={`${userId}:${controlId}`} userId={userId} controlId={controlId} />;
}

function AttestationDetails({ userId, controlId }: { userId: string; controlId: string }) {
  const query = useAuthedQuery(["control-attestation", userId, controlId], () => getControlAttestation({ data: controlId }));
  const [editing, setEditing] = useState(false);
  const card = query.data;
  if (card === null) return null;
  return <Panel>
    <details>
      <summary className="cursor-pointer font-medium">Аттестация владельца</summary>
      <div className="mt-3 grid gap-3">
        <p className="text-sm text-muted">Владелец подтверждает работу контроля по конкретному процессу. Оценки СУРиВК и аудита ведутся отдельно.</p>
        {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем аттестации</p> : null}
        {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
        {card && !card.rows.length ? <p className="text-sm text-muted">Аттестаций пока нет.</p> : null}
        {card?.rows.length ? <TableWrap>
          <thead><tr><Th>Процесс</Th><Th>Результат</Th><Th>Аттестация</Th><Th>Следующий срок</Th></tr></thead>
          <tbody>{card.rows.map(row => <tr key={row.id}>
            <Td>{row.processName}</Td>
            <Td><span className={row.result === "not_works" ? "font-medium text-danger" : undefined}>{ATTESTATION_RESULT[row.result]}</span>
              {row.comment ? <p className="whitespace-pre-wrap break-words text-xs text-muted">{row.comment}</p> : null}</Td>
            <Td>{displayDate(row.attestedOn)}<span className="block text-xs text-muted">{row.attestedLabel}</span></Td>
            <Td>{displayDate(row.nextDueOn)}</Td>
          </tr>)}</tbody>
        </TableWrap> : null}
        {card?.editable && !card.processes.length ? <p className="text-sm text-muted">Для аттестации привяжите контроль к риску процесса.</p> : null}
        {card?.editable && card.processes.length > 0 && !editing ?
          <Button type="button" variant="secondary" onClick={() => setEditing(true)}>Записать аттестацию</Button> : null}
        {card?.editable && editing ? <AttestationForm controlId={controlId} card={card} close={() => setEditing(false)} /> : null}
      </div>
    </details>
  </Panel>;
}

function AttestationForm({ controlId, card, close }: { controlId: string; card: AttestationCard; close: () => void }) {
  const [processId, setProcessId] = useState(card.processes.length === 1 ? card.processes[0].id : "");
  const [result, setResult] = useState<AttestationResult | "">("");
  const [comment, setComment] = useState("");
  const [attestedOn, setAttestedOn] = useState(card.today);
  const [period, setPeriod] = useState("12");
  const [busy, setBusy] = useState(false);
  const request = useRef<{ payload: string; key: string } | null>(null);
  const refresh = useRefresh();

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !result) return;
    setBusy(true);
    try {
      const input = { controlId, processId, result, comment, attestedOn, periodMonths: Number(period) };
      const payload = JSON.stringify(input);
      if (request.current?.payload !== payload) request.current = { payload, key: crypto.randomUUID() };
      const saved = await submitControlAttestation({ data: { ...input, requestKey: request.current.key } });
      await refresh();
      toast.success(`Аттестация записана. Следующий срок — ${displayDate(saved.nextDueOn)}.`);
      close();
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="grid gap-3 rounded-lg border border-line p-3">
    <Field label="Процесс">
      <SelectInput value={processId} required onChange={event => setProcessId(event.target.value)}>
        <option value="">Выберите процесс</option>
        {card.processes.map(process => <option key={process.id} value={process.id}>{process.name}</option>)}
      </SelectInput>
    </Field>
    <Field label="Результат">
      <SelectInput value={result} required onChange={event => setResult(event.target.value as AttestationResult | "")}>
        <option value="">Выберите результат</option>
        {Object.entries(ATTESTATION_RESULT).map(([value, title]) => <option key={value} value={value}>{title}</option>)}
      </SelectInput>
    </Field>
    <Field label={result === "not_works" ? "Комментарий · обязательно" : "Комментарий"}>
      <TextArea value={comment} maxLength={2000} required={result === "not_works"} onChange={event => setComment(event.target.value)} />
    </Field>
    <div className="grid gap-3 sm:grid-cols-2">
      <Field label="Дата аттестации">
        <TextInput type="date" value={attestedOn} min="1900-01-01" max={card.today} required onChange={event => setAttestedOn(event.target.value)} />
      </Field>
      <Field label="Период, месяцев" hint="Следующий срок рассчитывается от даты аттестации.">
        <TextInput type="number" min={1} max={36} required value={period} onChange={event => setPeriod(event.target.value)} />
      </Field>
    </div>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить аттестацию"}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={close}>Отмена</Button>
    </div>
  </form>;
}

export function ControlAttestationQueue({ scope }: { scope: "owner" | "oversight" }) {
  const access = useAuthedQuery(["access"], () => getAccess()).data;
  const userId = useCurrentUserState().user?.id;
  if (!userId || controlAttestationScope(access) !== scope) return null;
  return <AttestationSignals userId={userId} showSummary={scope === "oversight"} showMeasure={scope === "oversight" && Boolean(access?.isAdmin || access?.allows["view.framework"])} />;
}

function AttestationSignals({ userId, showSummary, showMeasure }: { userId: string; showSummary: boolean; showMeasure: boolean }) {
  const query = useAuthedQuery(["control-attestation-signals", userId], () => listControlAttestationSignals());
  const rows = query.data?.rows ?? [];
  return <Panel className="grid gap-3">
    <h2 className="text-xl">Сигналы по аттестации контролей</h2>
    <p className="text-sm text-muted">Здесь видны просроченные аттестации и контроли, которые владельцы отметили как неработающие.</p>
    {showMeasure ? <p className="text-sm text-muted">
      Наблюдение за работой контролей · <Link to="/frameworks" search={{ document: "COSO_IC", clause: "16" }}
        className="underline underline-offset-2">{measureReference("COSO_IC", "16")}</Link>
    </p> : null}
    {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем сигналы</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data && showSummary ? <p className="text-sm">Аттестованных пар «контроль и процесс» — {query.data.total}. Просрочено — {query.data.overdue}. Неработающих — {query.data.notWorks}.</p> : null}
    {query.data?.signalCount === 0 ? <p className="text-sm text-muted">Сигналов пока нет.</p> : null}
    {rows.length ? <TableWrap>
      <thead><tr><Th>Контроль</Th><Th>Процесс</Th><Th>Последний результат</Th><Th>Срок</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}>
        <Td><Link data-card-navigation="related" to="/controls" search={{ card: row.controlId }} className="underline underline-offset-2">{row.controlName}</Link></Td>
        <Td>{row.processName}</Td><Td>{ATTESTATION_RESULT[row.result]}</Td>
        <Td className={row.overdue ? "text-danger" : undefined}>{displayDate(row.nextDueOn)}{row.overdue ? " · Просрочено" : ""}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    {query.data && query.data.signalCount > rows.length ? <p className="text-sm text-muted">Показано {rows.length} из {query.data.signalCount} сигналов.</p> : null}
  </Panel>;
}
