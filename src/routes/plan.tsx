import { canAccessAuditPlan } from "@/lib/registry/access";
import { useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, LevelBadge, Modal, PageHeader, PageSkeleton, Panel, SelectInput, StatusBadge, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { changeAuditProgram, changePlanSignal, createAuditProgram, deleteAuditProgram, getAccess, getAuditProgram, getProcessAuditHistory, getUniverse, listAuditPrograms, listPlanSignals } from "@/lib/registry/api";
import { SIGNAL_DECISION_LABEL, formatDateTime } from "@/lib/registry/audit-view";
import { messageOf } from "@/lib/registry/format";
import type { AuditProgramDetail, AuditProgramVersion, PlanSignal, ProgramScope } from "@/lib/registry/types";
import { AnnualScopeEditor, LineProgressBadge, PlanReviewTable, PlanTableEditor, lineMonths } from "@/components/plan-lines";
import { diffLines, diffScope } from "@/lib/registry/audit/progress";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/plan")({
  validateSearch: (search: Record<string, unknown>): { id?: string; signal?: number } => ({
    id: typeof search.id === "string" ? search.id : undefined,
    signal: Number.isSafeInteger(Number(search.signal)) && Number(search.signal) > 0 ? Number(search.signal) : undefined,
  }),
  component: () => (
    <Shell>
      <PlanYearScreen />
    </Shell>
  ),
});

function PlanYearScreen() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const programs = useAuthedQuery(["programs"], () => listAuditPrograms());
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh();
  const canPlan = canAccessAuditPlan(access.data, "act.plan");
  const [year, setYear] = useState(String(new Date().getFullYear()));
  if (programs.isPending) return <PageSkeleton />;
  if (programs.isError) return <ErrorNote message={messageOf(programs.error)} onRetry={() => programs.refetch()} />;
  const list = programs.data ?? [];
  const thisYear = new Date().getFullYear();
  const selected = search.id ?? (list.find((row) => row.year === thisYear) ?? list[0])?.id;

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="СУРиВК"
        title="Годовой план проверок"
        lede="План на год — это названные строки: процессы и/или подразделения, очерёдность и плановые месяцы. Руководитель СУРиВК утверждает план и корректировки (в том числе подготовленные им самим). По утверждённым строкам планируются тематические проверки с точными датами. Каждое изменение записывается в журнал."
      />
      <Panel className="flex flex-wrap items-end gap-3">
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Годы">
          {list.map((row) => (
            <Button key={row.id} variant={row.id === selected ? "primary" : "secondary"} onClick={() => void navigate({ to: "/plan", search: { id: row.id } })}>
              {row.year} · {row.status}
            </Button>
          ))}
        </div>
        {canPlan ? (
          <div className="ml-auto flex flex-wrap items-end gap-2">
            <Field label="Новый план на год"><TextInput type="number" min={2000} max={2100} value={year} onChange={(event) => setYear(event.target.value)} /></Field>
            <Button variant="secondary" onClick={async () => {
              try {
                const created = await createAuditProgram({ data: { year: Number(year) } });
                await refresh();
                await navigate({ to: "/plan", search: { id: created.id } });
                toast.success("Черновик годового плана создан. Заполните состав года и таблицу проверок.");
              } catch (error) {
                toast.error(messageOf(error));
              }
            }}>Создать план</Button>
          </div>
        ) : null}
      </Panel>
      {!list.length ? (
        <EmptyState title="Годового плана ещё нет" body="Создайте план, выберите состав года и заполните таблицу проверок." />
      ) : null}
      {selected ? <ProgramView key={selected} id={selected} /> : null}
      <ProcessHistoryPanel />
    </div>
  );
}

function ProcessHistoryPanel() {
  const [open, setOpen] = useState(false);
  return <Panel>
    <details onToggle={event => setOpen(event.currentTarget.open)}>
      <summary className="cursor-pointer text-lg font-medium">История проверок процессов по годам</summary>
      {open ? <ProcessHistory /> : null}
    </details>
  </Panel>;
}

