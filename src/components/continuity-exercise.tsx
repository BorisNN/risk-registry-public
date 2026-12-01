import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { useResilienceEditor } from "@/components/resilience-form";
import { Button, ErrorNote, Field, Modal, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { continuityAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { monthRange } from "@/lib/registry/audit/progress";
import { getExercises, putExercise } from "@/lib/registry/continuity/api";
import { CONTINUITY_KINDS, EXERCISE_OUTCOMES, type ExerciseInput, type ExerciseResult } from "@/lib/registry/continuity/model";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

function statusOf(outcome: string | null) {
  return outcome && Object.hasOwn(EXERCISE_OUTCOMES, outcome) ? EXERCISE_OUTCOMES[outcome as keyof typeof EXERCISE_OUTCOMES] : null;
}

export function ExerciseCalendar() {
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = continuityAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const query = useAuthedQuery(["continuity-exercises", userId], () => getExercises({ data: undefined }), rights.calendar);
  const [kind, setKind] = useState("");
  if (!rights.calendar) return null;
  const rows = query.data?.rows.filter(row => !kind || row.kind === kind) ?? [];
  const today = query.data?.today.slice(0, 7) ?? "";
  return <Panel className="grid gap-3">
    <h2 className="text-xl">Испытания непрерывности</h2>
    <div className="max-w-sm"><Field label="Тип плана"><SelectInput value={kind} onChange={e => setKind(e.target.value)}>
      <option value="">Все виды</option>
      {Object.entries(CONTINUITY_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </SelectInput></Field></div>
    {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем календарь</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data && !rows.length ? <p className="text-sm text-muted">Испытаний по выбранному фильтру нет.</p> : null}
    {rows.length ? <TableWrap><thead><tr><Th>Испытание</Th><Th>План непрерывности</Th><Th>Период</Th><Th>Исполнение</Th></tr></thead>
      <tbody>{rows.map(row => {
        const end = `${row.year}-${String(row.endMonth).padStart(2, "0")}`;
        const start = `${row.year}-${String(row.startMonth).padStart(2, "0")}`;
        return <tr key={row.lineId}><Td><Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(row.lineId) }} className="underline underline-offset-2">{row.code} · {row.name}</Link></Td>
          <Td><Link data-card-navigation="related" to="/bcp" search={{ id: row.planId }} className="underline underline-offset-2">{row.planTitle}</Link></Td>
          <Td>{monthRange(row.startMonth, row.endMonth)} {row.year}</Td>
          <Td>{statusOf(row.outcome) ?? (row.planArchived ? "План в архиве" : row.startedOn ? "Идёт" : row.approved ? "Запланировано" : "На согласовании")}
            {!row.planArchived && row.approved && !row.startedOn && start < today ? <span className="block text-xs text-danger">Просрочено начало</span> : null}
            {!row.planArchived && row.approved && !row.completedOn && end < today ? <span className="block text-xs text-danger">Просрочено завершение</span> : null}</Td></tr>;
      })}</tbody>
    </TableWrap> : null}
  </Panel>;
}

export function PlanExerciseLinks({ planId }: { planId: number }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["continuity-exercises", userId], () => getExercises({ data: undefined }));
  const rows = query.data?.rows.filter(row => row.planId === planId) ?? [];
  if (!rows.length) return null;
  return <div className="grid gap-1">
    <h3 className="font-medium">Испытания этой версии</h3>
    {rows.map(row => <Link data-card-navigation="related" key={row.lineId} to="/plan/lines/$id" params={{ id: String(row.lineId) }} className="justify-self-start underline underline-offset-2">
      {row.code} · {row.name}
    </Link>)}
  </div>;
}

export function ExerciseCard({ lineId, planId, editable, processIds }: { lineId: number; planId: number; editable: boolean; processIds: string[] }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = continuityAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const query = useAuthedQuery(["continuity-exercise", userId, lineId], () => getExercises({ data: lineId }), rights.calendar);
  const [open, setOpen] = useState(false);
  const result = query.data?.result;
  const today = query.data?.today ?? "";
  if (!rights.calendar) return null;
  const canEdit = editable && rights.exercise && Boolean(query.data?.canEdit);
  return <Panel className="grid gap-3">
    <h2 className="text-xl">Испытание непрерывности</h2>
    <Link data-card-navigation="related" to="/bcp" search={{ id: planId }} className="justify-self-start text-sm underline underline-offset-2">Версия плана непрерывности</Link>
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем результат</p> : null}
    {query.data && !result ? <p className="text-sm text-muted">{canEdit ? "Начало и результаты пока не зафиксированы." : "Результат пока не внесён."}</p> : null}
    {result ? <>
      <p className="text-sm">Начато {result.startedOn}{result.completedOn ? ` · завершено ${result.completedOn} · ${statusOf(result.outcome)}` : " · идёт"}</p>
      <p className="text-sm text-muted">Записал {result.recordedBy}</p>
      {result.summary ? <p className="whitespace-pre-wrap text-sm">{result.summary}</p> : null}
      {result.evidence.length ? <ul className="grid gap-1 text-sm">{result.evidence.map(url => <li key={url}>
        <a href={url} target="_blank" rel="noreferrer" className="break-all underline underline-offset-2">{url}</a>
      </li>)}</ul> : null}
    </> : null}
    {query.data?.recommendations.length ? <section className="grid gap-1 text-sm">
      <h3 className="font-medium">Рекомендации по испытанию</h3>
      {query.data.recommendations.map(row => <div key={row.id}><Link data-card-navigation="related" to="/recommendations/$id" params={{ id: row.id }} className="underline underline-offset-2">{row.title}</Link> · {row.status}</div>)}
    </section> : null}
    <div className="flex flex-wrap items-center gap-3">
      {canEdit && query.data ? <Button variant="secondary" onClick={() => setOpen(true)}>{result?.outcome ? "Уточнить результат" : "Записать ход или результат"}</Button> : null}
      {canEdit && result?.outcome ? <Link to="/recommendations" search={{ continuityLineId: lineId, processId: processIds.length === 1 ? processIds[0] : undefined }}
        hash="recommendation-editor" className="text-sm underline underline-offset-2">Добавить рекомендацию по испытанию</Link> : null}
    </div>
    {open && canEdit ? <ExerciseEditor lineId={lineId} today={today} result={result ?? null} close={() => setOpen(false)} /> : null}
  </Panel>;
}

