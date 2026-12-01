import { useLeaveGuard } from "@/components/card-draft";
import { PlanExerciseLinks } from "@/components/continuity-exercise";
import { useState } from "react";
import { toast } from "sonner";
import { Link, createFileRoute } from "@tanstack/react-router";
import { CoverageChips } from "@/components/coverage-chips";
import { RoutePanel } from "@/components/route-panel";
import { OnChoices } from "@/components/on-infra-fields";
import { NumberField, RecordForm, WorkflowActions, useResilienceEditor, type Action } from "@/components/resilience-form";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { consolidationAccess, continuityAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { actContinuity, getConsolidation, getContinuity, putConsolidation, putContinuity } from "@/lib/registry/continuity/api";
import { CONTINUITY_KINDS, CONTINUITY_STATUS, type PlanInput, type PlanRow, type ProcessChoice } from "@/lib/registry/continuity/model";
import { recoveryOutlook, type RecoveryStep } from "@/lib/registry/continuity/recovery";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/bcp")({
  validateSearch: (search: Record<string, unknown>): { id?: number; process?: string } => ({
    process: typeof search.process === "string" ? search.process.slice(0, 80) : undefined,
    id: Number.isSafeInteger(Number(search.id)) && Number(search.id) > 0 ? Number(search.id) : undefined,
  }),
  component: () => <Shell><ContinuityPage /></Shell>,
});
type Rights = ReturnType<typeof continuityAccess>;

function fresh(template = false): PlanInput {
  return { title: "", kind: "BCP", isTemplate: template, processIds: [], rto: 60, rpo: 0, steps: [], contacts: [], files: [] };
}
function copyPlan(row: PlanRow, revision: boolean): PlanInput {
  return { title: revision ? row.title : "", kind: row.kind, isTemplate: revision && row.isTemplate,
    sourceId: revision ? row.id : undefined, templateId: revision ? row.templateId : row.id,
    processIds: revision ? row.processIds : [], rto: row.rto, rpo: row.rpo, steps: row.steps, contacts: row.contacts, files: row.files };
}