function ProcessHistory() {
  const history = useAuthedQuery(["process-audit-history"], () => getProcessAuditHistory());
  const data = history.data ?? [];
  const years = [...new Set(data.map(row => row.year))].sort((a, b) => b - a);
  const processes = new Map<string, { name: string; years: Map<number, typeof data> }>();
  for (const row of data) {
    const process = processes.get(row.processId) ?? { name: row.processName, years: new Map() };
    const audits = process.years.get(row.year) ?? [];
    audits.push(row);
    process.years.set(row.year, audits);
    processes.set(row.processId, process);
  }
  if (history.isPending) return <PageSkeleton />;
  if (history.isError) return <ErrorNote message={messageOf(history.error)} onRetry={() => history.refetch()} />;
  return <div className="mt-3 grid gap-3">
    <p className="text-sm text-muted">Год определяется датой согласования итогов. В таблицу входят проверки с оценёнными тестами. Частичные проверки отмечены отдельно.</p>
    {years.length ? <TableWrap>
      <thead><tr><Th>Процесс</Th>{years.map(year => <Th key={year}>{year}</Th>)}</tr></thead>
      <tbody>{[...processes].map(([id, process]) => <tr key={id}>
        <Td>{process.name || id}</Td>
        {years.map(year => <Td key={year}>{process.years.get(year)?.map(audit => (
          <div key={audit.auditId} className="mb-1">
            <Link data-card-navigation="related" to="/audits/$id" params={{ id: audit.auditId }} className="underline-offset-2 hover:underline">{audit.auditName}</Link>
            {audit.partialScope ? <p className="text-xs text-muted">Частично: {audit.partialScope}</p> : null}
          </div>
        )) ?? "—"}</Td>)}
      </tr>)}</tbody>
    </TableWrap> : <p className="text-sm text-muted">Пока нет завершённых проверок с оценёнными тестами.</p>}
  </div>;
}

function ScopeExclusions({ scope }: { scope?: ProgramScope | null }) {
  const exclusions = Object.entries(scope?.exclusions ?? {});
  return exclusions.length ? <div className="grid gap-1 text-sm">
    <p className="font-medium">Не включены в план</p>
    <ul className="list-disc pl-5">{exclusions.map(([id, reason]) => <li key={id}>{scope?.exclusionNames?.[id] ?? id}: {reason}</li>)}</ul>
  </div> : null;
}

const STATUS_HELP: Record<string, string> = {
  "Черновик": "Заполните таблицу проверок и передайте план руководителю СУРиВК.",
  "На согласовании": "План у руководителя СУРиВК. Ниже — полный состав версии и изменения. Пока решения нет, строки менять нельзя.",
  "Утверждён": "План утверждён. По его строкам можно планировать тематические проверки. Любое изменение строк откроет корректировку с причиной.",
  "Корректировка": "Готовится новая версия плана. До её утверждения действует прежняя утверждённая версия.",
};