function ExerciseEditor({ lineId, today, result, close }: { lineId: number; today: string; result: ExerciseResult | null; close: () => void }) {
  const [row, setRow] = useState<ExerciseInput>(result ?? { lineId, startedOn: today, completedOn: "", outcome: "", summary: "", evidence: [] });
  const { busy, error, run } = useResilienceEditor(close);
  return <Modal open onClose={() => { if (!busy) close(); }} title="Ход и результат испытания">
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault();
      if (!busy) void run(() => putExercise({ data: { ...row, evidence: row.evidence.filter(value => value.trim()) } }));
    }}>
      <fieldset className="grid gap-3" disabled={busy}>
        <Field label="Начало"><TextInput type="date" max={today} required value={row.startedOn} onChange={e => setRow({ ...row, startedOn: e.target.value })} /></Field>
        <Field label="Результат"><SelectInput value={row.outcome} onChange={e => setRow({ ...row, outcome: e.target.value as ExerciseInput["outcome"],
          completedOn: e.target.value ? (row.completedOn || today) : "" })}>
          {!result?.outcome ? <option value="">Испытание идёт</option> : null}
          {Object.entries(EXERCISE_OUTCOMES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectInput></Field>
        {row.outcome ? <Field label="Завершение"><TextInput type="date" min={row.startedOn} max={today} required value={row.completedOn} onChange={e => setRow({ ...row, completedOn: e.target.value })} /></Field> : null}
        <Field label="Ход или итоги испытания"><TextArea required={Boolean(row.outcome)} maxLength={6000} value={row.summary} onChange={e => setRow({ ...row, summary: e.target.value })} /></Field>
        <Field label="Свидетельства испытания" hint="По одной ссылке HTTP(S) на строку"><TextArea required={Boolean(row.outcome)}
          value={row.evidence.join("\n")} onChange={e => setRow({ ...row, evidence: e.target.value.split("\n") })} /></Field>
      </fieldset>
      {error ? <ErrorNote message={error} /> : null}
      <Button type="submit" className="justify-self-start" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
    </form>
  </Modal>;
}
