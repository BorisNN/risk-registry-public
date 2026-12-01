import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { NumberField, RecordForm, WorkflowActions, useResilienceEditor, type Action } from "@/components/resilience-form";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { resilienceAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { changeThreshold, getThresholds, putThreshold } from "@/lib/registry/on/resilience-api";
import { STATUS, type ThresholdInput, type ThresholdRow } from "@/lib/registry/on/resilience";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/on/thresholds")({
  component: () => <Shell><Thresholds /></Shell>,
});
type Data = Awaited<ReturnType<typeof getThresholds>>;
type Rights = ReturnType<typeof resilienceAccess>;

function Thresholds() {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = useAuthedQuery(["access"], () => getAccess());
  const rights = resilienceAccess(access.data);
  const canRead = rights.owner || rights.metrics;
  const query = useAuthedQuery(["on-thresholds", userId], () => getThresholds(), canRead);
  const [editor, setEditor] = useState<ThresholdInput | null>(null);
  const [filter, setFilter] = useState("");
  const data = query.data;
  const rows = data?.rows.filter(row => !filter || row.code === filter) ?? [];
  const codes = data?.codes.filter(code => code.active && !data.rows.some(row => row.code === code.code && row.status !== "approved")) ?? [];

  return <div className="grid gap-5">
    <PageHeader kicker="Операционная надёжность" title="Пороги операционной надёжности"
      lede="Версии допустимых значений, отзывы владельцев и утверждение ЕИО."
      actions={data && rights.draftThreshold && codes.length ? <Button onClick={() => setEditor({
        code: codes.some(item => item.code === filter) ? filter : "", effective: data.today, downtime: 0, total: 0, degradationPct: 0, reason: "",
      })}>Создать версию</Button> : null} />
    {!rights.owner && canRead ? <p className="text-sm text-muted">Для кодов ОИС и ООЦФА выберите утверждённое заключение в разделе <Link to="/compliance/level-determination" search={{ process: undefined }} className="underline">«Определение уровня ЗИ»</Link>.</p> : null}
    {canRead && query.isPending ? <PageSkeleton /> : null}
    {!canRead && access.data ? <EmptyState title="Раздел недоступен" body="Проверьте права на данные операционной надёжности." /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data?.rows.length ? <div className="max-w-xs"><Field label="Код ТПр"><SelectInput value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="">Все коды</option>{[...new Set(data.rows.map(row => row.code))].map(code => <option key={code}>{code}</option>)}
    </SelectInput></Field></div> : null}
    {data && !rows.length ? <EmptyState title="Версий порогов пока нет" body="Здесь появятся версии по доступным технологическим процессам." /> : null}
    {rows.length ? <TableWrap><thead><tr><Th>Код ТПр</Th><Th>Версия</Th><Th>Действует с</Th><Th>Одно событие</Th><Th>За 12 месяцев</Th><Th>Статус</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><Td><button type="button" className="underline underline-offset-2" onClick={() => setEditor(row)}>{row.code}</button>
      </Td><Td>{row.version}</Td><Td>{row.effective}</Td><Td>{row.downtime} мин</Td><Td>{row.total} мин</Td><Td>{STATUS[row.status]}{!row.determinationId && /^ТПр(?:ОИС|ООЦФА)/.test(row.code)
        ? <span className="block text-xs text-muted">Требуется сверка с заключением</span> : null}</Td></tr>)}</tbody>
    </TableWrap> : null}
    {editor && data ? <ThresholdEditor initial={editor} data={data} rights={rights} choices={codes} close={() => setEditor(null)} /> : null}
  </div>;
}