function ProgramView({ id }: { id: string }) {
  const search = Route.useSearch();
  const detail = useAuthedQuery(["program", id], () => getAuditProgram({ data: id }));
  const signals = useAuthedQuery(["plan-signals", id], () => listPlanSignals({ data: id }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const canPlan = canAccessAuditPlan(access.data, "act.plan");
  const canReview = canAccessAuditPlan(access.data, "act.review");
  const [scopeDirty, setScopeDirty] = useState(false);
  const [tableDirty, setTableDirty] = useState(false);
  if (detail.isPending) return <PageSkeleton />;
  if (detail.isError) return <ErrorNote message={messageOf(detail.error)} onRetry={() => detail.refetch()} />;
  const program = detail.data;
  if (!program) return <EmptyState title="План не найден" body="Возможно, он перемещён в архив. Выберите другой год." />;
  const editable = canPlan && program.status !== "На согласовании";
  const signal = search.signal ? signals.data?.find(row => row.id === search.signal && row.status === "accepted" && !row.outcomeRef.startsWith("line:")) : undefined;
  const waitingForSignal = Boolean(search.signal && signals.isPending);
  return (
    <>
      <Panel className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl">{program.title}</h2>
          <StatusBadge status={program.status} />
        </div>
        <p className="text-sm">
          {program.currentVersion
            ? `Действует версия ${program.currentVersion}, утвердил ${program.approvedLabel || "руководитель СУРиВК"} ${formatDateTime(program.approvedAt)}.`
            : "Утверждённой версии ещё нет."}
        </p>
        <p className="text-sm text-muted">{STATUS_HELP[program.status]}</p>
        {program.reviewNote ? <p className="text-sm text-danger">Замечания руководителя СУРиВК: {program.reviewNote}</p> : null}
        {canReview ? <DeleteProgram program={program} /> : null}
      </Panel>
      {editable ? (
        waitingForSignal ? <PageSkeleton /> :
          search.signal && signals.isError ? <ErrorNote message={messageOf(signals.error)} onRetry={() => signals.refetch()} /> :
            <PlanCompositionEditor key={search.signal ?? "table"} program={program} signal={signal}
              hasDraft={scopeDirty || tableDirty} onScopeDirty={setScopeDirty} onTableDirty={setTableDirty} />
      ) : null}
      {editable && !waitingForSignal ? <ProgramActions program={program} hasDraft={scopeDirty || tableDirty} /> : null}
      {editable && program.status !== "Утверждён" ? <details>
        <summary className="cursor-pointer text-sm font-medium">Предпросмотр версии и изменений</summary>
        <ReviewPanel program={program} canReview={canReview} />
      </details> : null}
      {!editable && program.status !== "Утверждён" ? <ReviewPanel program={program} canReview={canReview} /> : null}
      {!editable || program.currentVersion > 0 ? <LinesTable program={program} canPlan={canPlan} /> : null}
      <AuditsTable program={program} signals={signals.data ?? []} />
      <SignalsPanel program={program} signals={signals.data ?? []} canPlan={canPlan} canReview={canReview} />
      <VersionsPanel versions={program.versions} year={program.year} />
      <Panel className="grid gap-2">
        <h2 className="text-xl">Журнал изменений</h2>
        <p className="text-sm text-muted">Кто и что менял в плане, его строках и тематических проверках, от новых записей к старым.</p>
        {program.log.length ? (
          <ul className="grid gap-2 text-sm">
            {program.log.map((entry) => (
              <li key={entry.id} className="border-t border-line pt-2">
                <span className="text-muted">{formatDateTime(entry.createdAt)} · {entry.actorLabel}</span>
                <span className="block">{entry.summary}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Записей пока нет.</p>}
      </Panel>
    </>
  );
}

function PlanCompositionEditor({ program, signal, hasDraft, onScopeDirty, onTableDirty }: {
  program: AuditProgramDetail;
  signal?: PlanSignal;
  hasDraft: boolean;
  onScopeDirty: (dirty: boolean) => void;
  onTableDirty: (dirty: boolean) => void;
}) {
  const universe = useAuthedQuery(["universe"], () => getUniverse());
  const navigate = useNavigate();
  const { busy, act } = useProgramAction(program.id);
  const [reason, setReason] = useState(signal ? `Сигнал по инцидентам: ${signal.summary}` : "");
  // Keep the signal row mounted while saving, even if refreshing the plan marks the signal as resolved.
  const [initialSignal, setInitialSignal] = useState(signal);
  const approved = program.status === "Утверждён";
  if (universe.isPending) return <PageSkeleton />;
  if (universe.isError) return <ErrorNote message={messageOf(universe.error)} onRetry={() => universe.refetch()} />;
  return <>
    {approved ? <Panel className="grid gap-2">
      <Field label="Причина корректировки"><TextArea value={reason} onChange={event => setReason(event.target.value)} /></Field>
      <div><Button variant="secondary" disabled={busy || hasDraft || !reason.trim()}
        onClick={() => void act("correct", reason, "Корректировка открыта")}>Открыть корректировку</Button></div>
    </Panel> : null}
    <Panel>
      <AnnualScopeEditor key={JSON.stringify(program.scope)} programId={program.id} approved={approved} editable
        universe={universe.data ?? []} scope={program.scope} correctionReason={reason} onDirtyChange={onScopeDirty} />
    </Panel>
    <Panel className="min-w-0">
      <PlanTableEditor program={program} universe={universe.data ?? []} correctionReason={reason} signal={initialSignal} onDirtyChange={onTableDirty}
        onDone={initialSignal ? () => {
          setInitialSignal(undefined);
          void navigate({ to: "/plan", search: { id: program.id }, replace: true });
        } : undefined} />
    </Panel>
  </>;
}

/** Удаление плана целиком (руководитель СУРиВК или администратор): с подтверждением годом плана. */
function DeleteProgram({ program }: { program: AuditProgramDetail }) {
  const navigate = useNavigate();
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const lines = program.lines.length;
  const audits = program.audits.length;
  return (
    <div>
      <Button variant="danger" onClick={() => { setTyped(""); setOpen(true); }}>Удалить план</Button>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={`Удалить годовой план ${program.year}?`}>
        <div className="grid gap-3 text-sm">
          <p className="text-danger">План будет удалён без возможности восстановления, в любом статусе (сейчас — «{program.status}»).</p>
          <p>Удаляется:</p>
          <ul className="list-disc pl-5">
            <li>сам план «{program.title}» и все его версии ({program.versions.length}), включая утверждённые;</li>
            <li>строки плана ({lines}) с их процессами, подразделениями и месяцами;</li>
            <li>состав года — выбранные процессы и подразделения;</li>
            <li>связи строк с тематическими проверками и сигналы к плану.</li>
          </ul>
          <p>Не удаляется: тематические проверки ({audits}) с тестами, результатами и рекомендациями. Они отвязываются от плана и остаются в разделе проверок как «Проверка вне годового плана». Запись об удалении остаётся в журнале решений.</p>
          <p>После удаления можно создать новый план на {program.year} год с нуля: нумерация проверок начнётся с 01_{program.year}.</p>
          <Field label={`Для подтверждения введите год плана: ${program.year}`}>
            <TextInput value={typed} inputMode="numeric" onChange={(event) => setTyped(event.target.value)} />
          </Field>
          <div className="flex gap-2">
            <Button variant="danger" disabled={busy || typed.trim() !== String(program.year)} onClick={async () => {
              setBusy(true);
              try {
                const done = await deleteAuditProgram({ data: { programId: program.id, confirmYear: typed.trim() } });
                setOpen(false);
                await navigate({ to: "/plan", search: {} });
                await refresh();
                toast.success(`Годовой план ${done.year} удалён: строк ${done.lines}, версий ${done.versions}; отвязано проверок ${done.detachedAudits.length}.`);
              } catch (error) {
                toast.error(messageOf(error));
              } finally {
                setBusy(false);
              }
            }}>{busy ? "Удаляем…" : "Да, удалить план"}</Button>
            <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Отмена</Button>
          </div>
        </div>
      </Modal>
    </div>
  );
}

function useProgramAction(programId: string) {
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  async function act(action: "submit" | "approve" | "return" | "correct", note: string, done: string) {
    setBusy(true);
    try {
      await changeAuditProgram({ data: { programId, action, note } });
      await refresh();
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(messageOf(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, act };
}

function ProgramActions({ program, hasDraft }: { program: AuditProgramDetail; hasDraft: boolean }) {
  const { busy, act } = useProgramAction(program.id);
  if (program.status !== "Черновик" && program.status !== "Корректировка") return null;
  return (
    <Panel className="flex flex-wrap items-center gap-3">
      <Button disabled={busy || hasDraft || !program.lines.length} onClick={() => void act("submit", "", "План передан руководителю СУРиВК")}>Передать на утверждение</Button>
      {hasDraft ? <p className="text-sm text-muted">Сохраните или отмените правки перед отправкой.</p> : null}
    </Panel>
  );
}

/**
 * Просмотр версии целиком до утверждения: все строки по порядку с месяцами, областью и причинами,
 * плюс изменения относительно последней утверждённой версии. Здесь же решение руководителя.
 */
function ReviewPanel({ program, canReview }: { program: AuditProgramDetail; canReview: boolean }) {
  const { busy, act } = useProgramAction(program.id);
  const [note, setNote] = useState("");
  const pending = program.versions.find((version) => version.status === "На согласовании");
  const open = program.versions.find((version) => version.status === "Черновик");
  const lines = pending ? pending.lines : program.lines;
  const version = pending?.version ?? open?.version;
  const scope = pending?.scope ?? program.scope;
  const changes = [...(program.approvedLines ? diffScope(program.approvedScope, scope) : []), ...diffLines(program.approvedLines, lines)];
  const progress = pending ? undefined : new Map(program.lines.map((line) => [line.id, line.progress]));
  return (
    <Panel className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">{pending ? `Версия ${version} на утверждении` : `Проект версии ${version ?? ""}`}</h2>
        <span className="text-sm text-muted">Проверок: {lines.length}</span>
      </div>
      <p className="text-sm text-muted">
        {pending
          ? `Причина версии: ${pending.reason || "—"}. Передал ${pending.createdLabel || "—"} ${formatDateTime(pending.submittedAt)}. Ниже — полный состав плана в порядке проведения.`
          : "Так план увидит руководитель СУРиВК после передачи на утверждение."}
      </p>
      <div className="grid gap-1 text-sm">
        <h3 className="font-medium">Процессы и подразделения на год</h3>
        {scope.units.length ? <p><span className="text-muted">Выбранные подразделения:</span> {scope.units.join(", ")}</p> : null}
        {scope.processes.length ? <p><span className="text-muted">Отдельные процессы:</span> {scope.processes.map((process) => process.name).join(", ")}</p> : null}
        {!scope.units.length && !scope.processes.length ? <p className="text-muted">Набор не выбран.</p> : null}
      </div>
      <ScopeExclusions scope={scope} />
      <PlanReviewTable lines={lines} year={program.year} progress={progress} />
      <div className="grid gap-1 text-sm">
        <h3 className="font-medium">{program.approvedLines ? `Изменения относительно действующей версии ${program.currentVersion}` : "Первая версия плана"}</h3>
        {changes.length ? <ul className="list-disc pl-5">{changes.map((row, index) => <li key={index}>{row}</li>)}</ul> : <p className="text-muted">Изменений нет.</p>}
      </div>
      {canReview && pending ? (
        <div className="grid gap-2 rounded-lg border border-line p-3">
          <p className="text-sm font-medium">Решение руководителя СУРиВК</p>
          <p className="text-sm text-muted">Утвердить можно и план, который вы готовили сами: решение записывается в журнал с вашим именем.</p>
          <Button disabled={busy} onClick={() => void act("approve", "", "План утверждён")}>Утвердить версию {version}</Button>
          <Field label="Замечания для доработки"><TextArea value={note} onChange={(event) => setNote(event.target.value)} /></Field>
          <Button variant="secondary" disabled={busy || !note.trim()} onClick={async () => { if (await act("return", note, "План возвращён на доработку")) setNote(""); }}>Вернуть на доработку</Button>
        </div>
      ) : null}
    </Panel>
  );
}

/** Исполнение плана по строкам: что покрыто тематическими проверками, что идёт, что просрочено. */
function LinesTable({ program, canPlan }: { program: AuditProgramDetail; canPlan: boolean }) {
  const navigate = useNavigate();
  const [picked, setPicked] = useState<number[]>([]);
  const [activity, setActivity] = useState("");
  const lines = program.lines.filter(line => !activity || (activity === "exercise" ? Boolean(line.continuityPlanId) : !line.continuityPlanId));
  const removed = (program.approvedLines ?? []).filter((line) => !program.lines.some((row) => row.id === line.id));
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">План проверок и исполнение</h2>
        {canPlan ? (
          <Button disabled={!picked.length} onClick={() => void navigate({ to: "/audits/new", search: { lines: picked.join(",") } })}>
            Запланировать тематическую проверку{picked.length ? ` (строк: ${picked.length})` : ""}
          </Button>
        ) : null}
      </div>
      <p className="text-sm text-muted">Отметьте одну или несколько утверждённых строк, чтобы запланировать по ним тематическую проверку. Начало считается просроченным, если плановый месяц прошёл, а ни одна проверка строки не начата.</p>
      <div className="max-w-xs"><SelectInput aria-label="Тип активности" value={activity} onChange={event => setActivity(event.target.value)}>
        <option value="">Все активности</option><option value="audit">Тематические проверки</option><option value="exercise">Испытания непрерывности</option>
      </SelectInput></div>
      {lines.length ? (
        <TableWrap>
          <thead><tr><Th>{" "}</Th><Th>№</Th><Th>Проверка</Th><Th>Месяцы</Th><Th>Статус / исполнение</Th><Th>Тематические проверки</Th></tr></thead>
          <tbody>
            {lines.map((line, index) => (
              <tr key={line.id} className={line.progress.overdueStart || line.progress.overdueEnd ? "bg-danger-soft" : undefined}>
                <Td>
                  <input type="checkbox" className="size-4" aria-label={`Выбрать строку ${line.name}`} disabled={!line.approved || !canPlan || Boolean(line.continuityPlanId)}
                    checked={picked.includes(line.id)} onChange={() => setPicked((current) => current.includes(line.id) ? current.filter((value) => value !== line.id) : [...current, line.id])} />
                </Td>
                <Td className="whitespace-nowrap tabular-nums">{line.code || index + 1}</Td>
                <Td>
                  <Link to="/plan/lines/$id" params={{ id: String(line.id) }} className="font-medium underline-offset-2 hover:underline">{line.name}</Link>
                  <span className="block text-xs text-muted">
                    {line.continuityPlanId ? "Испытание непрерывности" : line.kind === "unplanned" ? "Внеплановая" : "Плановая"} · процессов: {line.processes.length}
                    {line.units.length ? ` · подразделения: ${line.units.join(", ")}` : ""}
                    {line.approved ? "" : " · ещё не утверждена"}
                  </span>
                </Td>
                <Td className="whitespace-nowrap">{lineMonths(line, program.year)}</Td>
                <Td>
                  <LineProgressBadge progress={line.progress} exercise={Boolean(line.continuityPlanId)} />
                  {line.progress.uncovered.length && line.progress.audits.length ? <span className="block text-xs">Не взяты: {line.progress.uncovered.join(", ")}</span> : null}
                </Td>
                <Td>
                  {line.progress.audits.length ? (
                    <ul className="grid gap-1 text-sm">
                      {line.progress.audits.map((audit) => (
                        <li key={audit.id}><Link data-card-navigation="related" to="/audits/$id" params={{ id: audit.id }} className="underline-offset-2 hover:underline">{audit.name}</Link><span className="block text-xs text-muted">{audit.plannedStartOn ?? "—"} — {audit.dueOn ?? "—"} · {audit.stage}</span></li>
                      ))}
                    </ul>
                  ) : <span className="text-sm text-muted">—</span>}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      ) : <p className="text-sm text-muted">В таблице плана пока нет проверок.</p>}
      {removed.length ? <p className="text-sm text-muted">В корректировке исключены: {removed.map((line) => `«${line.name}»`).join(", ")} — до утверждения они остаются в действующей версии.</p> : null}
    </div>
  );
}

function AuditsTable({ program, signals }: { program: AuditProgramDetail; signals: PlanSignal[] }) {
  const names = new Map([...(program.approvedLines ?? []), ...program.lines].map((line) => [line.id, `${line.code ? `${line.code} · ` : ""}${line.name}`]));
  return (
    <div className="grid gap-2">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">Тематические проверки</h2>
        <Link to="/audits/new" className="text-sm underline-offset-2 hover:underline">Планирование тематической проверки</Link>
      </div>
      {program.audits.length ? (
        <TableWrap>
          <thead><tr><Th>Проверка</Th><Th>Строки плана</Th><Th>Даты</Th><Th>Этап</Th><Th>Внимание</Th></tr></thead>
          <tbody>
            {program.audits.map((audit) => {
              const signal = signals.find((row) => row.auditId === audit.id && row.status === "new");
              return (
                <tr key={audit.id} className={audit.overdueStart || audit.overdueDue ? "bg-danger-soft" : undefined}>
                  <Td>
                    <Link data-card-navigation="related" to="/audits/$id" params={{ id: audit.id }} className="font-medium underline-offset-2 hover:underline">{audit.name}</Link>
                    <span className="block text-xs text-muted">{audit.processes.join(", ")}</span>
                  </Td>
                  <Td>
                    {audit.lineIds.length ? audit.lineIds.map((lineId) => (
                      <Link data-card-navigation="related" key={lineId} to="/plan/lines/$id" params={{ id: String(lineId) }} className="block text-sm underline-offset-2 hover:underline">{names.get(lineId) ?? `Строка ${lineId}`}</Link>
                    )) : <span className="text-sm text-muted">—</span>}
                  </Td>
                  <Td>{audit.plannedStartOn ?? "—"} — {audit.dueOn ?? "—"}{audit.startedOn ? <span className="block text-xs text-muted">Начата {audit.startedOn}</span> : null}{audit.completedOn ? <span className="block text-xs text-muted">Завершена {audit.completedOn}</span> : null}</Td>
                  <Td>{audit.completedOn ? "Завершена" : audit.submittedOn ? "Итоги у руководителя" : audit.startedOn ? "Идёт" : audit.status === "Утверждён" ? "Можно начинать" : "Готовится план тестирования"}</Td>
                  <Td>
                    <ul className="grid gap-1 text-xs">
                      {audit.overdueStart ? <li className="text-danger">Начало просрочено</li> : null}
                      {audit.overdueDue ? <li className="text-danger">Срок завершения прошёл</li> : null}
                      {signal ? <li className="text-danger"><a href={`#signal-${signal.id}`} className="underline-offset-2 hover:underline">Сигнал по инцидентам · {signal.severity}</a></li> : null}
                      {audit.openRecommendations ? <li>Открытых рекомендаций: {audit.openRecommendations}</li> : null}
                      {!audit.overdueStart && !audit.overdueDue && !signal && !audit.openRecommendations ? <li className="text-muted">—</li> : null}
                    </ul>
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      ) : <p className="text-sm text-muted">Тематических проверок пока нет. Их планируют из утверждённых строк плана.</p>}
    </div>
  );
}

function VersionsPanel({ versions, year }: { versions: AuditProgramVersion[]; year: number }) {
  const ordered = [...versions].sort((a, b) => a.version - b.version);
  return (
    <Panel className="grid gap-3">
      <h2 className="text-xl">Версии плана</h2>
      <p className="text-sm text-muted">Состав фиксируется, когда версию передают на утверждение. Изменения считаются от предыдущей утверждённой версии.</p>
      <ul className="grid gap-3">
        {[...ordered].reverse().map((version) => {
          const prev = ordered.filter((v) => v.version < version.version && v.status === "Утверждена").at(-1);
          const base = prev?.lines ?? null;
          const fixed = version.status !== "Черновик" && version.lines.length > 0;
          const scopeChanges = fixed && prev && version.scope ? diffScope(prev.scope, version.scope) : [];
          const changes = fixed ? [...scopeChanges, ...diffLines(base && base.length ? base : null, version.lines)] : [];
          return (
            <li key={version.version} className="grid gap-1 border-t border-line pt-2 text-sm">
              <p className="font-medium">Версия {version.version} · {version.status}{fixed ? ` · проверок: ${version.lines.length}` : ""}</p>
              <p>Причина: {version.reason || "—"}</p>
              <p className="text-muted">
                Подготовил {version.createdLabel || "—"} {formatDateTime(version.createdAt)}
                {version.submittedAt ? ` · передана ${formatDateTime(version.submittedAt)}` : ""}
                {version.approvedAt ? ` · утвердил ${version.approvedLabel} ${formatDateTime(version.approvedAt)}` : ""}
              </p>
              {version.reviewNote ? <p className="text-danger">Замечания: {version.reviewNote}</p> : null}
              {changes.length ? <ul className="list-disc pl-5">{changes.map((line, index) => <li key={index}>{line}</li>)}</ul> : null}
              {fixed ? (
                <details><summary className="cursor-pointer text-muted">Полный состав версии</summary><ScopeExclusions scope={version.scope} /><PlanReviewTable lines={version.lines} year={year} /></details>
              ) : null}
              {!fixed && version.legacySnapshot?.length ? (
                <p className="text-muted">Состав до перехода на строки плана: {version.legacySnapshot.map((row) => row.name).join(", ")}</p>
              ) : null}
              {version.status === "Черновик" ? <p className="text-muted">Состав зафиксируется при передаче на утверждение.</p> : null}
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}

const SIGNAL_STATUS: Record<PlanSignal["status"], string> = { new: "Ждёт решения", accepted: "Принят", rejected: "Отклонён" };

function outcomeText(signal: PlanSignal) {
  if (signal.outcomeRef.startsWith("version:")) return `Открыта корректировка, версия ${signal.outcomeRef.slice(8)}`;
  if (signal.outcomeRef.startsWith("audit:")) return `Создана проверка ${signal.outcomeRef.slice(6)}`;
  if (signal.outcomeRef.startsWith("line:")) return `В план добавлена строка${signal.lineName ? ` «${signal.lineName}»` : ""}`;
  return "";
}

function SignalsPanel({ program, signals, canPlan, canReview }: { program: AuditProgramDetail; signals: PlanSignal[]; canPlan: boolean; canReview: boolean }) {
  return (
    <div id="signals"><Panel className="grid gap-3">
      <h2 className="text-xl">Сигналы по инцидентам</h2>
      <p className="text-sm text-muted">
        Сигнал появляется, когда по процессу плана после планирования зарегистрированы новые инциденты, или когда серьёзные инциденты случились в процессе вне плана.
        Руководитель СУРиВК решает: открыть корректировку плана, добавить внеплановую строку, наблюдать или отклонить сигнал. Исполнить решение может сотрудник или сам руководитель СУРиВК.
      </p>
      {signals.length ? (
        <ul className="grid gap-3">
          {signals.map((signal) => <SignalRow key={signal.id} program={program} signal={signal} canPlan={canPlan} canReview={canReview} />)}
        </ul>
      ) : <p className="text-sm text-muted">Сигналов нет.</p>}
    </Panel></div>
  );
}

function SignalRow({ program, signal, canPlan, canReview }: { program: AuditProgramDetail; signal: PlanSignal; canPlan: boolean; canReview: boolean }) {
  const refresh = useRefresh();
  const [decision, setDecision] = useState<"correction" | "unplanned" | "watch">(signal.inPlan ? "correction" : "unplanned");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function act(data: Parameters<typeof changePlanSignal>[0]["data"], done: string) {
    setBusy(true);
    try {
      await changePlanSignal({ data });
      setNote("");
      await refresh();
      toast.success(done);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  const outcome = outcomeText(signal);
  const waitingFollowUp = signal.status === "accepted" && !outcome && (signal.decision === "correction" || signal.decision === "unplanned");
  return (
    <li id={`signal-${signal.id}`} className="grid gap-2 border-t border-line pt-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <LevelBadge level={signal.severity} />
        <span className="font-medium">{signal.summary}</span>
        <span className="text-muted">· {SIGNAL_STATUS[signal.status]}</span>
      </div>
      <p className="text-muted">
        <Link data-card-navigation="related" to="/processes/$id" params={{ id: signal.processId }} className="underline-offset-2 hover:underline">{signal.processName}</Link>
        {signal.lineId ? <> · строка <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(signal.lineId) }} className="underline-offset-2 hover:underline">{signal.lineName}</Link></> : " · процесса нет в плане"}
        {signal.auditId ? <> · проверка <Link data-card-navigation="related" to="/audits/$id" params={{ id: signal.auditId }} className="underline-offset-2 hover:underline">{signal.auditName}</Link></> : null}
        {` · инцидентов: ${signal.incidentCount}`}
        {signal.incidentIds.length ? <> · <Link to="/incidents" className="underline-offset-2 hover:underline">{signal.incidentIds.join(", ")}</Link></> : null}
      </p>
      {signal.status !== "new" ? (
        <p>
          {signal.status === "accepted" ? `Решение: ${SIGNAL_DECISION_LABEL[signal.decision] ?? ""}` : "Отклонён"}
          {signal.decisionNote ? `. ${signal.decisionNote}` : ""}
          <span className="text-muted"> · {signal.decidedLabel} {formatDateTime(signal.decidedAt)}</span>
          {outcome ? <span className="block">{outcome}</span> : null}
        </p>
      ) : null}
      {signal.status === "new" && canReview ? (
        <div className="grid gap-2 rounded-lg border border-line p-3">
          <Field label="Решение руководителя СУРиВК">
            <SelectInput value={decision} onChange={(event) => setDecision(event.target.value as typeof decision)}>
              <option value="correction">Корректировка плана</option>
              <option value="unplanned">Внеплановая строка плана</option>
              <option value="watch">Наблюдать без изменения плана</option>
            </SelectInput>
          </Field>
          <Field label="Комментарий к решению"><TextArea value={note} placeholder="Обязательно: почему так решили" onChange={(event) => setNote(event.target.value)} /></Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || !note.trim()} onClick={() => void act({ signalId: signal.id, action: "accept", decision, note }, "Сигнал принят")}>Принять сигнал</Button>
            <Button variant="secondary" disabled={busy || !note.trim()} onClick={() => void act({ signalId: signal.id, action: "reject", note }, "Сигнал отклонён")}>Отклонить</Button>
          </div>
        </div>
      ) : null}
      {signal.status === "new" && !canReview ? <p className="text-muted">Ждёт решения руководителя СУРиВК.</p> : null}
      {waitingFollowUp && canPlan ? (
        <div className="flex flex-wrap gap-2">
          {signal.decision === "correction" ? (
            <Button variant="secondary" disabled={busy} onClick={() => void act({ signalId: signal.id, action: "correct" }, "Корректировка плана открыта")}>
              {program.status === "Корректировка" ? "Отнести к текущей корректировке" : "Открыть корректировку плана"}
            </Button>
          ) : null}
          <Link to="/plan" search={{ signal: signal.id, id: signal.programId }} className="self-center underline-offset-2 hover:underline">
            {signal.decision === "unplanned" ? "Добавить внеплановую строку по сигналу" : "Добавить строку в корректировку по сигналу"}
          </Link>
        </div>
      ) : null}
      {waitingFollowUp && !canPlan ? <p className="text-muted">Решение исполнит сотрудник или руководитель СУРиВК.</p> : null}
    </li>
  );
}
