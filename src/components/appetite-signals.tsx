import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button, ErrorNote, Field, Modal, Panel, TableWrap, Td, TextArea, Th } from "@/components/ui";
import { useResilienceEditor } from "@/components/resilience-form";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { appetiteAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { closeSignal, getAppetiteSignals } from "@/lib/registry/appetite/api";
import { METRICS, type AppetiteSignal } from "@/lib/registry/appetite/model";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

function SignalLink({ row }: { row: AppetiteSignal }) {
  const className = "underline underline-offset-2";
  if (row.scope === "kri") return <Link data-card-navigation="related" to="/kri" search={{ card: row.subjectId }} className={className}>{row.subjectName}</Link>;
  if (row.scope === "tech_process") return <Link to="/on/metrics" className={className}>{row.targetId} · {row.subjectName}</Link>;
  return <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.subjectId }} className={className}>{row.subjectName}</Link>;
}

export function AppetiteSignals({ onAppetite = false }: { onAppetite?: boolean }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = appetiteAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const [history, setHistory] = useState(false);
  const [closing, setClosing] = useState<AppetiteSignal | null>(null);
  const query = useAuthedQuery(["appetite-signals", userId, history], () => getAppetiteSignals({ data: history }), rights.view);
  if (!rights.view) return null;
  return <Panel className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl">Сигналы риск-аппетита</h2>
      {onAppetite ? <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={history} onChange={e => setHistory(e.target.checked)} />Показать историю</label>
        : <Link to="/appetite" className="text-sm underline underline-offset-2">Версии и история</Link>}
    </div>
    {query.isPending ? <p role="status" className="text-sm text-muted">Проверяем лимиты</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data?.length === 0 ? <p className="text-sm text-muted">{history ? "Записей в журнале пока нет." : "Открытых сигналов нет."}</p> : null}
    {query.data?.length ? <TableWrap><thead><tr><Th>Объект</Th><Th>Уровень</Th><Th>Факт</Th><Th>Сигнальный / контрольный</Th><Th>Состояние</Th></tr></thead>
      <tbody>{query.data.map(row => <tr key={row.id}>
        <Td><SignalLink row={row} /><span className="block text-xs text-muted">{METRICS[row.metric]} · {row.observedOn}</span></Td>
        <Td className={row.kind === "appetite_breach" ? "font-medium text-danger" : "font-medium"}>{row.kind === "appetite_breach" ? "Контрольный" : "Сигнальный"}</Td>
        <Td>{row.actual} {row.unit}</Td><Td>{row.signal} / {row.control} {row.unit}</Td>
        <Td>{row.closedAt ? <span>Закрыт · {row.closeNote}</span> : !row.current ? "Больше не действует"
          : rights.close ? <Button variant="secondary" onClick={() => setClosing(row)}>Закрыть</Button> : "Открыт"}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    {closing ? <CloseDialog row={closing} close={() => setClosing(null)} /> : null}
  </Panel>;
}

function CloseDialog({ row, close }: { row: AppetiteSignal; close: () => void }) {
  const [note, setNote] = useState("");
  const { busy, error, run } = useResilienceEditor(close);
  return <Modal open onClose={() => { if (!busy) close(); }} title="Закрытие сигнала">
    <form className="grid gap-3" onSubmit={e => { e.preventDefault(); if (!busy) void run(() => closeSignal({ data: { id: row.id, note } })); }}>
      <p className="text-sm">{row.subjectName} · {METRICS[row.metric]}</p>
      <Field label="Комментарий к закрытию"><TextArea required maxLength={2000} value={note} disabled={busy} onChange={e => setNote(e.target.value)} /></Field>
      {error ? <ErrorNote message={error} /> : null}
      <Button type="submit" className="justify-self-start" disabled={busy || !note.trim()}>{busy ? "Закрываем…" : "Закрыть сигнал"}</Button>
    </form>
  </Modal>;
}