function ThresholdEditor({ initial, data, rights, choices, close }: {
  initial: ThresholdInput; data: Data; rights: Rights; choices: Data["codes"]; close: () => void;
}) {
  const [row, setRow] = useState(initial);
  const existing: ThresholdRow | undefined = data.rows.find(item => item.id === initial.id);
  const { busy, error, run } = useResilienceEditor(close);
  const editable = rights.draftThreshold && (!existing || existing.status === "draft");
  const rto = existing?.rto ?? data.rtos.find(item => item.code === row.code)?.rto;
  const mismatch = rto != null && row.downtime > rto;
  const actions: Action[] = [];
  if (existing?.status === "draft" && rights.draftThreshold) actions.push(
    { key: "request-review", label: "Запросить отзыв владельца" }, { key: "submit", label: "Передать ЕИО" },
    { key: "delete", label: "Удалить черновик", confirm: "Удалить черновик порогов?" });
  if (existing?.status === "owner_review") {
    if (rights.owner) actions.push({ key: "realistic", label: "Порог реалистичен" }, { key: "unrealistic", label: "Порог нереалистичен" });
    if (rights.draftThreshold) actions.push({ key: "submit", label: "Передать ЕИО" }, { key: "return", label: "Вернуть в черновик" });
  }
  if (existing?.status === "pending_eio" && rights.approveThreshold) actions.push(
    { key: "approve", label: "Утвердить" }, { key: "return", label: "Вернуть в черновик" });
  function patch<K extends keyof ThresholdInput>(key: K, value: ThresholdInput[K]) { setRow({ ...row, [key]: value }); }
  return <Modal open onClose={() => { if (!busy) close(); }} wide title={existing ? `Пороги ОН · версия ${existing.version}` : "Новая версия порогов"}>
    {existing ? <p className="mb-3 text-sm text-muted">{STATUS[existing.status]} · Автор {existing.author}{existing.submissionNote ? ` · ${existing.submissionNote}` : ""}</p> : null}
    {existing?.approvedAt ? <p className="mb-3 text-sm text-muted">Утвердил {existing.approvedBy} · {existing.approvedAt.slice(0, 10)}</p> : null}
    {existing?.levelSnapshot ? <p className="mb-3 text-sm text-muted">
      Заключение №{existing.determinationId} · {existing.levelSnapshot.cap.clause ?? "Числового предела нет"}
      {existing.levelSnapshot.cap.value !== null ? ` · ${existing.levelSnapshot.cap.value} мин` : ""}
      {" · Пакет "}{existing.levelSnapshot.packVersion}
    </p> : null}
    {mismatch ? <p className="mb-3 text-sm font-medium text-danger">Порог одного события превышает ЦВВ ({rto} мин). Укажите обоснование.</p> : null}
    <RecordForm busy={busy} error={error} editable={editable} save={() => void run(() => putThreshold({ data: row }))}>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Код ТПр"><SelectInput required disabled={!!existing} value={row.code} onChange={e => patch("code", e.target.value)}>
          <option value="">Выберите код</option>
          {existing ? <option>{existing.code}</option> : choices.map(item => <option key={item.code} value={item.code}>{item.code} · {item.title}</option>)}
        </SelectInput></Field>
        <Field label="Дата начала действия"><TextInput type="date" required value={row.effective} onChange={e => patch("effective", e.target.value)} /></Field>
        <NumberField label="Допустимое время одного события, мин" value={row.downtime} change={n => patch("downtime", n)} />
        <NumberField label={existing?.levelSnapshot?.totalScope === "calendar_year" ? "Допустимое время за календарный год, мин" : "Допустимое время за 12 месяцев, мин"} value={row.total} min={row.downtime} change={n => patch("total", n)} />
        <NumberField label="Допустимая доля деградации, %" value={row.degradationPct} change={n => patch("degradationPct", n)} max={100} step={0.0001} />
      </div>
      <Field label="Обоснование корпоративных порогов и отклонения от ЦВВ"><TextArea required={mismatch} maxLength={4000} value={row.reason} onChange={e => patch("reason", e.target.value)} /></Field>
      {!rights.owner && (row.determinationId || /^ТПр(?:ОИС|ООЦФА)/.test(row.code)) ? <>
        <Field label="Номер утверждённого заключения"><TextInput type="number" min={1} value={row.determinationId ?? ""}
          onChange={e => patch("determinationId", e.target.value === "" ? undefined : Number(e.target.value))} /></Field>
        {(["signalValue", "controlValue"] as const).map((key, index) => <Field key={key} label={index ? "Контрольное значение, мин" : "Сигнальное значение, мин"}>
          <TextInput type="number" min={0} value={row[key] ?? ""} onChange={e => patch(key, e.target.value === "" ? null : Number(e.target.value))} />
        </Field>)}
      </> : null}
    </RecordForm>
    {existing?.reviews.length ? <ul className="mt-3 grid gap-1 text-sm">{existing.reviews.map(review => <li key={review.ownerId}>
      {review.ownerLabel} · {review.status === "realistic" ? "Реалистично" : "Нереалистично"}{review.comment ? ` · ${review.comment}` : ""}
    </li>)}</ul> : null}
    {existing ? <WorkflowActions id={existing.id} busy={busy} actions={row === initial ? actions : []} change={input => void run(() => changeThreshold({ data: input }))} /> : null}
  </Modal>;
}