function Rollup({ canRecord, userId }: { canRecord: boolean; userId: string }) {
  const query = useAuthedQuery(["continuity-rollup", userId], () => getConsolidation());
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [title, setTitle] = useState("");
  const [minutes, setMinutes] = useState("");
  const [resource, setResource] = useState("");
  const [steps, setSteps] = useState<RecoveryStep[] | null>(null);
  if (query.isPending) return <p className="text-sm text-muted" role="status">Собираем состав локальных оценок</p>;
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  const data = query.data;
  if (!data) return null;
  const sequence = steps ?? (Array.isArray(data.snapshot?.sequence) ? data.snapshot.sequence : []);
  const outlook = recoveryOutlook(sequence);
  async function send(payload: { title?: string; action?: "record" | "sequence" | "approve"; id?: number; sequence?: RecoveryStep[]; conflicts?: string[] }, ok: string) {
    if (busy) return;
    setBusy(true);
    try {
      await putConsolidation({ data: payload });
      setSteps(null);
      await refresh();
      toast.success(ok);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return <section className="grid gap-3 rounded-sm border border-line bg-surface p-4">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h2 className="text-xl">Общий план</h2>
      {canRecord ? <Button variant="secondary" disabled={busy} onClick={() => void send({ title: "Состав локальных планов", action: "record" }, "Состав зафиксирован. Планы этим не утверждены.")}>{busy ? "Записываем…" : "Зафиксировать состав"}</Button> : null}
    </div>
    <p className="text-sm text-muted">Периметр, версии локальных BIA и планов, общие ТПр и системы. Общий срок не считается минимумом или максимумом локальных ЦВВ. Утверждённый снимок не переписывается, когда меняется локальная версия.</p>
    {data.frozen ? <p className="text-sm">Утверждённый снимок №{data.frozen.id} · {data.frozen.author} · {(data.frozen.approvedAt || data.frozen.createdAt).slice(0, 16).replace("T", " ")}. Локальные изменения его не меняют.</p> : null}
    {data.snapshot ? <p className="text-sm">{data.snapshot.status === "approved" ? "Последняя запись утверждена" : "Последний состав ещё не утверждён"} · №{data.snapshot.id} · {data.snapshot.author}</p> : <p className="text-sm text-muted">Состав ещё не фиксировали.</p>}
    {data.drift.length ? <ul className="grid gap-1 text-sm">{data.drift.map((line) => <li key={line}>{line}</li>)}</ul> : null}
    {data.duplicates?.length ? <ul className="grid gap-1 text-sm">{data.duplicates.map((line) => <li key={line}>{line}</li>)}</ul> : null}
    {data.tasks?.length ? <ul className="grid gap-1 text-sm">{data.tasks.map((task) => <li key={task.id}>{task.status === "open" ? "Задача влияния" : task.status} · {task.detail}</li>)}</ul> : null}
    {data.sharedSystems.length ? <p className="text-sm">Общие системы: {data.sharedSystems.map((item) => `${item.name} (${item.processes})`).join("; ")}.</p> : null}
    <p className="text-sm">{outlook.reason}{outlook.possible ? ` · ${outlook.minutes} мин · ${outlook.path.join(" → ")}` : ""}</p>
    {outlook.conflicts.map((line) => <p key={line} className="text-sm">{line}</p>)}
    {data.snapshot && data.snapshot.status !== "approved" ? <div className="grid gap-2">
      {canRecord ? <>
      <div className="grid gap-2 sm:grid-cols-3">
        <TextInput aria-label="Шаг восстановления" value={title} placeholder="Шаг" onChange={(event) => setTitle(event.target.value)} />
        <TextInput aria-label="Своя длительность шага" value={minutes} placeholder="Минуты, не ЦВВ процесса" onChange={(event) => setMinutes(event.target.value)} />
        <TextInput aria-label="Общий ресурс" value={resource} placeholder="Общий ресурс" onChange={(event) => setResource(event.target.value)} />
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy || !title.trim()} onClick={() => {
          const next = [...sequence, { id: `S${sequence.length + 1}`, title: title.trim(), after: sequence.length ? [sequence[sequence.length - 1].id] : [], parallelGroup: "", minutes: minutes.trim() ? Number(minutes) : null, resource: resource.trim() }];
          setSteps(next);
          setTitle("");
          setMinutes("");
          setResource("");
        }}>Добавить шаг</Button>
        <Button variant="secondary" disabled={busy} onClick={() => void send({ action: "sequence", id: data.snapshot?.id, sequence, conflicts: outlook.conflicts }, "Последовательность записана. Общий срок из локальных ЦВВ не считался.")}>Записать последовательность</Button>
        <Button disabled={busy} onClick={() => void send({ action: "approve", id: data.snapshot?.id }, "Снимок утверждён. Маршрут должен быть уже пройден.")}>Утвердить снимок</Button>
      </div>
      </> : null}
      {sequence.length ? <ol className="list-decimal pl-5 text-sm">{sequence.map((step) => <li key={step.id}>{step.title}{step.minutes == null ? " · длительность не задана" : ` · ${step.minutes} мин`}{step.resource ? ` · ${step.resource}` : ""}</li>)}</ol> : null}
      <RoutePanel subjectKind="common" subjectId={String(data.snapshot.id)} note="Маршрут общего плана не меняет локальные BIA и BCP и не подставляет общий ЦВВ." />
    </div> : null}
    <TableWrap>
      <thead><tr><Th>Процесс</Th><Th>ТПр</Th><Th>BIA</Th><Th>План</Th><Th>Системы</Th><Th>Пробелы</Th></tr></thead>
      <tbody>{data.rows.map((row) => <tr key={row.processId}>
        <Td><Link data-card-navigation="related" to="/processes/$id" params={{ id: row.processId }} className="underline underline-offset-2">{row.name}</Link></Td>
        <Td>{row.code ? `${row.code}${row.codeTitle ? ` · ${row.codeTitle}` : ""}` : "не назначен"}</Td>
        <Td>{row.biaId ? `№${row.biaVersion} · ${row.biaStatus === "approved" ? "утверждена" : "не утверждена"}${row.rto != null ? ` · RTO ${row.rto} мин` : ""}` : "нет"}</Td>
        <Td>{row.planId ? `${row.planTitle} · №${row.planVersion} · ${row.planStatus === "approved" ? "утверждён" : "не утверждён"}` : "нет"}</Td>
        <Td>{row.systems || "—"}</Td>
        <Td>{row.gaps.length ? row.gaps.join(" ") : "Пробелов по этим правилам нет"}</Td>
      </tr>)}</tbody>
    </TableWrap>
    {data.byCode?.length ? <div className="grid gap-3">
      <h3 className="text-lg">От кода ТПр</h3>
      <p className="text-sm text-muted">Процессы, системы и планы, которые ссылаются на код. Дополнительный код не заменяет основной столбец процесса и не склеивает документы.</p>
      {data.byCode.map((item) => <article key={item.code} className="grid gap-1 text-sm">
        <span className="font-medium">{item.code}{item.title ? ` · ${item.title}` : ""}</span>
        <span>Процессы: {item.processes.length ? item.processes.map((process) => <Link data-card-navigation="related" key={process.id} to="/processes/$id" params={{ id: process.id }} className="mr-2 underline underline-offset-2">{process.name}{process.primary ? "" : " (доп.)"}</Link>) : "нет"}</span>
        <span>Системы: {item.systems.length ? item.systems.join(", ") : "нет"}</span>
        <span>Планы: {item.plans.length ? item.plans.map((plan) => `${plan.title} · ${plan.status === "approved" ? "утверждён" : "не утверждён"}`).join("; ") : "нет"}</span>
        {item.gaps.length ? <span>{item.gaps.join(" ")}</span> : null}
      </article>)}
    </div> : null}
  </section>;
}

export function ContinuityPage({ linkedPlanId, linkedProcess, closeLinked }: { linkedPlanId?: number; linkedProcess?: string; closeLinked?: () => void }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = useAuthedQuery(["access"], () => getAccess());
  const rights = continuityAccess(access.data);
  const consolidation = consolidationAccess(access.data);
  const query = useAuthedQuery(["continuity", userId], () => getContinuity(), rights.view);
  const routeSearch = Route.useSearch({ shouldThrow: false });
  const id = linkedPlanId ?? routeSearch?.id;
  const process = linkedProcess ?? (linkedPlanId ? undefined : routeSearch?.process);
  const [editor, setEditor] = useState<PlanInput | null>(null);
  const [opened, setOpened] = useState<number | null | undefined>(undefined);
  const [filter, setFilter] = useState("");
  const data = query.data;
  const rows = data?.rows.filter(row => (!process || row.processIds.includes(process)) && (!filter || (filter === "template" ? row.isTemplate : filter === "legacy" ? row.legacyKind === "ONIVD" : !row.isTemplate && row.kind === filter))) ?? [];
  const selected = data?.rows.find(row => row.id === (opened === undefined ? id : opened));
  const canNew = rights.edit && Boolean(data?.processes.length);

  return <div className="grid gap-5">
    {!linkedPlanId && (!linkedProcess || (!selected && !editor)) ? <>
    <PageHeader kicker="Операционная надёжность" title="Планы непрерывности"
      lede="BCP / ОНиВД — один вид плана. План восстановления ИТ (DR) связан отдельно и не заменяет общий план."
      actions={<>
        {canNew ? <Button onClick={() => setEditor({ ...fresh(), processIds: process && data?.processes.some(item => item.id === process) ? [process] : [] })}>Новый план</Button> : null}
        {rights.manage ? <Button variant="secondary" onClick={() => setEditor(fresh(true))}>Новый шаблон</Button> : null}
      </>} />
    {consolidation.view ? <Rollup canRecord={consolidation.manage} userId={userId} /> : null}
    {process && !linkedProcess ? <Link to="/bcp" className="text-sm underline underline-offset-2">Все планы</Link> : null}
    {query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data?.rows.length ? <div className="max-w-sm"><Field label="Вид плана"><SelectInput value={filter} onChange={e => setFilter(e.target.value)}>
      <option value="">Все планы и шаблоны</option>
      {Object.entries(CONTINUITY_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      <option value="template">Шаблоны организации</option>
      <option value="legacy">Ранее учтены как ОНиВД</option>
    </SelectInput></Field></div> : null}
    {data && !rows.length ? <EmptyState title="Планов пока нет" body={filter ? "Измените фильтр." : "Здесь будут планы и утверждённые шаблоны, доступные вашей роли."} /> : null}
    {rows.length ? <TableWrap><thead><tr><Th>План</Th><Th>Область</Th><Th>Версия</Th><Th>Состояние</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><Td><button type="button" className="text-left underline underline-offset-2" onClick={() => setOpened(row.id)}>{row.title}</button>
        <span className="block text-xs text-muted">{CONTINUITY_KINDS[row.kind]}{row.legacyKind === "ONIVD" ? " · ранее ОНиВД, документ не склеен" : ""}</span></Td>
        <Td>{row.isTemplate ? "Шаблон организации" : row.processNames.join(", ")}{row.codes.length ? <span className="block text-xs text-muted">{row.codes.join(", ")}</span> : null}</Td>
        <Td>{row.version}</Td><Td>{CONTINUITY_STATUS[row.status]}</Td></tr>)}</tbody>
    </TableWrap> : null}
    </> : query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : !selected ? <p role="status">План отсутствует или недоступен.</p> : null}
    {linkedProcess && selected && !editor ? <Button variant="ghost" className="justify-self-start" onClick={() => setOpened(null)}>К планам процесса</Button> : null}
    {selected && data && !editor ? <PlanCard row={selected} rights={rights} actorId={data.actorId} hasDraft={data.rows.some(r => r.series === selected.series && ["draft", "pending"].includes(r.status))}
      close={closeLinked ?? (() => setOpened(null))} edit={() => setEditor(selected)} revise={() => setEditor(copyPlan(selected, true))}
      apply={() => setEditor(copyPlan(selected, false))} /> : null}
    {editor && data ? <PlanEditor initial={editor} options={data.processes} close={() => setEditor(null)} saved={setOpened} /> : null}
  </div>;
}

function Links({ values }: { values: string[] }) {
  return values.length ? <ul className="grid gap-1">{values.map(url => <li key={url}>
    <a href={url} target="_blank" rel="noreferrer" className="break-all underline underline-offset-2">{url}</a>
  </li>)}</ul> : null;
}

function PlanCard({ row, rights, actorId, hasDraft, close, edit, revise, apply }: {
  row: PlanRow; rights: Rights; actorId: string; hasDraft: boolean; close: () => void; edit: () => void; revise: () => void; apply: () => void;
}) {
  const { busy, error, run } = useResilienceEditor(() => {});
  const actions: Action[] = [];
  const editable = rights.edit && (!row.isTemplate || rights.manage);
  if (editable && row.status === "draft") actions.push({ key: "submit", label: "Передать на утверждение" },
    { key: "delete", label: "Удалить черновик", confirm: "Удалить черновик плана?" });
  if (editable && row.status === "pending" && [row.authorId, row.submittedBy].includes(actorId)) actions.push({ key: "withdraw", label: "Отозвать" });
  if (rights.approve && row.status === "pending" && row.authorId !== actorId && row.submittedBy !== actorId) {
    actions.push({ key: "approve", label: "Утвердить" }, { key: "return", label: "Вернуть в черновик" });
  }
  if (rights.manage && row.status === "approved") actions.push({ key: "archive", label: "Архивировать", confirm: "Убрать действующую версию в архив?" });
  return <Modal inlineCard open onClose={() => { if (!busy) close(); }} wide title={`${row.title} · версия ${row.version}`}>
    <div className="grid gap-4 text-sm">
      <p className="text-muted">{CONTINUITY_KINDS[row.kind]}{row.legacyKind === "ONIVD" ? " · ранее учтён как ОНиВД" : ""} · {CONTINUITY_STATUS[row.status]} · Автор {row.author}</p>
      {row.approvedAt ? <p className="text-muted">Утвердил {row.approvedBy} · {row.approvedAt.slice(0, 10)}</p> : null}
      {row.note ? <p>{row.note}</p> : null}
      {row.isTemplate ? <p>Шаблон организации</p> : <>
        <div className="flex flex-wrap gap-x-3 gap-y-1">{row.processIds.map((id, index) => <Link data-card-navigation="related" key={id} to="/processes/$id" params={{ id }} className="underline underline-offset-2">{row.processNames[index]}</Link>)}</div>
        {row.codes.length ? <p>Коды ТПр · {row.codes.join(", ")}</p> : null}
      </>}
      <p>Целевое время восстановления · {row.rto} мин · Целевая точка восстановления данных · {row.rpo} мин</p>
      <section><h3 className="font-medium">Шаги восстановления</h3>
        <ol className="list-decimal space-y-1 pl-5">{row.steps.map((step, i) => <li key={i}><strong>{step.title}</strong>{step.detail ? <p className="whitespace-pre-wrap">{step.detail}</p> : null}</li>)}</ol>
      </section>
      <section><h3 className="font-medium">Роли и контакты</h3><ul className="grid gap-1">{row.contacts.map((item, i) => <li key={i}>{item.role}{item.contact ? ` · ${item.contact}` : ""}</li>)}</ul></section>
      {row.files.length ? <section><h3 className="font-medium">Документы и материалы</h3><Links values={row.files} /></section> : null}
      {rights.calendar && !row.isTemplate ? <PlanExerciseLinks planId={row.id} /> : null}
      {!rights.owner && !row.isTemplate && row.status !== "archived" ? <CoverageChips target={{ entityKind: "bcp", entityId: String(row.id) }} /> : null}
      <div className="flex flex-wrap gap-2">
        {editable && row.status === "draft" ? <Button variant="secondary" disabled={busy} onClick={edit}>Редактировать</Button> : null}
        {editable && row.status === "approved" && !hasDraft ? <Button variant="secondary" disabled={busy} onClick={revise}>Новая версия</Button> : null}
        {rights.edit && row.isTemplate && row.status === "approved" ? <Button variant="secondary" disabled={busy} onClick={apply}>Создать план из шаблона</Button> : null}
      </div>
      {error ? <ErrorNote message={error} /> : null}
    </div>
    <WorkflowActions key={row.status} id={row.id} busy={busy} actions={actions} change={input => void run(async () => {
      await actContinuity({ data: input });
      if (input.action === "delete") close();
    })} />
    {row.status !== "archived" ? <RoutePanel subjectKind="continuity" subjectId={String(row.id)} note="Утверждение и возврат плана остаются командами карточки. Маршрут их не заменяет и общий ЦВВ не считает." /> : null}
  </Modal>;
}

function PlanEditor({ initial, options, close, saved }: { initial: PlanInput; options: ProcessChoice[]; close: () => void; saved: (id: number) => void }) {
  const [row, setRow] = useState(initial);
  useLeaveGuard(row !== initial && JSON.stringify(row) !== JSON.stringify(initial));
  const { busy, error, run } = useResilienceEditor(close);
  const selected = options.filter(item => row.processIds.includes(item.id));
  const rtos = selected.flatMap(item => item.rto === null ? [] : [item.rto]);
  const rpos = selected.flatMap(item => item.rpo === null ? [] : [item.rpo]);
  const frozenKind = Boolean(row.id || row.sourceId || row.templateId);
  function patch<K extends keyof PlanInput>(key: K, value: PlanInput[K]) { setRow({ ...row, [key]: value }); }
  return <Modal inlineCard open wide onClose={() => { if (!busy) close(); }} title={row.id ? "Редактирование черновика" : row.isTemplate ? "Шаблон организации" : "Новый план непрерывности"}>
    <RecordForm busy={busy} error={error} editable save={() => void run(async () => {
      const result = await putContinuity({ data: { ...row, files: row.files.filter(url => url.trim()) } });
      saved(result.id);
    })}>
      <Field label="Название"><TextInput required maxLength={300} value={row.title} onChange={e => patch("title", e.target.value)} /></Field>
      <Field label="Вид плана"><SelectInput disabled={frozenKind} value={row.kind} onChange={e => patch("kind", e.target.value as PlanInput["kind"])}>
        {Object.entries(CONTINUITY_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectInput></Field>
      {!row.isTemplate ? <OnChoices title="Процессы" value={row.processIds} change={ids => patch("processIds", ids)}
        options={options.map(item => ({ key: item.id, label: item.code ? `${item.name} · ${item.code}` : item.name }))} /> : null}
      {rtos.length || rpos.length ? <Button type="button" variant="secondary" className="justify-self-start" onClick={() => setRow({
        ...row, rto: rtos.length ? Math.min(...rtos) : row.rto, rpo: rpos.length ? Math.min(...rpos) : row.rpo,
      })}>Подставить самые строгие значения из утверждённых BIA</Button> : null}
      <div className="grid gap-3 sm:grid-cols-2">
        <NumberField label="Целевое время восстановления, мин" value={row.rto} min={1} change={n => patch("rto", n)} />
        <NumberField label="Целевая точка восстановления данных, мин" value={row.rpo} change={n => patch("rpo", n)} />
      </div>
      <section className="grid gap-2">
        <h3 className="font-medium">Шаги восстановления</h3>
        {row.steps.map((step, index) => <div className="grid gap-2 rounded border border-line p-2" key={index}>
          <Field label={`Шаг ${index + 1}`}><TextInput required maxLength={300} value={step.title} onChange={e => patch("steps", row.steps.map((item, at) => at === index ? { ...item, title: e.target.value } : item))} /></Field>
          <Field label="Действия"><TextArea maxLength={4000} value={step.detail} onChange={e => patch("steps", row.steps.map((item, at) => at === index ? { ...item, detail: e.target.value } : item))} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button variant="ghost" disabled={index === 0} onClick={() => {
              const next = [...row.steps];
              [next[index - 1], next[index]] = [next[index], next[index - 1]];
              patch("steps", next);
            }}>Выше</Button>
            <Button variant="ghost" onClick={() => patch("steps", row.steps.filter((_, i) => i !== index))}>Убрать шаг</Button>
          </div>
        </div>)}
        <Button variant="secondary" className="justify-self-start" disabled={row.steps.length >= 40} onClick={() => patch("steps", [...row.steps, { title: "", detail: "" }])}>Добавить шаг</Button>
      </section>
      <section className="grid gap-2">
        <h3 className="font-medium">Роли и контакты</h3>
        {row.contacts.map((contact, index) => <div className="grid gap-2 rounded border border-line p-2 sm:grid-cols-2" key={index}>
          <Field label="Роль"><TextInput required maxLength={200} value={contact.role} onChange={e => patch("contacts", row.contacts.map((item, at) => at === index ? { ...item, role: e.target.value } : item))} /></Field>
          <Field label="Контакт"><TextInput maxLength={500} value={contact.contact} onChange={e => patch("contacts", row.contacts.map((item, at) => at === index ? { ...item, contact: e.target.value } : item))} /></Field>
          <Button variant="ghost" className="justify-self-start" onClick={() => patch("contacts", row.contacts.filter((_, i) => i !== index))}>Убрать роль</Button>
        </div>)}
        <Button variant="secondary" className="justify-self-start" disabled={row.contacts.length >= 30} onClick={() => patch("contacts", [...row.contacts, { role: "", contact: "" }])}>Добавить роль</Button>
      </section>
      <Field label="Ссылки на документы и материалы" hint="По одной ссылке HTTP(S) на строку">
        <TextArea value={row.files.join("\n")} onChange={e => patch("files", e.target.value.split("\n"))} />
      </Field>
    </RecordForm>
  </Modal>;
}
