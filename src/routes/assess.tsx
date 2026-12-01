import { Fragment, useEffect, useRef, useState } from "react";
import { Link, createFileRoute, useBlocker } from "@tanstack/react-router";
import { useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { AssessWizard, peekAssessmentDraft } from "@/components/assess-wizard";
import { ControlEditor } from "@/components/control-editor";
import { InlineSubprocessEditor, ProcessEditor } from "@/components/process-editor";
import { confirmDiscard, useLeaveGuard } from "@/components/card-draft";
import { canLeaveCards } from "@/components/card-navigation";
import { RiskEditor } from "@/components/risk-editor";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import {
  cancelReviewTask,
  changeTaskDue,
  completeWorkRow,
  confirmPeriodYear,
  excludeWorkRow,
  getAccess,
  issueReviewTask,
  linkControlToRisk,
  linkRiskProcess,
  listControls,
  listRisks,
  loadCyclePlace,
  loadCompositionBranch,
  loadExecutors,
  loadWorkDetail,
  openFollowUp,
  saveProcessComposition,
  saveWorkDraft,
  searchAssess,
  startWorkRow,
  detachWorkLink,
} from "@/lib/registry/api";
import { groupCatalogHits, relationText } from "@/lib/registry/assess-scope";
import { assessmentRows, isAssessmentObject, nextWorkDraft, type CompositionBranch, type CompositionItem, type CycleMutation, type CyclePlace, type CycleRegistry, type CycleRow, type CycleTask, type ReviewKind } from "@/lib/registry/assess-cycle";
import { messageOf } from "@/lib/registry/format";
import { useMemoryState, useRestoreScroll } from "@/lib/registry/registry-memory";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/assess")({
  component: () => (
    <Shell>
      <AssessPage />
    </Shell>
  ),
});

type Hit = { workUnit?: boolean; kind: "process" | "subprocess"; id: string; parentId: string; name: string; code: string; path: string; owner: string; relation: "primary" | "member" | "context" | "none" };

const TASK: Record<CycleTask["status"], string> = { draft: "Черновик", issued: "Выдано", in_progress: "В работе", completed: "Завершено", cancelled: "Отменено" };
const WORK: Record<CycleRow["workState"], string> = { not_started: "Не начата", in_progress: "В работе", completed: "Завершена" };
const KIND: Record<ReviewKind, string> = { annual: "Годовой", unscheduled: "Внеплановый" };

function AssessPage() {
  const [drafting, setDrafting] = useState(false);
  if (drafting) {
    return (
      <div className="grid gap-4">
        <Button variant="secondary" onClick={() => setDrafting(false)}>К заданиям самооценки</Button>
        <AssessWizard fresh={false} />
      </div>
    );
  }
  return <CycleBoard onDraft={() => setDrafting(true)} />;
}

function CycleBoard({ onDraft }: { onDraft: () => void }) {
  const client = useQueryClient();
  useRestoreScroll("assess.scroll");
  const yearNow = new Date().getFullYear();
  const [year, setYear] = useMemoryState("assess.year", yearNow);
  const [unitId, setUnitId] = useMemoryState("assess.unit", "");
  const [taskId, setTaskId] = useMemoryState("assess.task", "");
  const [registryId, setRegistryId] = useMemoryState("assess.registry", "");
  const [catalog, setCatalog] = useState<null | { kind: ReviewKind; existing: boolean }>(null);
  const [launch, setLaunch] = useState<ReviewKind | null>(null);
  const [editorEpoch, setEditorEpoch] = useState(0);
  const [notes, setNotes] = useState<Record<string, { conclusion: string; comment: string }>>({});
  const [openRows, setOpenRows] = useMemoryState<string[]>("assess.open", []);
  const [query, setQuery] = useMemoryState("assess.query", "");
  const [taskQuery, setTaskQuery] = useState("");
  const [newRows, setNewRows] = useState<{ registryId: string; ids: string[] } | null>(null);
  const compositionHeading = useRef<HTMLHeadingElement>(null);
  const scrollToComposition = useRef(false);
  const pendingDraft = peekAssessmentDraft();
  const place = useAuthedQuery(["assess-cycle", year, unitId, taskId, registryId], () => loadCyclePlace({ data: { year, unitId, taskId, registryId } }));

  const notesDirty = Object.entries(notes).some(([id, draft]) => {
    const row = place.data?.task?.rows.find((item) => item.id === id);
    return row ? draft.conclusion !== row.conclusion || draft.comment !== row.comment : false;
  });
  useLeaveGuard(notesDirty);
  useBlocker({ shouldBlockFn: ({ action }) => (action === "BACK" || action === "FORWARD" || action === "GO") && !canLeaveCards(), enableBeforeUnload: false });

  function guard(next: () => void) {
    if (!canLeaveCards()) return;
    setNotes({});
    setEditorEpoch((value) => value + 1);
    next();
  }

  useEffect(() => {
    if (scrollToComposition.current && compositionHeading.current && !catalog && !place.data?.task) {
      const heading = compositionHeading.current;
      scrollToComposition.current = false;
      heading.scrollIntoView({ block: "nearest" });
    }
  }, [catalog, place.data]);

  function apply(result: CycleMutation) {
    if (result.place) {
      const nextYear = result.place.year;
      const nextUnit = result.place.unitId || unitId;
      const nextTask = result.place.task?.card.id ?? "";
      const nextRegistry = result.place.registry?.kind === "unscheduled" ? result.place.registry.id : nextTask && nextTask === taskId ? registryId : "";
      const key = ["assess-cycle", nextYear, nextUnit, nextTask, nextRegistry];
      // A read started before the mutation can still contain the previous composition.
      void client.cancelQueries({ queryKey: key, exact: true });
      client.setQueryData(key, result.place);
      if (result.ok && nextTask) {
        void client.invalidateQueries({
          queryKey: ["assess-cycle", nextYear],
          predicate: ({ queryKey }) => queryKey[3] === "",
        });
      }
      if (nextYear !== year) setYear(nextYear);
      if (nextUnit !== unitId) setUnitId(nextUnit);
      if (nextTask !== taskId) setTaskId(nextTask);
      if (nextRegistry !== registryId) setRegistryId(nextRegistry);
    }
    if (!result.ok) {
      if (!result.needsConfirm) toast.error(result.message);
      return false;
    }
    return true;
  }

  if (place.isPending) return <PageSkeleton />;
  if (place.isError || !place.data) return <ErrorNote message={messageOf(place.error)} onRetry={() => place.refetch()} />;
  const data = place.data;
  const years = [...new Set([yearNow - 1, yearNow, yearNow + 1, ...data.tasks.map((item) => item.year), data.year])].sort();
  const registry = data.registry;
  const activeRows = (registry?.rows ?? []).filter((row) => row.inclusion === "active");
  function openTask(id: string) {
    guard(() => { setTaskQuery(""); setTaskId(id); });
  }

  const tableProps = { openRows, toggle: (id: string) => setOpenRows(openRows.includes(id) ? openRows.filter((item) => item !== id) : [...openRows, id]), notes, setNotes, apply, refreshPlace: () => { void place.refetch(); }, unitName: data.unitName };

  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-6">
      <PageHeader
        title="Самооценка"
        actions={pendingDraft ? <Button variant="secondary" onClick={() => guard(onDraft)}>Продолжить черновик{pendingDraft.title ? `: ${pendingDraft.title}` : ""}</Button> : null}
      />
      <Panel className="grid items-start gap-3 sm:grid-cols-2">
        <Field label="Год учёта">
          <SelectInput aria-label="Год учёта" value={String(data.year)} onChange={(event) => guard(() => { setYear(Number(event.target.value)); setTaskId(""); setRegistryId(""); })}>
            {years.map((item) => <option key={item} value={item}>{item}</option>)}
          </SelectInput>
        </Field>
        <Field label="Подразделение">
          {data.units.length ? (
            <SelectInput aria-label="Подразделение" value={data.unitId} onChange={(event) => guard(() => { setUnitId(event.target.value); setTaskId(""); setRegistryId(""); })}>
              {data.units.map((item) => <option key={item.id} value={item.id}>{item.name}{item.member ? "" : " · не ваше"}</option>)}
            </SelectInput>
          ) : <p className="text-sm text-muted">Подразделение не определено</p>}
        </Field>
      </Panel>
      {data.window.from || data.window.due ? (
        <p className="text-sm text-muted">Период кампании {[
          data.window.from && `с ${data.window.from}`,
          data.window.due && `до ${data.window.due}`,
        ].filter(Boolean).join(" ")}</p>
      ) : null}
      {data.unclassified.length ? (
        <Panel className="grid gap-2">
          <h2 className="text-xl">Периоды без года</h2>
          <p className="text-sm">Срок пересекает календарные годы либо даты неясны. В годовые итоги они не входят, пока год не подтверждён. Название и дедлайн годом не считаются.</p>
          {data.unclassified.map((item) => (
            <div key={item.id} className="flex flex-wrap items-center gap-2 text-sm">
              <span>{item.title || item.id}: {item.startsOn} — {item.dueOn}</span>
              <Button variant="secondary" onClick={() => void confirmPeriodYear({ data: { periodId: item.id, year: data.year, unitId: data.unitId } }).then((result) => { if (apply(result)) toast.success(`Период отнесён к ${data.year} году`); }).catch((error) => toast.error(messageOf(error)))}>Отнести к {data.year}</Button>
            </div>
          ))}
        </Panel>
      ) : null}
      {!data.units.length ? <EmptyState title="Подразделение не определено" body="Реестр и задание не создаются, пока нет подразделения. Личный реестр без подразделения не подставляется." /> : null}
      {data.task ? (
        <WorkTable key={`${data.task.card.id}:${editorEpoch}`} data={data} {...tableProps} query={taskQuery} setQuery={setTaskQuery}
          onBack={() => guard(() => { scrollToComposition.current = true; setTaskId(""); })} />
      ) : data.unitId ? (
        <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-labelledby="assess-composition">
          <Composition
            data={data}
            units={activeRows.filter((row) => row.workUnit).length}
            canLaunch={activeRows.some(isAssessmentObject)}
            headingRef={compositionHeading}
            canReturnToAnnual={Boolean(registryId)}
            onCatalog={(kind, existing) => {
              if (existing) setCatalog({ kind, existing });
              else guard(() => setCatalog({ kind, existing }));
            }}
            onOpenSaved={(id) => { if (id !== registryId) guard(() => { setQuery(""); setRegistryId(id); }); }}
            onOpenTask={openTask}
            onLaunch={(kind) => guard(() => setLaunch(kind))}
          />
          {registry ? (
            <AssessmentTable key={`${registry.id}:${editorEpoch}`} rows={activeRows} {...tableProps} query={query} setQuery={setQuery}
              canEdit={data.canEdit}
              newRowIds={newRows?.registryId === registry.id ? newRows.ids : undefined} />
          ) : null}
        </section>
      ) : null}
      <TaskList year={data.year} tasks={data.tasks} current={data.task?.card.id}
        onOpen={openTask} />
      {catalog && data.unitId ? (
        <CatalogDialog
          key={`${catalog.kind}-${registry?.id ?? "new"}`}
          unitId={data.unitId}
          unitName={data.unitName}
          year={data.year}
          kind={catalog.kind}
          registryId={catalog.existing ? registry?.id ?? "" : ""}
          expectedVersion={catalog.existing ? registry?.version ?? 0 : 0}
          savedRows={catalog.existing ? registry?.rows ?? [] : []}
          seed={catalog.existing && registry ? compositionHits(registry.rows) : []}
          excluded={catalog.existing ? registry?.rows.filter((row) => row.inclusion === "excluded") ?? [] : []}
          onClose={() => setCatalog(null)}
          onApply={(result, previousIds) => {
            if (!result.ok || !apply(result)) return;
            const saved = result.place.registry;
            if (saved) {
              setNewRows({
                registryId: saved.id,
                ids: saved.rows.filter((row) => row.inclusion === "active" && !previousIds.has(row.id)).map((row) => row.id),
              });
            }
            void client.invalidateQueries({
              queryKey: ["assess-cycle"],
              predicate: ({ queryKey }) => queryKey[1] === result.place.year &&
                (queryKey[2] === result.place.unitId || queryKey[2] === "") &&
                (queryKey[2] !== result.place.unitId || queryKey[3] !== "" ||
                  queryKey[4] !== (saved?.kind === "unscheduled" ? saved.id : "")),
              refetchType: "none",
            });
            void client.invalidateQueries({ queryKey: ["processes"] });
            void client.invalidateQueries({ queryKey: ["process"] });
            setQuery("");
            scrollToComposition.current = true;
            setCatalog(null);
            toast.success("Состав сохранён");
          }}
        />
      ) : null}
      {launch && registry ? (
        <LaunchDialog
          data={data}
          kind={launch}
          registryId={registry.id}
          onClose={() => setLaunch(null)}
          onApply={(result) => { if (apply(result)) { setLaunch(null); toast.success("Задание выдано"); } return result; }}
        />
      ) : null}
    </div>
  );
}

