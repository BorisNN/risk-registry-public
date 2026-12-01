import { CoverageChips } from "@/components/coverage-chips";
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { AppetiteSignals } from "@/components/appetite-signals";
import { NumberField, RecordForm, WorkflowActions, useResilienceEditor, type Action } from "@/components/resilience-form";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { appetiteAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { actAppetite, getAppetite, putAppetite, putAppetiteLimit } from "@/lib/registry/appetite/api";
import { METRICS, SCOPES, VERSION_STATUS, type LimitInput, type Scope, type VersionInput, type VersionRow } from "@/lib/registry/appetite/model";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/appetite")({ component: () => <Shell><AppetitePage /></Shell> });
type Data = Awaited<ReturnType<typeof getAppetite>>;
type Rights = ReturnType<typeof appetiteAccess>;
const freshLimit: LimitInput = { scope: "kri", metric: "kri", direction: "above", targetId: "", signal: 0, control: 1, unit: "" };

function AppetitePage() {
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = appetiteAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const query = useAuthedQuery(["appetite", userId], () => getAppetite(), rights.view);
  const [edit, setEdit] = useState<VersionInput | null>(null);
  const data = query.data;
  const [selected, setSelected] = useState<number | null>(null);
  const current = data?.versions.find(row => row.id === selected);
  function create(source?: VersionRow) {
    if (!data) return;
    setEdit({ title: source ? `Копия · ${source.title}` : "", effective: data.today, notes: source?.notes ?? "", copiedFrom: source?.id });
  }
  return <div className="grid gap-5">
    <PageHeader kicker="Управление рисками" title="Риск-аппетит"
      lede="Версии лимитов, согласование ЕИО и сигналы по фактическим значениям."
      actions={rights.edit && data ? <Button onClick={() => create()}>Создать версию</Button> : null} />
    {query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data?.versions.length === 0 ? <EmptyState title="Версий пока нет" body="После сохранения черновика добавьте к нему лимиты." /> : null}
    {data?.versions.length ? <TableWrap><thead><tr><Th>Версия</Th><Th>Название</Th><Th>Действует с</Th><Th>Статус</Th><Th>Лимиты</Th></tr></thead>
      <tbody>{data.versions.map(row => <tr key={row.id}><Td>{row.version}</Td>
        <Td><button type="button" className="text-left underline underline-offset-2" onClick={() => setSelected(row.id)}>{row.title}</button></Td>
        <Td>{row.effective}</Td><Td>{VERSION_STATUS[row.status]}{data.activeId === row.id ? <span className="block text-xs text-muted">Действующая версия</span> : null}</Td>
        <Td>{row.limits.length}</Td></tr>)}</tbody>
    </TableWrap> : null}
    <AppetiteSignals onAppetite />
    {current && data ? <VersionCard row={current} data={data} rights={rights} userId={userId} close={() => setSelected(null)}
      edit={() => { setSelected(null); setEdit(current); }} copy={() => { setSelected(null); create(current); }} /> : null}
    {edit ? <VersionEditor initial={edit} close={() => setEdit(null)} saved={setSelected} /> : null}
  </div>;
}

function VersionEditor({ initial, close, saved }: { initial: VersionInput; close: () => void; saved: (id: number) => void }) {
  const [row, setRow] = useState(initial);
  const { busy, error, run } = useResilienceEditor(close);
  return <Modal open onClose={() => { if (!busy) close(); }} title={row.id ? "Параметры версии" : "Новая версия риск-аппетита"}>
    {row.copiedFrom ? <p className="mb-3 text-sm text-muted">Лимиты будут скопированы в новый черновик.</p> : null}
    <RecordForm busy={busy} error={error} editable save={() => void run(async () => {
      const result = await putAppetite({ data: row });
      saved(result.id);
    })}>
      <Field label="Название"><TextInput required maxLength={300} value={row.title} onChange={e => setRow({ ...row, title: e.target.value })} /></Field>
      <Field label="Начало действия"><TextInput type="date" required value={row.effective} onChange={e => setRow({ ...row, effective: e.target.value })} /></Field>
      <Field label="Примечание"><TextArea maxLength={4000} value={row.notes} onChange={e => setRow({ ...row, notes: e.target.value })} /></Field>
    </RecordForm>
  </Modal>;
}

function VersionCard({ row, data, rights, userId, close, edit, copy }: {
  row: VersionRow; data: Data; rights: Rights; userId: string; close: () => void; edit: () => void; copy: () => void;
}) {
  const [limit, setLimit] = useState<LimitInput | null>(null);
  const { busy, error, run } = useResilienceEditor(() => {});
  const editable = rights.edit && row.status === "draft";
  const actions: Action[] = [];
  if (editable) {
    if (row.limits.length) actions.push({ key: "submit", label: "Передать ЕИО" });
    actions.push({ key: "delete", label: "Удалить черновик", confirm: "Удалить черновик и все его лимиты?" });
  }
  if (row.status === "pending") {
    if (rights.edit) actions.push({ key: "withdraw", label: "Отозвать" });
    if (rights.review && row.authorId !== userId && !row.reviewedBy) actions.push({ key: "review", label: "Проверено руководителем СУРиВК" });
    if (rights.approve && row.authorId !== userId) actions.push({ key: "approve", label: "Утвердить" }, { key: "return", label: "Вернуть в черновик" });
  }
  const active = data.versions.find(item => item.id === data.activeId);
  if (rights.approve && row.status === "approved" && active && active.id !== row.id && row.effective <= data.today && row.effective <= active.effective) {
    actions.push({ key: "archive", label: "Архивировать", confirm: "Переместить завершённую версию в архив?" });
  }
  return <>
    <Modal open onClose={() => { if (!busy && !limit) close(); }} wide title={`Версия ${row.version} · ${row.title}`}>
      <div className="grid gap-3">
        <p className="text-sm text-muted">{VERSION_STATUS[row.status]} · Автор {row.author} · С {row.effective}</p>
        {row.status !== "archived" ? <CoverageChips target={{ entityKind: "appetite", entityId: String(row.id) }} /> : null}
        {row.notes ? <p className="whitespace-pre-wrap text-sm">{row.notes}</p> : null}
        {row.reviewedBy || row.approvedBy ? <p className="text-sm text-muted">
          {[row.reviewedBy && `Проверил ${row.reviewedBy}`, row.approvedBy && `Утвердил ${row.approvedBy} · ${row.approvedAt?.slice(0, 10)}`].filter(Boolean).join(" · ")}
        </p> : null}
        {row.reviewNote ? <p className="text-sm">{row.reviewNote}</p> : null}
        {editable ? <div className="flex flex-wrap gap-2">
          <Button onClick={() => setLimit(freshLimit)} disabled={busy}>Добавить лимит</Button>
          <Button variant="secondary" onClick={edit} disabled={busy}>Параметры версии</Button>
        </div> : null}
        {rights.edit && row.approvedAt ? <Button variant="secondary" className="justify-self-start" onClick={copy}>Скопировать в черновик</Button> : null}
        {row.limits.length ? <TableWrap><thead><tr><Th>Объект</Th><Th>Показатель</Th><Th>Сигнальный</Th><Th>Контрольный</Th></tr></thead>
          <tbody>{row.limits.map(item => {
            const name = data.options[item.scope].find(option => option.id === item.targetId)?.name ?? item.targetId;
            const comparison = item.direction === "above" ? ">" : "<";
            return <tr key={item.id}><Td>{editable ? <button type="button" className="text-left underline underline-offset-2" onClick={() => setLimit(item)}>{name}</button> : name}
              <span className="block text-xs text-muted">{SCOPES[item.scope]}</span></Td><Td>{METRICS[item.metric]}</Td>
              <Td>{comparison} {item.signal} {item.unit}</Td><Td>{comparison} {item.control} {item.unit}</Td></tr>;
          })}</tbody>
        </TableWrap> : <p className="text-sm text-muted">Лимитов пока нет.</p>}
        {error ? <ErrorNote message={error} /> : null}
      </div>
      <WorkflowActions key={row.status} id={row.id} busy={busy} actions={actions} change={input => void run(async () => {
        await actAppetite({ data: input });
        if (input.action === "delete") close();
      })} />
    </Modal>
    {limit ? <LimitEditor initial={limit} versionId={row.id} options={data.options} close={() => setLimit(null)} /> : null}
  </>;
}

function LimitEditor({ initial, versionId, options, close }: {
  initial: LimitInput; versionId: number; options: Data["options"]; close: () => void;
}) {
  const [row, setRow] = useState(initial);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const { busy, error, run } = useResilienceEditor(close);
  const tech = row.scope === "tech_process";
  const residual = row.metric === "residual";
  const lower = row.scope === "kri" ? -1e12 : residual ? 1 : 0;
  const upper = residual ? 4 : row.metric === "on_degradation" ? 100 : 1e12;
  const candidates = options[row.scope];
  return <Modal open onClose={() => { if (!busy) close(); }} title={row.id ? "Лимит риск-аппетита" : "Новый лимит риск-аппетита"}>
    <RecordForm busy={busy} error={error} editable={!confirmDelete} save={() => void run(() => putAppetiteLimit({ data: { versionId, limit: row } }))}>
      <Field label="Область"><SelectInput value={row.scope} onChange={e => {
        const scope = e.target.value as Scope;
        const metric = scope === "kri" ? "kri" : scope === "tech_process" ? "on_total" : "residual";
        setRow({ ...row, scope, targetId: "", metric, direction: "above", signal: metric === "residual" ? 1 : 0, control: metric === "residual" ? 2 : 1 });
      }}>{Object.entries(SCOPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</SelectInput></Field>
      <Field label={SCOPES[row.scope]}><SelectInput required value={row.targetId} onChange={e => setRow({ ...row, targetId: e.target.value })}>
        <option value="">Выберите объект</option>
        {row.targetId && !candidates.some(item => item.id === row.targetId) ? <option>{row.targetId}</option> : null}
        {candidates.map(item => <option key={item.id} value={item.id}>{item.name}</option>)}
      </SelectInput></Field>
      {tech ? <Field label="Показатель"><SelectInput value={row.metric} onChange={e => setRow({ ...row, metric: e.target.value as LimitInput["metric"] })}>
        {Object.entries(METRICS).filter(([key]) => key.startsWith("on_")).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectInput></Field> : null}
      {row.scope === "kri" ? <>
        <Field label="Нарушение при"><SelectInput value={row.direction} onChange={e => setRow({ ...row, direction: e.target.value as LimitInput["direction"] })}>
          <option value="above">Превышении порога</option><option value="below">Падении ниже порога</option>
        </SelectInput></Field>
        <Field label="Единица измерения"><TextInput required maxLength={40} value={row.unit} onChange={e => setRow({ ...row, unit: e.target.value })} /></Field>
      </> : null}
      {residual ? <p className="text-sm text-muted">Шкала: 1 — низкий, 2 — средний, 3 — высокий, 4 — критический. Сигнал возникает при превышении порога.</p> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <NumberField label="Сигнальный порог" value={row.signal} change={signal => setRow({ ...row, signal })} min={lower} max={upper} step={residual ? 1 : 0.000001} />
        <NumberField label="Контрольный порог (КПУР)" value={row.control} change={control => setRow({ ...row, control })} min={lower} max={upper} step={residual ? 1 : 0.000001} />
      </div>
    </RecordForm>
    {row.id ? <div className="mt-3 flex flex-wrap gap-2">
      {confirmDelete ? <>
        <Button variant="danger" disabled={busy} onClick={() => void run(() => putAppetiteLimit({ data: { versionId, removeId: row.id! } }))}>Подтвердить удаление</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(false)}>Отмена</Button>
      </> : <Button variant="ghost" disabled={busy} onClick={() => setConfirmDelete(true)}>Удалить лимит</Button>}
    </div> : null}
  </Modal>;
}