function TaskList({ year, tasks, current, onOpen }: { year: number; tasks: CycleTask[]; current?: string; onOpen: (id: string) => void }) {
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-labelledby="assess-tasks">
      <h2 id="assess-tasks" className="text-xl">Мои задания</h2>
      {tasks.length === 0 ? <p className="text-sm text-muted">За {year} год заданий нет</p> : null}
      {tasks.length > 0 ? (
        <TableWrap>
          <thead><tr><Th>Год</Th><Th>Тип</Th><Th>Область</Th><Th>Инициатор</Th><Th>Исполнитель</Th><Th>Срок</Th><Th>Статус</Th><Th>Прогресс</Th><Th>Действие</Th></tr></thead>
          <tbody>
            {tasks.map((task) => (
              <tr key={task.id} className={task.id === current ? "bg-accent-soft/60" : undefined}>
                <Td>{task.year}</Td>
                <Td>{KIND[task.kind]}</Td>
                <Td>{task.unitName || task.unitId}{task.scopeKind === "process" ? " · процесс" : ""}<span className="mt-1 block text-xs text-muted">{task.coverageText}</span></Td>
                <Td>{task.initiatorLabel}</Td>
                <Td>{task.executorLabel}{task.mine ? " · вы" : ""}</Td>
                <Td>{task.dueOn}{task.overdue ? <span className="mt-1 block text-xs">Просрочено</span> : null}</Td>
                <Td>{TASK[task.status]}</Td>
                <Td>{task.progress}</Td>
                <Td>{task.id === current ? "Открыто" : <Button variant="ghost" aria-label={`Открыть: ${KIND[task.kind]} · ${task.unitName || task.unitId} · ${task.executorLabel} · ${task.dueOn}`} onClick={() => onOpen(task.id)}>Открыть</Button>}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      ) : null}
    </section>
  );
}

function Composition({ data, units, canLaunch, headingRef, canReturnToAnnual, onCatalog, onOpenSaved, onOpenTask, onLaunch }: {
  data: CyclePlace;
  units: number;
  canLaunch: boolean;
  headingRef: React.Ref<HTMLHeadingElement>;
  canReturnToAnnual: boolean;
  onCatalog: (kind: ReviewKind, existing: boolean) => void;
  onOpenSaved: (id: string) => void;
  onOpenTask: (id: string) => void;
  onLaunch: (kind: ReviewKind) => void;
}) {
  const registry = data.registry;
  const kind = registry?.kind ?? "annual";
  const canIssue = canLaunch && data.canOrganize;
  const ownTask = data.tasks.find((task) => task.registryId === registry?.id &&
    task.mine && task.scopeKind === "unit" && (task.status === "issued" || task.status === "in_progress"));
  return (
    <header className="grid gap-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="assess-composition" ref={headingRef} className="text-xl">Состав реестра</h2>
          {registry ? <p className="text-sm text-muted">{KIND[kind]} состав · Объектов оценки: {units}</p> : (
            <p className="text-sm text-muted">{canReturnToAnnual ? "Выбранный состав недоступен" : "Состав реестра пока не сформирован"}</p>
          )}
        </div>
        <div className="flex flex-wrap items-start gap-x-5 gap-y-3">
          {canReturnToAnnual || data.canEdit ? (
            <div role="group" aria-label="Состав" className="grid gap-1">
              <p className="text-xs font-medium text-muted">Состав</p>
              <div className="flex flex-wrap items-center gap-2">
                {canReturnToAnnual ? <Button variant="secondary" onClick={() => onOpenSaved("")}>К годовому составу</Button> : null}
                {kind === "annual" && data.canEdit && !canReturnToAnnual ? (
                  <Button onClick={() => onCatalog("annual", Boolean(registry))}>{registry ? "Изменить годовой состав" : "Сформировать годовой реестр"}</Button>
                ) : null}
                {kind === "unscheduled" && data.canEdit ? <Button variant="secondary" onClick={() => onCatalog(kind, true)}>Изменить внеплановый состав</Button> : null}
              </div>
            </div>
          ) : null}
          {ownTask || canIssue ? (
            <div role="group" aria-label="Задание" className="grid gap-1">
              <p className="text-xs font-medium text-muted">Задание</p>
              <div className="flex flex-wrap items-center gap-2">
                {ownTask ? <Button variant="secondary" onClick={() => onOpenTask(ownTask.id)}>Открыть своё задание</Button> : null}
                {canIssue ? <Button variant="secondary" onClick={() => onLaunch(kind)}>Выдать задание</Button> : null}
              </div>
            </div>
          ) : null}
        </div>
      </div>
      {registry?.historicalResults ? <p className="text-sm text-muted">Исторических результатов: {registry.historicalResults}</p> : null}
      {data.unscheduled.length ? (
        <Field label="Состав">
          <SelectInput aria-label="Состав" value={kind === "unscheduled" ? registry?.id : ""} onChange={(event) => onOpenSaved(event.target.value)}>
            <option value="">Годовой состав</option>
            {data.unscheduled.map((item) => <option key={item.id} value={item.id}>Внеплановый состав {item.id} · Объектов оценки: {item.workUnits}</option>)}
          </SelectInput>
        </Field>
      ) : null}
    </header>
  );
}

type TableProps = {
  query: string;
  setQuery: (value: string) => void;
  openRows: string[];
  toggle: (id: string) => void;
  notes: Record<string, { conclusion: string; comment: string }>;
  setNotes: (value: Record<string, { conclusion: string; comment: string }>) => void;
  apply: (result: CycleMutation) => boolean;
  refreshPlace: () => void;
  unitName: string;
};

function AssessmentTable({ rows, task, canEdit = false, newRowIds, query, setQuery, openRows, toggle, notes, setNotes, apply, refreshPlace, unitName }: TableProps & {
  rows: CycleRow[];
  task?: CycleTask;
  canEdit?: boolean;
  newRowIds?: string[];
}) {
  const [visited, setVisited] = useState<string[]>(openRows);
  const needle = query.trim().toLowerCase();
  const matches = (row: CycleRow) => !needle || `${row.name} ${row.code} ${row.owner} ${row.parentName ?? ""} ${row.path}`.toLowerCase().includes(needle);
  const objects = assessmentRows(rows);
  const shown = objects.filter(matches);
  const visibleIndex = new Map<string, number>();
  shown.forEach((row, index) => visibleIndex.set(row.id, index));
  const [lit, setLit] = useState("");
  return (
    <section className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3" aria-label={task ? "Состав задания" : "Сохранённый состав"}>
      {task ? <h3 className="text-lg">Состав задания</h3> : null}
      <TextInput aria-label="Поиск по составу" value={query} placeholder="Название, код или путь" onChange={(event) => setQuery(event.target.value)} />
      <p className="text-sm text-muted">Показано {shown.length} из {objects.length} строк.</p>
      {!shown.length ? (
        objects.length ? (
          <div className="flex flex-wrap items-center gap-2">
            <p role="status" className="text-sm text-muted">Поиск не дал результатов</p>
            <Button variant="secondary" onClick={() => setQuery("")}>Сбросить поиск</Button>
          </div>
        ) : <EmptyState title="Состав пуст" body="Добавьте процессы или подпроцессы через каталог." />
      ) : null}
      <div hidden={!shown.length}>
        <div className="overflow-x-auto rounded-xl border border-line bg-surface" tabIndex={0} aria-label={task ? "Таблица задания" : "Таблица состава"}><table className="w-full min-w-[36rem] table-fixed border-collapse break-words text-left text-sm">
          <thead><tr><Th className="w-[36%]">Объект</Th><Th className="w-[26%]">Родительский процесс</Th><Th>Владелец</Th>{task ? <Th>Статус работы</Th> : null}</tr></thead>
          <tbody>
            {objects.map((row) => {
              const open = openRows.includes(row.id);
              const hidden = !matches(row);
              const added = newRowIds?.includes(row.id);
              const stripe = (visibleIndex.get(row.id) ?? 0) % 2 === 1;
              const excluded = row.inclusion === "excluded";
              const tone = added ? "bg-accent-soft/60" : open ? "bg-accent-soft/30" : excluded ? "bg-danger-soft" : stripe ? "bg-surface-muted/40" : "bg-surface";
              const hot = lit === row.id;
              function within(event: { relatedTarget: EventTarget | null }) {
                const next = event.relatedTarget;
                return next instanceof Element && next.closest(`[data-assess-row="${row.id}"]`) !== null;
              }
              return (
                <Fragment key={row.id}>
                  <tr
                    hidden={hidden}
                    data-assess-row={row.id}
                    className={`align-top ${open ? "border-b-0" : "border-b border-line-strong/60"} ${tone} ${hot ? "shadow-[inset_3px_0_0_0_var(--color-accent)]" : ""}`}
                    onMouseEnter={() => setLit(row.id)}
                    onMouseLeave={(event) => { if (!within(event)) setLit((current) => current === row.id ? "" : current); }}
                    onFocus={() => setLit(row.id)}
                    onBlur={(event) => { if (!within(event)) setLit((current) => current === row.id ? "" : current); }}
                  >
                    <Td className={open ? "border-l-2 border-accent" : undefined}>
                      <button type="button" aria-expanded={open} className="min-h-11 text-left font-medium hover:underline" onClick={() => {
                        if (!visited.includes(row.id)) setVisited([...visited, row.id]);
                        toggle(row.id);
                      }}><span aria-hidden="true">{open ? "▾" : "▸"} </span>{row.name}</button>
                      <p className="text-xs text-muted">{row.entityKind === "subprocess" ? "Подпроцесс" : "Процесс"}{row.code ? ` · ${row.code}` : ""}{row.path && row.entityKind === "subprocess" ? ` · ${row.path}` : ""}{added ? " · Добавлено" : ""}{excluded ? " · Исключена" : ""}</p>
                      {row.unitLinked && unitName ? <p className="text-xs text-muted">Связан с подразделением «{unitName}».</p> : null}
                    </Td>
                    <Td>{row.entityKind === "subprocess" ? row.path || row.parentName || "Не указан" : "—"}</Td>
                    <Td>{row.owner || "Не указан"}{!task && row.attention.length ? <p className="text-xs text-muted">{row.attention.join(". ")}</p> : null}</Td>
                    {task ? <Td>{row.inclusion === "excluded" ? "Исключена" : row.workUnit ? WORK[row.workState] : "—"}{row.attention.length ? <p className="text-xs text-muted">{row.attention.join(". ")}</p> : null}</Td> : null}
                  </tr>
                  {open || visited.includes(row.id) ? (
                    <WorkEditor hidden={hidden || !open} row={row} task={task} canEdit={canEdit} note={notes[row.id]} onNote={(draft) => setNotes({ ...notes, [row.id]: draft })} apply={apply} refreshPlace={refreshPlace} tone={tone} lit={hot} rowKey={row.id} onLit={() => setLit(row.id)} onDim={(event) => { if (!within(event)) setLit((current) => current === row.id ? "" : current); }} />
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </table></div>
      </div>
    </section>
  );
}

function WorkTable({ data, onBack, ...table }: TableProps & { data: CyclePlace; onBack: () => void }) {
  const task = data.task!;
  const { apply } = table;
  const [due, setDue] = useState(task.card.dueOn);
  const [reason, setReason] = useState("");
  return (
    <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
      <Panel className="grid gap-2">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl">Задание · {KIND[task.card.kind]} · {task.card.year}</h2>
            <p className="text-sm">{task.card.unitName}. {task.card.coverageText}. Инициатор: {task.card.initiatorLabel}. Исполнитель: {task.card.executorLabel}. Срок {task.card.dueOn}. Статус: {TASK[task.card.status]}{task.card.overdue ? ", просрочено" : ""}.</p>
            <p className="text-sm text-muted">{task.card.reason}</p>
          </div>
          <Button variant="secondary" onClick={onBack}>К составу реестра</Button>
        </div>
        <p className="text-sm">Объектов оценки: {task.workUnits}. Прогресс задания: {task.card.progress}.</p>
        {task.card.priorTaskId ? <p className="text-sm">Продолжение задания {task.card.priorTaskId}. Прежний результат не изменён.</p> : null}
        {task.card.percent === null && task.card.status !== "cancelled" ? <p className="text-sm">Действующих строк нет. Задание не считается выполненным на 100%. Его можно отменить.</p> : null}
      </Panel>
      <AssessmentTable {...table} rows={task.rows} task={task.card} canEdit={data.canEdit && (data.canOrganize || task.card.mine)} />
      {data.canEdit && (data.canOrganize || task.card.mine) && task.card.status !== "completed" && task.card.status !== "cancelled" ? (
        <Panel className="grid gap-3 sm:grid-cols-2">
          <Field label="Новый срок"><TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} /></Field>
          <Field label="Основание"><TextInput value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
          <div className="flex flex-wrap gap-2 sm:col-span-2">
            <Button variant="secondary" onClick={() => void changeTaskDue({ data: { taskId: task.card.id, dueOn: due, reason, version: task.card.version } }).then((result) => { if (apply(result)) toast.success("Срок изменён, год учёта тот же"); }).catch((error) => toast.error(messageOf(error)))}>Изменить срок</Button>
            <Button variant="ghost" onClick={() => void cancelReviewTask({ data: { taskId: task.card.id, reason, version: task.card.version } }).then((result) => { if (apply(result)) toast.success("Задание отменено, история сохранена"); }).catch((error) => toast.error(messageOf(error)))}>Отменить задание</Button>
          </div>
        </Panel>
      ) : null}
      {data.canEdit && data.canOrganize && task.card.status === "completed" ? (
        <FollowUp task={task.card} apply={apply} />
      ) : null}
    </div>
  );
}

function RegistryAttach({ kind, processId, subprocessId, taken, risks, onChanged }: {
  kind: "risk" | "control";
  processId: string;
  subprocessId: string;
  taken: string[];
  risks: { id: string; name: string }[];
  onChanged: () => Promise<void> | void;
}) {
  const access = useAuthedQuery(["access"], () => getAccess());
  const mayEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const [mode, setMode] = useState<null | "link" | "create">(null);
  const [query, setQuery] = useState("");
  const [riskId, setRiskId] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const noun = kind === "risk" ? "риск" : "контроль";
  const catalog = useAuthedQuery(["risks", "assess-attach"], () => listRisks({ data: { q: "", levelAfter: "", riskType: "", status: "", mine: false } }), mayEdit && mode === "link" && kind === "risk");
  const controls = useAuthedQuery(["controls", "assess-attach"], () => listControls(), mayEdit && mode === "link" && kind === "control");
  useEffect(() => {
    if (kind !== "control") return;
    if (risks.length === 1) setRiskId(risks[0].id);
    else if (riskId && !risks.some((item) => item.id === riskId)) setRiskId("");
  }, [kind, risks, riskId]);
  if (!mayEdit) return null;
  if (kind === "control" && risks.length === 0) {
    return <p className="text-sm">Контроль связывается через риск этого объекта, а не напрямую с процессом. Сначала добавьте риск в блоке выше.</p>;
  }
  const chosen = risks.find((item) => item.id === riskId) ?? null;
  const takenSet = new Set(taken);
  const options = (kind === "risk" ? catalog.data ?? [] : controls.data ?? []).filter((item) => !takenSet.has(item.id));
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const shown = options.filter((item) => words.every((word) => `${item.id} ${item.name}`.toLowerCase().includes(word))).slice(0, 30);
  const loading = (kind === "risk" ? catalog : controls).isPending;
  const failed = (kind === "risk" ? catalog : controls).isError;

  async function finish(work: () => Promise<void>, success: string) {
    if (busy) return;
    setBusy(true);
    setError("");
    try {
      await work();
      setMode(null);
      setQuery("");
      await onChanged();
      toast.success(success);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-2">
      {kind === "control" && risks.length === 1 ? <p className="text-sm">Контроль связывается через риск «{risks[0].name}». Прямой связи с процессом не создаётся.</p> : null}
      {kind === "control" && risks.length > 1 ? (
        <Field label="Риск">
          <SelectInput aria-label="Риск для связи контроля" value={riskId} onChange={(event) => setRiskId(event.target.value)}>
            <option value="">Выберите риск</option>
            {risks.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectInput>
        </Field>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy || (kind === "control" && !chosen)} onClick={() => { setError(""); setMode(mode === "link" ? null : "link"); }}>Связать существующий</Button>
        <Button variant="secondary" disabled={busy || (kind === "control" && !chosen)} onClick={() => { setError(""); setMode(mode === "create" ? null : "create"); }}>Создать новый</Button>
      </div>
      {error ? <ErrorNote message={error} /> : null}
      {mode === "link" ? (
        <div className="grid gap-2 rounded-sm border border-line bg-surface p-3">
          <TextInput aria-label={`Поиск: ${noun}`} value={query} placeholder="Код или название. Пустой запрос показывает список." onChange={(event) => setQuery(event.target.value)} />
          {loading ? <p className="text-sm text-muted">Загружаем реестр…</p> : null}
          {failed ? <ErrorNote message="Реестр не загрузился" onRetry={() => { if (kind === "risk") void catalog.refetch(); else void controls.refetch(); }} /> : null}
          <ul className="grid max-h-48 overflow-auto">
            {shown.map((item) => (
              <li key={item.id}>
                <button type="button" className="flex min-h-11 w-full items-center px-2 text-left text-sm hover:bg-accent-soft" disabled={busy} onClick={() => void finish(async () => {
                  if (kind === "risk") await linkRiskProcess({ data: { riskId: item.id, processId, subprocessId } });
                  else if (chosen) await linkControlToRisk({ data: { controlId: item.id, riskId: chosen.id, name: item.name, description: "", controlType: "", frequency: "", executor: "", source: "", comment: "" } });
                }, kind === "risk" ? "Риск связан с объектом" : "Контроль связан с риском")}>
                  {item.id} · {item.name}
                </button>
              </li>
            ))}
            {!loading && !failed && shown.length === 0 ? <li className="px-2 py-2 text-sm text-muted">Нет подходящих записей</li> : null}
          </ul>
        </div>
      ) : null}
      {mode === "create" && kind === "risk" ? (
        <Modal wide open title="Новый риск" onClose={() => setMode(null)}>
          <RiskEditor id={null} mode="modal" initialProcessId={processId} initialSubprocessId={subprocessId} onSaved={async () => { setMode(null); await onChanged(); }} />
        </Modal>
      ) : null}
      {mode === "create" && kind === "control" && chosen ? (
        <Modal wide open title="Новый контроль" onClose={() => setMode(null)}>
          <ControlEditor id={null} mode="modal" initialRisk={chosen} onSaved={async () => { setMode(null); await onChanged(); }} />
        </Modal>
      ) : null}
    </div>
  );
}

function UnlinkButton({ show, shared, busy, onClick }: { show: boolean; shared: boolean; busy: boolean; onClick: () => void }) {
  if (show) return <button type="button" className="shrink-0 text-sm font-medium text-danger" disabled={busy} onClick={onClick}>Отвязать</button>;
  if (shared) return <span className="text-sm text-muted">Через риск другого объекта — здесь не снимается</span>;
  return null;
}

function riskDetachText(name: string) {
  return `Снять связь риска «${name}» с этим объектом? Карточка риска останется, связи с другими объектами не изменятся.`;
}

function controlDetachText(name: string, riskNames: string[], direct: boolean) {
  const risks = [...new Set(riskNames.filter(Boolean))];
  const quoted = risks.map((item) => `«${item}»`).join(", ");
  if (direct && risks.length === 0) return `Снять прямую связь контроля «${name}» с этим объектом? Связи с рисками не изменятся, карточка контроля останется.`;
  const via = risks.length === 1 ? `связь с риском ${quoted}` : `связи с рисками ${quoted}`;
  const what = [direct ? "прямую связь с этим объектом" : "", risks.length ? via : ""].filter(Boolean).join(" и ");
  return `Снять ${what} у контроля «${name}»? Карточка контроля останется.`;
}

function kriDetachText(name: string, riskNames: string[]) {
  const risks = [...new Set(riskNames.filter(Boolean))];
  const quoted = risks.map((item) => `«${item}»`).join(", ");
  if (risks.length > 1) return `Снять связи индикатора «${name}» с рисками ${quoted}? Карточка индикатора останется.`;
  return `Снять связь индикатора «${name}» с риском ${quoted || "этого объекта"}? Карточка индикатора останется.`;
}

function WorkEditor({ row, task, canEdit, note, onNote, apply, refreshPlace, hidden, tone, lit, rowKey, onLit, onDim }: {
  hidden: boolean;
  row: CycleRow;
  task?: CycleTask;
  canEdit: boolean;
  note?: { conclusion: string; comment: string };
  onNote: (draft: { conclusion: string; comment: string }) => void;
  apply: (result: CycleMutation) => boolean;
  refreshPlace: () => void;
  tone: string;
  lit: boolean;
  rowKey: string;
  onLit: () => void;
  onDim: (event: { relatedTarget: EventTarget | null }) => void;
}) {
  const detail = useAuthedQuery(["assess-work", row.id, !task], () => loadWorkDetail({ data: { rowId: row.id, composition: !task } }), !hidden);
  const access = useAuthedQuery(["access"], () => getAccess());
  const mayEditLinks = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const draft = note ?? { conclusion: row.conclusion, comment: row.comment };
  const unsaved = draft.conclusion !== row.conclusion || draft.comment !== row.comment;
  const [reason, setReason] = useState("");
  const [resultError, setResultError] = useState("");
  const [resultPending, setResultPending] = useState(false);
  const [detaching, setDetaching] = useState("");
  const closed = task?.status === "completed" || task?.status === "cancelled" || row.workState === "completed" || row.inclusion === "excluded";
  async function run(work: () => Promise<CycleMutation>, success: string, saved = false) {
    if (resultPending) return;
    setResultPending(true);
    setResultError("");
    try {
      const result = await work();
      if (!apply(result)) {
        if (!result.ok) setResultError(result.message);
        return;
      }
      void detail.refetch();
      const fresh = result.place?.task?.rows.find((item) => item.id === row.id);
      const next = nextWorkDraft(draft, row, fresh, saved);
      if (next.conclusion !== draft.conclusion || next.comment !== draft.comment) onNote(next);
      toast.success(success);
    } catch (error) {
      setResultError(messageOf(error));
    } finally {
      setResultPending(false);
    }
  }
  async function detach(key: string, work: () => Promise<{ keptShared?: boolean } | void>, success: string) {
    if (detaching) return;
    setDetaching(key);
    try {
      const result = await work();
      await detail.refetch();
      refreshPlace();
      toast.success(result?.keptShared ? "Снята связь с этим объектом. Связь через риск другого объекта оставлена." : success);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setDetaching("");
    }
  }
  const canDetach = row.sourceState === "active" && !closed && canEdit && mayEditLinks;
  return (
    <tr hidden={hidden} data-assess-row={rowKey} className={`${tone} ${lit ? "shadow-[inset_3px_0_0_0_var(--color-accent)]" : ""}`} onMouseEnter={onLit} onMouseLeave={onDim} onFocus={onLit} onBlur={onDim}>
      <td colSpan={task ? 4 : 3} className="border-b border-line-strong/60 p-0">
        <div className="grid gap-3 border-l-2 border-accent px-3 py-3">
          {detail.isPending ? <p className="text-sm text-muted">Загружаем периметр…</p> : null}
          {detail.isError ? <ErrorNote message={messageOf(detail.error)} onRetry={() => detail.refetch()} /> : null}
          {detail.data ? (
            <div className="grid gap-2 text-sm">
              {row.sourceState === "active" ? (
                row.entityKind === "process"
                  ? <ProcessEditor id={row.entityId} stay inline inlineCode={row.code} readOnly={closed} />
                  : <InlineSubprocessEditor processId={row.parentProcessId} id={row.entityId} code={row.code} readOnly={closed} />
              ) : <p>Источник {row.sourceState === "archived" ? "в архиве" : "недоступен"}. {detail.data.description}</p>}
              <p className="font-medium">Риски</p>
              {!detail.data.visibility.risks ? <p>Раздел недоступен для вашей роли.</p> : detail.data.risks.length === 0 ? <p>Нет связанных рисков.</p> : (
                <ul className="grid gap-1">{detail.data.risks.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span><Link data-card-navigation="related" to="/risks/$id" params={{ id: item.id }} className="underline underline-offset-2">{item.name}</Link> · {item.levelBefore || "—"} → {item.levelAfter || "—"}</span>
                    <UnlinkButton show={canDetach && item.canUnlink} shared={item.shared} busy={Boolean(detaching)} onClick={() => { if (!window.confirm(riskDetachText(item.name))) return; void detach(`risk:${item.id}`, () => detachWorkLink({ data: { rowId: row.id, composition: !task, kind: "risk", objectId: item.id } }), "Связь риска снята. Карточка осталась."); }} />
                  </li>
                ))}</ul>
              )}
              {detail.data.visibility.risks && row.sourceState === "active" && !closed && canEdit ? (
                <RegistryAttach kind="risk" processId={row.entityKind === "process" ? row.entityId : row.parentProcessId} subprocessId={row.entityKind === "subprocess" ? row.entityId : ""} taken={detail.data.risks.map((item) => item.id)} risks={detail.data.risks} onChanged={async () => { await detail.refetch(); refreshPlace(); }} />
              ) : null}
              <p className="font-medium">Контроли</p>
              {!detail.data.visibility.controls ? <p>Раздел недоступен для вашей роли.</p> : detail.data.controls.length === 0 ? <p>Нет связанных контролей.</p> : (
                <ul className="grid gap-1">{detail.data.controls.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span><Link data-card-navigation="related" to="/controls/$id" params={{ id: item.id }} className="underline underline-offset-2">{item.name}</Link></span>
                    <UnlinkButton show={canDetach && item.canUnlink} shared={item.shared} busy={Boolean(detaching)} onClick={() => { if (!window.confirm(controlDetachText(item.name, item.riskLinks.map((link) => link.riskName), item.processLinkIds.length > 0))) return; void detach(`control:${item.id}`, () => detachWorkLink({ data: { rowId: row.id, composition: !task, kind: "control", objectId: item.id } }), "Связь контроля снята. Карточка осталась."); }} />
                  </li>
                ))}</ul>
              )}
              {detail.data.visibility.controls && row.sourceState === "active" && !closed && canEdit ? (
                <RegistryAttach kind="control" processId={row.entityKind === "process" ? row.entityId : row.parentProcessId} subprocessId={row.entityKind === "subprocess" ? row.entityId : ""} taken={detail.data.controls.map((item) => item.id)} risks={detail.data.risks} onChanged={async () => { await detail.refetch(); refreshPlace(); }} />
              ) : null}
              {detail.data.kris.length ? <div>
                <p className="font-medium">Индикаторы риска</p>
                <ul className="grid gap-1">{detail.data.kris.map((item) => (
                  <li key={item.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span><Link data-card-navigation="related" to="/kri" search={{ card: item.id }} className="underline underline-offset-2">{item.name}</Link></span>
                    <UnlinkButton show={canDetach && item.canUnlink} shared={item.shared} busy={Boolean(detaching)} onClick={() => { if (!window.confirm(kriDetachText(item.name, item.links.map((link) => link.riskName)))) return; void detach(`kri:${item.id}`, () => detachWorkLink({ data: { rowId: row.id, composition: !task, kind: "kri", objectId: item.id } }), "Связь индикатора снята. Карточка осталась."); }} />
                  </li>
                ))}</ul>
              </div> : null}
              <p className="font-medium">Ресурсы</p>
              {!detail.data.visibility.assets ? <p>Раздел недоступен для вашей роли.</p> : detail.data.systems.length + detail.data.outsource.length === 0 ? <p>Нет связанных ресурсов.</p> : (
                <ul className="grid gap-1">{[...detail.data.systems.map((item) => ({ ...item, type: "ИТ-система", kind: "it" as const })), ...detail.data.outsource.map((item) => ({ ...item, type: "Аутсорсинг", kind: "os" as const }))].map((item) => (
                  <li key={`${item.kind}:${item.id}`} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
                    <span><Link data-card-navigation="related" to="/assets" search={{ card: `${item.kind}:${item.id}` }} className="underline underline-offset-2">{item.name}</Link> · {item.type}</span>
                    <UnlinkButton show={canDetach && item.canUnlink} shared={item.shared} busy={Boolean(detaching)} onClick={() => { if (!window.confirm(`Снять связь «${item.name}» с этим объектом? Карточка ресурса останется.`)) return; void detach(`${item.kind}:${item.id}`, () => detachWorkLink({ data: { rowId: row.id, composition: !task, kind: item.kind, objectId: item.id } }), "Связь ресурса снята. Карточка осталась."); }} />
                  </li>
                ))}</ul>
              )}
              {detail.data.levelChanges.map((item) => <p key={item.id}>После завершения уровень «{item.name}» изменился: было {item.was}, сейчас {item.now}. Снимок не переписан.</p>)}
              {detail.data.currentHidden ? <p>Текущие карточки недоступны. Подтверждённый снимок сохранён.</p> : null}
              {detail.data.result?.status === "completed" ? <p>Показаны значения на момент завершения, а не сегодняшние карточки.</p> : null}
              {task && detail.data.otherTasks.length ? <p>Другие задания этого процесса в {task.year} году: {detail.data.otherTasks.map((item) => `${KIND[item.kind]} ${item.status} до ${item.dueOn}`).join("; ")}. Их результат этот экран не меняет.</p> : null}
              {detail.data.history.length ? (
                <div>
                  <p className="font-medium">История строки</p>
                  <ul className="grid gap-1">{detail.data.history.map((item, index) => <li key={`${item.createdAt}-${index}`}>{item.actorLabel}: {item.kind}{item.reason ? ` — ${item.reason}` : ""}</li>)}</ul>
                </div>
              ) : null}
              {row.sourceState === "active" ? <p><Link data-card-navigation="related" to="/processes/$id" params={{ id: row.entityKind === "process" ? row.entityId : row.parentProcessId }} search={{ sub: row.entityKind === "subprocess" ? row.entityId : undefined }} className="underline underline-offset-2">Открыть полную карточку процесса</Link></p> : null}
            </div>
          ) : null}
          {task && row.workUnit ? <fieldset disabled={resultPending} className="grid min-w-0 gap-3">
          {resultError ? <ErrorNote message={resultError} /> : null}
          {!canEdit || closed ? <p className="text-sm text-muted">Результат доступен только для чтения.</p> : null}
          <Field label="Вывод"><TextArea value={draft.conclusion} disabled={!canEdit || closed} onChange={(event) => onNote({ ...draft, conclusion: event.target.value })} /></Field>
          <Field label="Комментарий"><TextArea value={draft.comment} disabled={!canEdit || closed} onChange={(event) => onNote({ ...draft, comment: event.target.value })} /></Field>
          {canEdit && !closed ? (
            <div className="flex flex-wrap gap-2">
              {row.workState === "not_started" ? <Button variant="secondary" onClick={() => void run(() => startWorkRow({ data: { rowId: row.id, rowVersion: row.version } }), "Строка в работе")}>Начать</Button> : null}
              <Button variant="secondary" onClick={() => void run(() => saveWorkDraft({ data: { rowId: row.id, conclusion: draft.conclusion, comment: draft.comment, rowVersion: row.version } }), "Результат сохранён", true)}>Сохранить результат самооценки</Button>
              <Button onClick={() => { if (unsaved) { setResultError("Сначала сохраните результат самооценки."); return; } void run(() => completeWorkRow({ data: { rowId: row.id, rowVersion: row.version } }), "Строка завершена"); }}>Завершить строку</Button>
            </div>
          ) : null}
          {canEdit && task.status !== "completed" && task.status !== "cancelled" ? (
            <div className="flex flex-wrap items-end gap-2">
              {row.workState !== "not_started" ? <Field label="Основание исключения"><TextInput value={reason} onChange={(event) => setReason(event.target.value)} /></Field> : null}
              <Button variant="ghost" onClick={() => void run(() => excludeWorkRow({ data: { rowId: row.id, reason, rowVersion: row.version } }), "Строка исключена, результат сохранён")}>Исключить из задания</Button>
            </div>
          ) : null}
          </fieldset> : null}
        </div>
      </td>
    </tr>
  );
}

function FollowUp({ task, apply }: { task: CycleTask; apply: (result: CycleMutation) => boolean }) {
  const [reason, setReason] = useState("");
  const [due, setDue] = useState("");
  const [requestId] = useState(() => crypto.randomUUID());
  return (
    <Panel className="grid gap-3">
      <h2 className="text-xl">Новый пересмотр</h2>
      <p className="text-sm">Завершённое задание остаётся только для чтения. Новая работа ссылается на него и не меняет старый снимок.</p>
      <Field label="Основание"><TextInput value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
      <Field label="Срок"><TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} /></Field>
      <Button variant="secondary" onClick={() => void openFollowUp({ data: { taskId: task.id, reviewKind: "unscheduled", reason, dueOn: due, executorId: task.executorId, clientRequestId: requestId } }).then((result) => { if (apply(result)) toast.success("Открыта новая внеплановая работа"); }).catch((error) => toast.error(messageOf(error)))}>Открыть внеплановый пересмотр</Button>
    </Panel>
  );
}

function hitKey(hit: Hit) {
  return `${hit.kind}:${hit.id}`;
}

function compositionHits(rows: CycleRow[]): Hit[] {
  return rows.filter((row) => row.inclusion === "active" && (row.entityKind === "subprocess" || row.workUnit)).map((row) => ({
    workUnit: true, kind: row.entityKind, id: row.entityId, parentId: row.entityKind === "subprocess" ? row.parentProcessId : "",
    name: row.name, code: row.code, path: row.path, owner: row.owner, relation: "none",
  }));
}

function CatalogDialog({ unitId, unitName, year, kind, registryId, expectedVersion, savedRows, seed, excluded, onClose, onApply }: {
  unitId: string;
  unitName: string;
  year: number;
  kind: ReviewKind;
  registryId: string;
  expectedVersion: number;
  savedRows: CycleRow[];
  seed: Hit[];
  excluded: CycleRow[];
  onClose: () => void;
  onApply: (result: CycleMutation, previousIds: ReadonlySet<string>) => void;
}) {
  const [scope, setScope] = useState<"unit" | "org">("unit");
  const [query, setQuery] = useState("");
  const [hits, setHits] = useState<Hit[] | null>(null);
  const [blocked, setBlocked] = useState("");
  const [picked, setPicked] = useState<Hit[]>(seed);
  const [version, setVersion] = useState(expectedVersion);
  const [baseline, setBaseline] = useState(seed);
  const [savedExclusions, setSavedExclusions] = useState(excluded);
  const [conflict, setConflict] = useState<CycleRegistry | null>(null);
  const [error, setError] = useState("");
  const [creating, setCreating] = useState(false);
  const [include, setInclude] = useState(true);
  const [pending, setPending] = useState(false);
  const [branches, setBranches] = useState<Record<string, CompositionBranch>>({});
  const [checked, setChecked] = useState<string[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [catalogReload, setCatalogReload] = useState(0);
  const [saved, setSaved] = useState(savedRows);
  const before = new Set(baseline.map(hitKey));
  const selected = new Set(picked.map(hitKey));
  const removed = baseline.filter((hit) => !selected.has(hitKey(hit)));
  const dirty = removed.length > 0 || picked.some((hit) => !before.has(hitKey(hit)));
  const parentNames = new Map([
    ...saved.filter((row) => row.entityKind === "process").map((row) => [row.entityId, row.name] as const),
    ...(hits ?? []).filter((hit) => hit.kind === "process").map((hit) => [hit.id, hit.name] as const),
    ...picked.filter((hit) => hit.kind === "process").map((hit) => [hit.id, hit.name] as const),
  ]);
  useLeaveGuard(dirty);

  useEffect(() => {
    let live = true;
    const handle = window.setTimeout(() => {
      void searchAssess({ data: { scope, unitId, q: query, limit: 2000 } })
        .then((data) => { if (live) { setHits(data.hits as Hit[]); setBlocked(data.blocked || ""); setTruncated(data.truncated); } })
        .catch((caught) => { if (live) setError(messageOf(caught)); });
    }, 200);
    return () => { live = false; window.clearTimeout(handle); };
  }, [scope, unitId, query, catalogReload]);
  const tree = hits ? groupCatalogHits(hits) : { branches: [], loose: [] };
  async function toggleChild(hit: Hit) {
    if (pending) return;
    const selected = picked.some((item) => hitKey(item) === hitKey(hit));
    const parentSelected = picked.some((item) => item.kind === "process" && item.id === hit.parentId);
    if (!selected && parentSelected && !checked.includes(hit.parentId)) {
      setPending(true);
      setError("");
      try {
        const branch = await loadCompositionBranch({ data: { unitId, processId: hit.parentId } });
        if (!branch.children.some((item) => item.id === hit.id)) throw new Error("Подпроцесс больше недоступен");
        setBranches((current) => ({ ...current, [hit.parentId]: branch }));
        setChecked((current) => [...current, hit.parentId]);
      } catch (caught) {
        setError(messageOf(caught));
        return;
      } finally {
        setPending(false);
      }
    }
    setPicked((current) => selected
      ? current.filter((item) => hitKey(item) !== hitKey(hit))
      : [...current, { ...hit, workUnit: true }]);
  }

  function stateOf(process: Hit) {
    const processSelected = selected.has(hitKey(process));
    const pickedChildren = picked.some((item) => item.parentId === process.id);
    const branch = branches[process.id];
    if (branch) {
      const missing = branch.children.some((item) => !selected.has(`subprocess:${item.id}`));
      if (processSelected && !missing) return "full";
      if (processSelected || pickedChildren) return "partial";
      return "none";
    }
    if (!processSelected) return pickedChildren ? "partial" : "none";
    if (!pickedChildren) return "partial";
    const missing = savedExclusions.some((row) => row.entityKind === "subprocess" && row.parentProcessId === process.id && !selected.has(`subprocess:${row.entityId}`));
    return missing ? "partial" : "full";
  }

  function toggle(process: Hit) {
    if (pending) return;
    setPicked((current) => current.some((item) => hitKey(item) === hitKey(process))
      ? current.filter((item) => hitKey(item) !== hitKey(process))
      : [...current, { ...process, workUnit: true }]);
  }

  function keepProcessOnly(process: Hit) {
    if (!window.confirm(`Оставить в черновике только «${process.name}» и убрать его подпроцессы?`)) return;
    setPicked((current) => current.filter((item) => item.parentId !== process.id));
  }

  async function toggleBranch(process: Hit) {
    await inspectBranch(process, stateOf(process) === "full" ? "remove" : "select");
  }

  async function inspectBranch(process: Hit, action: "select" | "remove" | "inspect") {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      if (action === "remove") {
        setPicked((current) => current.filter((item) => hitKey(item) !== hitKey(process) && item.parentId !== process.id));
        setChecked((current) => current.filter((id) => id !== process.id));
        return;
      }
      const branch = await loadCompositionBranch({ data: { unitId, processId: process.id } });
      setBranches((current) => ({ ...current, [process.id]: branch }));
      if (action === "inspect") return;
      const children = new Set(branch.children.map((child) => child.id));
      setPicked((current) => [
        ...current.filter((item) => item.kind === "process" ? item.id !== process.id : !children.has(item.id)),
        { ...process, workUnit: true },
        ...branch.children.map((item): Hit => ({ ...item, kind: "subprocess", relation: "context", workUnit: true })),
      ]);
      setChecked((current) => current.includes(process.id) ? current : [...current, process.id]);
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  }

  async function save() {
    if (pending) return;
    setPending(true);
    setError("");
    try {
      const items: CompositionItem[] = picked.map(({ kind, id }) => ({ kind, id, workUnit: true }));
      const result = await saveProcessComposition({ data: {
        year, unitId, reviewKind: kind, registryId, expectedVersion: version, items,
        branches: checked.map((id) => ({ processId: id, childIds: branches[id].children.map((item) => item.id) })),
      } });
      if (!result.ok) {
        setError(result.message);
        if (result.conflict) setConflict(result.place?.registry ?? null);
      } else onApply(result, new Set(saved.filter((row) => row.inclusion === "active").map((row) => row.id)));
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setPending(false);
    }
  }

  function rebase(latest: CycleRegistry) {
    const fresh = compositionHits(latest.rows);
    const next = new Map(fresh.map((hit) => [hitKey(hit), hit]));
    for (const hit of removed) next.delete(hitKey(hit));
    for (const hit of picked) {
      if (!before.has(hitKey(hit))) next.set(hitKey(hit), hit);
    }
    const removedProcesses = new Set(removed.filter((hit) => hit.kind === "process").map((hit) => hit.id));
    for (const [key, hit] of next.entries()) {
      if (removedProcesses.has(hit.parentId)) next.delete(key);
    }
    setPicked([...next.values()]);
    setBaseline(fresh);
    setSaved(latest.rows);
    setSavedExclusions(latest.rows.filter((row) => row.inclusion === "excluded"));
    setVersion(latest.version);
    setConflict(null);
    setError("");
  }

  function childOption(child: Hit) {
    const selection = selected.has(hitKey(child));
    return (
      <div key={child.id} className="flex flex-wrap items-center gap-x-4 pl-5">
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" disabled={pending} checked={selection} onChange={() => void toggleChild(child)} />{child.name}
        </label>
      </div>
    );
  }
  return (
    <Modal wide open title={kind === "annual" ? "Годовой состав процессов" : "Внеплановый состав"} onClose={() => { if (!pending && confirmDiscard(dirty)) onClose(); }}>
      <div className="grid gap-3">
        <p className="text-sm">Выберите процессы и подпроцессы. При сохранении они связываются с подразделением для будущих циклов.</p>
        <p className="text-sm text-muted">Подразделение: {unitName}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant={scope === "unit" ? "primary" : "secondary"} onClick={() => setScope("unit")}>Подразделение</Button>
          <Button variant={scope === "org" ? "primary" : "secondary"} onClick={() => setScope("org")}>Организация</Button>
        </div>
        <TextInput aria-label="Поиск в каталоге" value={query} placeholder="Название, код или путь" onChange={(event) => setQuery(event.target.value)} />
        <Button variant="secondary" onClick={() => setCreating(true)}>Создать процесс «{query || "без названия"}»</Button>
        {creating ? (
          <div className="grid gap-2">
            <label className="flex gap-2 text-sm"><input type="checkbox" checked={include} onChange={(event) => setInclude(event.target.checked)} />Добавить созданный процесс в черновик</label>
            <ProcessEditor id={null} stay initialName={query} onCreated={async (id) => {
              setCreating(false);
              setCatalogReload((value) => value + 1);
              if (include) await inspectBranch({ kind: "process", id, parentId: "", name: query || id, code: "", owner: "", path: query || id, relation: "none" }, "select");
            }} />
          </div>
        ) : null}
        {error ? <ErrorNote message={error} /> : null}
        {conflict ? <Button variant="secondary" onClick={() => rebase(conflict)}>Обновить версию и сохранить мой выбор в черновике</Button> : null}
        {hits === null && !error ? <p className="text-sm text-muted">Загружаем каталог…</p> : null}
        {blocked === "no-unit" ? <p className="text-sm">Каталог этого подразделения закрыт: нет членства и нет права службы рисков.</p> : null}
        {hits && !blocked && tree.branches.length + tree.loose.length === 0 ? <p className="text-sm text-muted">В этой области каталога ничего нет.</p> : null}
        <ul className="grid max-h-80 gap-1 overflow-auto">
          {tree.branches.map(({ process, children }) => {
            const state = stateOf(process);
            const current = branches[process.id];
            const visibleChildren = new Map(children.map((child) => [child.id, child]));
            for (const child of current?.children ?? []) {
              visibleChildren.set(child.id, { ...child, kind: "subprocess", relation: "context" });
            }
            const additions = current?.children.filter((item) => !selected.has(`subprocess:${item.id}`)).length;
            const processOnly = selected.has(hitKey(process)) && !picked.some((item) => item.parentId === process.id);
            const knownEmpty = current ? current.children.length === 0 : children.length === 0 && !truncated;
            const hasChildren = !knownEmpty;
            return (
              <li key={process.id}>
                <div className="flex flex-wrap items-center gap-x-3">
                  <label className="flex min-h-11 items-center gap-2 text-sm font-medium">
                    <input type="checkbox" disabled={pending} checked={state === "full"} ref={(node) => { if (node) node.indeterminate = state === "partial"; }}
                      onChange={() => void toggleBranch(process)} />
                    {process.name}
                  </label>
                  <span className="text-xs text-muted">{relationText(process.relation, unitName)}</span>
                  {!selected.has(hitKey(process)) && hasChildren ? (
                    <Button variant="ghost" disabled={pending} onClick={() => toggle(process)}>Без подпроцессов</Button>
                  ) : null}
                  {processOnly ? (
                    <>
                      {hasChildren ? <Button variant="ghost" disabled={pending} onClick={() => void inspectBranch(process, "select")}>Добавить подпроцессы</Button> : null}
                      <Button variant="ghost" disabled={pending} onClick={() => toggle(process)}>Снять выбор</Button>
                    </>
                  ) : null}
                  {selected.has(hitKey(process)) && !processOnly ? <>
                    <Button variant="ghost" disabled={pending} onClick={() => void inspectBranch(process, "inspect")}>Проверить периметр</Button>
                    <Button variant="ghost" disabled={pending} onClick={() => keepProcessOnly(process)}>Оставить только процесс</Button>
                    {state === "partial" ? <Button variant="ghost" disabled={pending} onClick={() => void inspectBranch(process, "remove")}>Снять всю ветку</Button> : null}
                  </> : null}
                </div>
                {current ? <p className="pl-5 text-xs text-muted">В каталоге {current.children.length} доступных подпроцессов. В архиве: {current.archived}. Вне выбора: {additions}.</p> : null}
                {Array.from(visibleChildren.values(), childOption)}
              </li>
            );
          })}
          {tree.loose.map((group) => (
            <li key={group.parentId || "loose"}>
              <p className="px-1 pt-2 text-xs text-muted">Подпроцессы «{group.label}»</p>
              {group.children.map(childOption)}
            </li>
          ))}
        </ul>
        {truncated ? <p className="text-xs text-muted">Выдача ограничена. Уточните поиск. Выбор ветки проверяет все её подпроцессы.</p> : null}
        <section className="grid gap-2" aria-labelledby="assess-catalog-preview">
          <h3 id="assess-catalog-preview" className="font-medium">Будущий состав</h3>
          <p className="text-sm text-muted" role="status">
            Объектов оценки: {picked.length}
            {dirty ? " · Есть несохранённые изменения" : ""}
          </p>
          {picked.length || removed.length ? (
            <div className="max-h-56 overflow-auto rounded-xl border border-line" tabIndex={0} aria-label="Таблица будущего состава">
              <table className="w-full min-w-[28rem] table-fixed break-words text-left text-sm">
                <thead><tr><Th>Объект</Th><Th>Родительский процесс</Th><Th>Владелец</Th><Th>Изменение</Th></tr></thead>
                <tbody>
                  {[...picked, ...removed].map((hit) => {
                    const key = hitKey(hit);
                    const live = (hits ?? []).find((item) => item.kind === hit.kind && item.id === hit.id);
                    const relation = live?.relation ?? hit.relation;
                    const linked = relation === "primary" || relation === "member";
                    const unknownSaved = !live && before.has(key);
                    const willLink = selected.has(key) && !linked && !unknownSaved;
                    const linkNote = !selected.has(key) ? "" : linked ? `Связан с подразделением «${unitName}».` : willLink ? `При сохранении будет связан с подразделением «${unitName}».` : "";
                    const change = [
                      !selected.has(key) ? "Будет исключён" : !before.has(key) ? "Будет добавлен" : "",
                      linkNote,
                    ].filter(Boolean).join(" · ");
                    return (
                      <tr key={key}>
                        <Td>{hit.name}</Td>
                        <Td>{hit.kind === "subprocess" ? hit.path || parentNames.get(hit.parentId) || "—" : "—"}</Td>
                        <Td>{hit.owner || "Не указан"}</Td>
                        <Td>{change || "—"}</Td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : <p className="text-sm text-muted">Объекты пока не выбраны</p>}
        </section>
        <Button disabled={pending || !dirty || Boolean(conflict)} onClick={() => void save()}>{pending ? "Обрабатываем…" : "Сохранить состав"}</Button>
      </div>
    </Modal>
  );
}

function LaunchDialog({ data, kind, registryId, onClose, onApply }: {
  data: CyclePlace;
  kind: ReviewKind;
  registryId: string;
  onClose: () => void;
  onApply: (result: CycleMutation) => CycleMutation | boolean;
}) {
  const objects = (data.registry?.rows ?? []).filter((row) => row.inclusion === "active" && isAssessmentObject(row));
  const processes = objects.filter((row) => row.entityKind === "process");
  const [scopeKind, setScopeKind] = useState<"process" | "unit">(processes.length === 1 && objects.every((row) => (row.entityKind === "process" ? row.entityId : row.parentProcessId) === processes[0].entityId) ? "process" : "unit");
  const [processId, setProcessId] = useState(processes[0]?.entityId ?? "");
  const [reason, setReason] = useState(kind === "annual" ? "Годовой пересмотр" : "");
  const [due, setDue] = useState(data.campaign?.suggestedDue || data.window.due || "");
  const [note, setNote] = useState("");
  const [executorId, setExecutorId] = useState("");
  const [options, setOptions] = useState<{ id: string; label: string; hint: string }[]>([]);
  const [ownerHint, setOwnerHint] = useState("");
  const [existing, setExisting] = useState<CycleMutation | null>(null);
  const [requestId] = useState(() => crypto.randomUUID());
  const [expectedVersion] = useState(data.registry?.version);
  const firstProcess = processes[0]?.entityId ?? "";
  useEffect(() => {
    let live = true;
    void loadExecutors({ data: { unitId: data.unitId, registryId, processId: scopeKind === "process" ? processId : firstProcess } })
      .then((list) => {
        if (!live) return;
        setOptions(list.options);
        setOwnerHint(list.ownerHint);
        const hinted = list.options.find((item) => item.hint.includes("Владелец"));
        setExecutorId((current) => list.options.some(item => item.id === current) ? current : (hinted?.id || list.options[0]?.id || ""));
      })
      .catch((error) => { if (live) toast.error(messageOf(error)); });
    return () => { live = false; };
  }, [data.unitId, registryId, processId, scopeKind, firstProcess]);
  async function send(confirmParallel: boolean) {
    const result = await issueReviewTask({ data: { mode: "issue", year: data.year, reviewKind: kind, unitId: data.unitId, registryId, scopeKind, processId, executorId, reason, dueOn: due, note, confirmParallel, clientRequestId: requestId, expectedVersion } });
    if (!result.ok && result.needsConfirm) { setExisting(result); return; }
    onApply(result);
  }
  const objectCount = scopeKind === "unit" ? objects.length : objects.filter((row) => (row.entityKind === "process" ? row.entityId : row.parentProcessId) === processId).length;
  return (
    <Modal wide open title="Выдать задание" onClose={onClose}>
      <div className="grid gap-3">
        <p className="text-sm">{KIND[kind]} пересмотр за {data.year} год · {data.unitName} · Объектов оценки: {objectCount}</p>
        <div className="flex flex-wrap gap-2">
          <Button variant={scopeKind === "unit" ? "primary" : "secondary"} onClick={() => setScopeKind("unit")}>Подразделение</Button>
          <Button variant={scopeKind === "process" ? "primary" : "secondary"} disabled={!processes.length} onClick={() => setScopeKind("process")}>Один процесс</Button>
        </div>
        {scopeKind === "process" ? (
          <Field label="Процесс">
            <SelectInput value={processId} onChange={(event) => setProcessId(event.target.value)}>{processes.map((item) => <option key={item.entityId} value={item.entityId}>{item.name}</option>)}</SelectInput>
          </Field>
        ) : null}
        <Field label="Основание"><TextArea value={reason} onChange={(event) => setReason(event.target.value)} /></Field>
        <Field label="Исполнитель">
          <SelectInput value={executorId} onChange={(event) => setExecutorId(event.target.value)}>
            <option value="">Не выбран</option>
            {options.map((item) => <option key={item.id} value={item.id}>{item.label}{item.hint ? ` · ${item.hint}` : ""}</option>)}
          </SelectInput>
        </Field>
        <p className="text-sm text-muted">{ownerHint}</p>
        <Field label="Срок"><TextInput type="date" value={due} onChange={(event) => setDue(event.target.value)} /></Field>
        <p className="text-sm text-muted">Дата запуска — сегодня. Общий срок кампании можно подставить, но в задании хранится свой срок.</p>
        <Field label="Пояснение"><TextArea value={note} onChange={(event) => setNote(event.target.value)} /></Field>
        {existing && !existing.ok && existing.existing ? (
          <div className="grid gap-2 text-sm">
            <p>{existing.message}</p>
            <ul>{existing.existing.map((item) => <li key={item.id}>{KIND[item.kind]} · {item.status} · до {item.dueOn} · {item.reason}</li>)}</ul>
            <Button onClick={() => void send(true).catch((error) => toast.error(messageOf(error)))}>Подтвердить отдельное задание</Button>
          </div>
        ) : <Button onClick={() => void send(false).catch((error) => toast.error(messageOf(error)))}>Выдать задание</Button>}
      </div>
    </Modal>
  );
}
