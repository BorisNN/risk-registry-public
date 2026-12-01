import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { continuityAccess } from "@/lib/registry/access";
import { getContinuityChoices } from "@/lib/registry/continuity/api";
import { CONTINUITY_KINDS } from "@/lib/registry/continuity/model";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button, SelectInput, StatusBadge, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { getAccess, saveAnnualScope, savePlanTable } from "@/lib/registry/api";
import { MONTHS, monthRange, planTableSnapshot } from "@/lib/registry/audit/progress";
import { messageOf } from "@/lib/registry/format";
import type { AuditProgramDetail, PlanLine, PlanLineProgress, PlanLineRow, ProgramScope, UniverseRow } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const linkClass = "underline-offset-2 hover:underline";

/** Месяцы строки с годом: «март — май 2026». */
export function lineMonths(line: Pick<PlanLine, "startMonth" | "endMonth">, year?: number) {
  return `${monthRange(line.startMonth, line.endMonth)}${year ? ` ${year}` : ""}`;
}

/** Область строки только для чтения: подразделения целиком и процессы. Контроли выбираются в тематической проверке. */
export function LineScope({ line }: { line: Pick<PlanLine, "units" | "processes" | "partialScope"> }) {
  return (
    <div className="grid gap-1 text-sm">
      {line.partialScope ? <p><span className="text-muted">Часть процесса:</span> {line.partialScope}</p> : null}
      {line.units.length ? <p><span className="text-muted">Подразделения:</span> {line.units.join(", ")}</p> : null}
      <ul className="grid gap-1">
        {line.processes.map((process) => (
          <li key={process.id}>
            <Link data-card-navigation="related" to="/processes/$id" params={{ id: process.id }} className={linkClass}>{process.name}</Link>
          </li>
        ))}
      </ul>
    </div>
  );
}

export function LineProgressBadge({ progress, exercise = false }: { progress: PlanLineProgress; exercise?: boolean }) {
  return (
    <div className="grid gap-1 text-sm">
      <StatusBadge status={progress.state} />
      {!exercise ? <span className="text-xs text-muted">
        Проверками охвачено {progress.processesCovered} из {progress.processesTotal} процессов
        {progress.controlsTotal ? ` · контролей: ${progress.controlsCovered} из ${progress.controlsTotal}` : ""}
      </span> : null}
      {progress.overdueStart ? <span className="text-xs text-danger">Плановый месяц начала прошёл</span> : null}
      {progress.overdueEnd ? <span className="text-xs text-danger">Плановый месяц окончания прошёл</span> : null}
    </div>
  );
}

export type LineSignal = { id: number; processId: string; summary: string; decision: string; decisionNote: string; processName: string };

/** Выбор подразделений (целиком) и отдельных процессов. Общий для шага 1 и строки плана. */
function ScopePicker({
  universe, unitOptions, units, picked, onUnits, onPicked, disabled, compact, blocked, explicit,
}: {
  universe: UniverseRow[];
  unitOptions: string[];
  units: string[];
  picked: string[];
  onUnits: (next: string[]) => void;
  onPicked: (next: string[]) => void;
  disabled?: boolean;
  compact?: boolean;
  blocked?: Map<string, string>;
  explicit?: boolean;
}) {
  const [search, setSearch] = useState("");
  const unitProcesses = useMemo(() => new Set(universe.filter((row) => row.unitNames?.some((unit) => units.includes(unit))).map((row) => row.processId)), [universe, units]);
  const needle = search.trim().toLocaleLowerCase();
  return (
    <div className={compact ? "grid gap-3" : "grid gap-4 lg:grid-cols-2"}>
      <fieldset className="grid content-start gap-2" disabled={disabled}>
        <legend className="mb-2 font-medium">Подразделения (целиком)</legend>
        <div className="grid max-h-72 gap-2 overflow-auto">
          {unitOptions.map((unit) => (
            <label key={unit} className="flex items-start gap-2">
              <input type="checkbox" className="mt-1 size-4" checked={units.includes(unit)}
                onChange={(event) => onUnits(event.target.checked ? [...units, unit] : units.filter((value) => value !== unit))} />
              <span>{unit} <span className="text-muted">(процессов: {universe.filter((row) => row.unitNames?.includes(unit)).length})</span></span>
            </label>
          ))}
          {!unitOptions.length ? <p className="text-sm text-muted">Подразделений для выбора нет.</p> : null}
        </div>
      </fieldset>
      <fieldset className="grid content-start gap-2" disabled={disabled}>
        <legend className="mb-2 font-medium">Отдельные процессы</legend>
        <TextInput aria-label="Поиск процессов" placeholder="Поиск по процессу или подразделению" value={search} onChange={(event) => setSearch(event.target.value)} />
        <div className="grid max-h-72 gap-2 overflow-auto">
          {[...universe].sort((a, b) => Number(Boolean(blocked?.has(a.processId))) - Number(Boolean(blocked?.has(b.processId))))
            .filter((row) => `${row.processName} ${row.units}`.toLocaleLowerCase().includes(needle)).map((row) => {
            const viaUnit = !explicit && unitProcesses.has(row.processId);
            const blockedReason = blocked?.get(row.processId);
            return (
              <label key={row.processId} className="flex items-start gap-2">
                <input type="checkbox" className="mt-1 size-4" aria-label={row.processName} checked={picked.includes(row.processId) || viaUnit} disabled={viaUnit || Boolean(blockedReason && !picked.includes(row.processId))}
                  onChange={() => onPicked(picked.includes(row.processId) ? picked.filter((id) => id !== row.processId) : [...picked, row.processId])} />
                <span>{row.processName}<span className="block text-xs text-muted">{row.units || "Без подразделения"} · остаточный риск: {row.residual || "—"}{viaUnit ? " · входит через подразделение" : ""}{blockedReason ? ` · ${blockedReason}` : ""}</span></span>
              </label>
            );
          })}
          {!universe.length ? <p className="text-sm text-muted">Процессов для выбора нет.</p> : null}
        </div>
      </fieldset>
    </div>
  );
}

/** Процессы набора на год: выбранные отдельно и входящие через подразделения. */
export function scopeProcesses(universe: UniverseRow[], scope: ProgramScope) {
  const ids = new Set(scope.processes.map((process) => process.id));
  return universe.filter((row) => ids.has(row.processId) || row.unitNames?.some((unit) => scope.units.includes(unit)));
}

/** Шаг 1 годового плана: процессы и подразделения, которые проверяются в этом году. */
export function AnnualScopeEditor({
  programId, approved, editable, universe, scope, correctionReason, onDirtyChange,
}: {
  programId: string;
  approved: boolean;
  editable: boolean;
  universe: UniverseRow[];
  scope: ProgramScope;
  correctionReason: string;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const refresh = useRefresh();
  const [open, setOpen] = useState(!scope.units.length && !scope.processes.length);
  const [units, setUnits] = useState<string[]>(scope.units);
  const [picked, setPicked] = useState<string[]>(scope.processes.map((process) => process.id));
  const [busy, setBusy] = useState(false);
  const unitOptions = [...new Set(universe.flatMap((row) => row.unitNames ?? []))].sort();
  const covered = scopeProcesses(universe, { units, processes: picked.map((id) => ({ id, name: "" })) });
  const empty = !scope.units.length && !scope.processes.length;

  const dirty = JSON.stringify([units, picked]) !== JSON.stringify([scope.units, scope.processes.map(process => process.id)]);
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);

  async function save() {
    setBusy(true);
    try {
      const result = await saveAnnualScope({ data: { programId, units, processIds: picked, correctionReason: approved ? correctionReason : undefined } });
      await refresh();
      toast.success(result.changes.length ? "Набор на год сохранён" : "Изменений нет");
      setOpen(false);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">Шаг 1. Процессы и подразделения на год</h2>
        {editable && !open ? <Button variant="secondary" onClick={() => setOpen(true)}>Изменить набор</Button> : null}
      </div>
      {!open ? (
        empty ? <p className="text-sm text-muted">Набор на год ещё не выбран.</p> : (
          <div className="grid gap-1 text-sm">
            {scope.units.length ? <p><span className="text-muted">Подразделения целиком:</span> {scope.units.join(", ")}</p> : null}
            {scope.processes.length ? <p><span className="text-muted">Отдельные процессы:</span> {scope.processes.map((process) => process.name).join(", ")}</p> : null}
            <p className="text-muted">Всего процессов в наборе: {scopeProcesses(universe, scope).length}</p>
          </div>
        )
      ) : (
        <>
          <p className="text-sm text-muted">Отметьте подразделения (берутся целиком, со всеми процессами) и отдельные процессы, которые проверяются в этом году. Из этого набора на шаге 2 составляется таблица проверок.</p>
          <ScopePicker universe={universe} unitOptions={unitOptions} units={units} picked={picked} onUnits={setUnits} onPicked={setPicked} disabled={busy} />
          <p className="font-medium" aria-live="polite">Выбрано: подразделений {units.length} · процессов в наборе {covered.length}</p>
          {approved ? <p className="text-sm text-muted">План утверждён: изменение набора откроет корректировку с причиной, указанной выше.</p> : null}
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || (!units.length && !picked.length) || (approved && !correctionReason.trim())} onClick={() => void save()}>
              {busy ? "Сохранение…" : "Сохранить набор на год"}
            </Button>
            {!empty ? <Button variant="secondary" disabled={busy} onClick={() => { setUnits(scope.units); setPicked(scope.processes.map((process) => process.id)); setOpen(false); }}>Отмена</Button> : null}
          </div>
        </>
      )}
    </div>
  );
}

type TableRow = {
  key: number;
  original?: PlanLineRow;
  changed: boolean;
  name: string;
  reason: string;
  kind: "planned" | "unplanned";
  startMonth: number;
  endMonth: number;
  units: string[];
  processIds: string[];
  signalId?: number;
  exercise?: boolean;
  continuityPlanId?: number;
  partial: boolean;
  partialScope: string;
};

function draftRow(key: number, original?: PlanLineRow, signal?: LineSignal): TableRow {
  const month = new Date().getMonth() + 1;
  const units = original?.units ?? [];
  return {
    key, original, changed: !original,
    name: original?.name ?? (signal ? `Внеплановая проверка: ${signal.processName}` : ""),
    reason: original?.reason ?? (signal ? `Сигнал по инцидентам: ${signal.summary}. Решение: ${signal.decisionNote}` : ""),
    kind: original?.kind ?? (signal ? "unplanned" : "planned"),
    startMonth: original?.startMonth ?? month,
    endMonth: original?.endMonth ?? month,
    units,
    processIds: original ? original.processes.map(process => process.id) : signal ? [signal.processId] : [],
    signalId: signal?.id,
    exercise: Boolean(original?.continuityPlanId),
    continuityPlanId: original?.continuityPlanId,
    partial: Boolean(original?.partialScope),
    partialScope: original?.partialScope ?? "",
  };
}

export function PlanTableEditor({ program, universe, correctionReason, signal, onDone, onDirtyChange }: {
  program: AuditProgramDetail;
  universe: UniverseRow[];
  correctionReason: string;
  signal?: LineSignal;
  onDone?: () => void;
  onDirtyChange: (dirty: boolean) => void;
}) {
  const refresh = useRefresh();
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = continuityAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const continuity = useAuthedQuery(["continuity-choices", userId], () => getContinuityChoices(), rights.exercise);
  const choices = continuity.data ?? [];
  const nextKey = useRef(-2);
  const baseline = planTableSnapshot(program.status, program.currentVersion, program.lines, program.scope.exclusions);
  const current = program.lines.map(line => draftRow(line.id, line));
  const currentExclusions = program.scope.exclusions ?? {};
  const [draft, setDraft] = useState<{ baseline: string; rows: TableRow[]; exclusions: Record<string, string> } | null>(() =>
    signal ? { baseline, exclusions: currentExclusions, rows: [...current, draftRow(-1, undefined, signal)] } : null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [openScopes, setOpenScopes] = useState<Record<number, boolean>>({});
  const rows = draft?.rows ?? current;
  const dirty = draft !== null;
  useEffect(() => {
    onDirtyChange(dirty);
    return () => onDirtyChange(false);
  }, [dirty, onDirtyChange]);
  const approved = program.status === "Утверждён";
  const stale = draft !== null && draft.baseline !== baseline;
  const plannedProcesses = scopeProcesses(universe, program.scope);
  const allUnits = [...new Set(universe.flatMap(row => row.unitNames ?? []))].sort();
  const processCount = (row: TableRow) => row.processIds.length;
  const exclusions = draft?.exclusions ?? currentExclusions;
  const full = new Set<string>();
  const assigned = new Map<string, number>();
  const partial = new Set<string>();
  let duplicate = false;
  for (const row of rows) {
    if (row.exercise) continue;
    for (const id of row.processIds) {
      if (row.partial) partial.add(id);
      else {
        if (full.has(id)) duplicate = true;
        full.add(id);
        assigned.set(id, row.key);
      }
    }
  }
  const separatelySelected = new Set(program.scope.processes.map(process => process.id));
  const missing = plannedProcesses.filter(process => !full.has(process.processId) && !partial.has(process.processId) && !exclusions[process.processId]?.trim());
  const invalid = rows.some(row => row.changed && (!row.name.trim() || !row.reason.trim() || !processCount(row) || (row.exercise && !row.continuityPlanId) ||
    row.endMonth < row.startMonth || (row.partial && !row.partialScope.trim()) ||
    row.units.some(unit => !universe.some(process => row.processIds.includes(process.processId) && process.unitNames?.includes(unit)))));
  const excluded = current.filter(line => !rows.some(row => row.key === line.key)).length;
  function edit(change: (rows: TableRow[]) => TableRow[]) {
    setError("");
    setDraft(previous => ({ baseline: previous?.baseline ?? baseline, exclusions: previous?.exclusions ?? currentExclusions, rows: change(previous?.rows ?? current) }));
  }
  function changeExclusion(id: string, reason: string) {
    setError("");
    setDraft(previous => ({
      baseline: previous?.baseline ?? baseline, rows: previous?.rows ?? current,
      exclusions: { ...(previous?.exclusions ?? currentExclusions), [id]: reason },
    }));
  }
  function update(key: number, patch: Partial<TableRow>) {
    edit(items => items.map(row => row.key === key ? { ...row, ...patch, changed: true } : row));
  }
  function move(from: number, to: number) {
    edit(items => {
      const reordered = [...items];
      const [row] = reordered.splice(from, 1);
      reordered.splice(to, 0, row);
      return reordered;
    });
  }
  async function save() {
    if (!draft || busy || stale || invalid || duplicate || (approved && !correctionReason.trim())) return;
    setBusy(true);
    setError("");
    try {
      await savePlanTable({ data: {
        programId: program.id, baseline: draft.baseline, correctionReason,
        exclusions: Object.fromEntries(Object.entries(exclusions).filter(([, reason]) => reason.trim())),
        rows: rows.map(row => ({
          id: row.original?.id,
          changes: row.changed ? {
            name: row.name, reason: row.reason, kind: row.kind, startMonth: row.startMonth, endMonth: row.endMonth,
            units: row.units, processIds: row.processIds, signalId: row.signalId, continuityPlanId: row.continuityPlanId, partialScope: row.partial ? row.partialScope : "",
          } : undefined,
        })),
      } });
      await refresh();
      setDraft(null);
      toast.success("Таблица проверок сохранена");
      onDone?.();
    } catch (error) {
      setError(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid min-w-0 gap-3">
      <h2 className="text-xl">Шаг 2. План проверок {program.year}</h2>
      <p className="text-sm text-muted">Сгруппируйте процессы и подразделения в проверки. Редактируйте ячейки и меняйте порядок стрелками. Номера обновляются после сохранения порядка.</p>
      {signal ? <p className="text-sm">Строка по сигналу: {signal.summary}</p> : null}
      {rows.length ? (
        <TableWrap>
          <thead><tr><Th>№</Th><Th>Проверка и основание</Th><Th>Область</Th><Th>Начало</Th><Th>Окончание</Th><Th>Порядок и действия</Th></tr></thead>
          <tbody>
            {rows.map((row, index) => {
              const exerciseLocked = row.exercise && !rights.exercise;
              const fieldsDisabled = busy || exerciseLocked;
              const blocked = new Map<string, string>();
              for (const process of universe) {
                const id = process.processId;
                if (exclusions[id]?.trim()) blocked.set(id, "не включён в план");
                else if (!row.partial && assigned.has(id) && assigned.get(id) !== row.key) blocked.set(id, "уже включён в другую проверку");
              }
              return <tr key={row.key}>
                <Td className="whitespace-nowrap">{row.original?.code || "—"}</Td>
                <Td className="min-w-64">
                  <div className="grid gap-2">
                    <TextInput aria-label={`Название проверки, строка ${index + 1}`} maxLength={300} value={row.name} disabled={fieldsDisabled} onChange={event => update(row.key, { name: event.target.value })} />
                    <TextArea aria-label={`Основание, строка ${index + 1}`} placeholder="Основание включения" rows={2} maxLength={2000} value={row.reason} disabled={fieldsDisabled} onChange={event => update(row.key, { reason: event.target.value })} />
                    {row.exercise ? <>
                      <span className="text-xs font-medium">Испытание непрерывности</span>
                      {row.original ? (rights.calendar ? <Link data-card-navigation="related" to="/bcp" search={{ id: row.continuityPlanId }} className={`text-xs ${linkClass}`}>План непрерывности</Link> : null) :
                        <SelectInput aria-label={`План непрерывности, строка ${index + 1}`} disabled={fieldsDisabled} value={row.continuityPlanId ?? ""}
                          onChange={event => {
                            const plan = choices.find(item => item.id === Number(event.target.value));
                            update(row.key, { continuityPlanId: plan?.id, processIds: plan?.processIds ?? [],
                              name: row.name.trim() || (plan ? `Испытание · ${plan.title}` : "") });
                          }}>
                          <option value="">Выберите утверждённый план</option>
                          {choices.map(plan => <option key={plan.id} value={plan.id}>{plan.title} · v{plan.version} · {CONTINUITY_KINDS[plan.kind]}</option>)}
                        </SelectInput>}
                    </> : <>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" disabled={busy} checked={row.kind === "unplanned"} onChange={event => update(row.key, event.target.checked ? { kind: "unplanned" } : {
                        kind: "planned", units: row.units.filter(unit => program.scope.units.includes(unit)),
                        processIds: row.processIds.filter(id => plannedProcesses.some(process => process.processId === id)),
                      })} />
                      Внеплановая
                    </label>
                    <label className="flex items-center gap-2 text-xs">
                      <input type="checkbox" disabled={busy} checked={row.partial} onChange={event => update(row.key, { partial: event.target.checked })} />
                      Проверка части процесса
                    </label>
                    {row.partial ? <TextArea aria-label={`Часть процесса, строка ${index + 1}`} placeholder="Какие операции или этапы проверяются" rows={2} maxLength={2000}
                      value={row.partialScope} disabled={busy} onChange={event => update(row.key, { partialScope: event.target.value })} /> : null}
                    </>}
                    {row.original ? <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(row.original.id) }} className={`text-xs ${linkClass}`}>Карточка строки</Link> : null}
                  </div>
                </Td>
                <Td className="min-w-56">
                  {row.exercise ? <p className="text-xs text-muted">Область из плана непрерывности</p> : <details onToggle={event => {
                    const open = event.currentTarget.open;
                    setOpenScopes(current => ({ ...current, [row.key]: open }));
                  }}>
                    <summary className="cursor-pointer" aria-label={`Область, строка ${index + 1}`}>{processCount(row)} процессов{row.units.length ? ` · ${row.units.length} подразделений` : ""}</summary>
                    {openScopes[row.key] ? <div className="grid gap-2 py-2">
                      <p className="text-xs text-muted">Выберите процессы проверки. Подразделение можно включить частично.</p>
                      <ScopePicker compact explicit blocked={blocked} universe={row.kind === "unplanned" ? universe : plannedProcesses} unitOptions={row.kind === "unplanned" ? allUnits : program.scope.units}
                        units={row.units} picked={row.processIds} disabled={busy}
                        onUnits={units => update(row.key, { units })} onPicked={processIds => update(row.key, { processIds })} />
                    </div> : null}
                  </details>}
                  {row.units.length ? <p className="text-xs text-muted">{row.units.join(", ")}</p> : null}
                  <p className="text-xs text-muted">{universe.filter(process => row.processIds.includes(process.processId)).map(process => process.processName).join(", ")}</p>
                </Td>
                <Td><SelectInput aria-label={`Месяц начала, строка ${index + 1}`} value={row.startMonth} disabled={fieldsDisabled} onChange={event => {
                  const startMonth = Number(event.target.value);
                  update(row.key, { startMonth, endMonth: Math.max(row.endMonth, startMonth) });
                }}>{MONTHS.map((name, month) => <option key={name} value={month + 1}>{name}</option>)}</SelectInput></Td>
                <Td><SelectInput aria-label={`Месяц окончания, строка ${index + 1}`} value={row.endMonth} disabled={fieldsDisabled} onChange={event => update(row.key, { endMonth: Number(event.target.value) })}>
                  {MONTHS.map((name, month) => <option key={name} value={month + 1} disabled={month + 1 < row.startMonth}>{name}</option>)}
                </SelectInput></Td>
                <Td>
                  <div className="flex flex-wrap gap-1">
                    <Button variant="ghost" aria-label={`Выше, строка ${index + 1}`} disabled={fieldsDisabled || index === 0 || (!rights.exercise && rows[index - 1]?.exercise)} onClick={() => move(index, index - 1)}>↑</Button>
                    <Button variant="ghost" aria-label={`Ниже, строка ${index + 1}`} disabled={fieldsDisabled || index === rows.length - 1 || (!rights.exercise && rows[index + 1]?.exercise)} onClick={() => move(index, index + 1)}>↓</Button>
                    <Button variant="ghost" aria-label={`Убрать строку ${index + 1}`} disabled={fieldsDisabled} onClick={() => edit(items => items.filter(item => item.key !== row.key))}>Убрать</Button>
                  </div>
                  {row.original ? <LineProgressBadge progress={row.original.progress} exercise={row.exercise} /> : null}
                </Td>
              </tr>;
            })}
          </tbody>
        </TableWrap>
      ) : <p className="text-sm text-muted">{program.scope.units.length || program.scope.processes.length ? "Добавьте первую проверку." : "Сначала сохраните состав года."}</p>}
      <section className="grid gap-2 rounded-lg border border-line p-3" aria-label="Охват годового плана">
        <h3 className="font-medium">Охват годового плана</h3>
        <p className="text-sm">В плане: {plannedProcesses.filter(process => full.has(process.processId)).length} целиком, {plannedProcesses.filter(process => partial.has(process.processId) && !full.has(process.processId)).length} частично. Не включено с причиной: {plannedProcesses.filter(process => exclusions[process.processId]?.trim()).length}. Не распределено: {missing.length}.</p>
        {missing.length ? <p className="text-sm text-danger">Не распределены: {missing.map(process => process.processName).join(", ")}.</p> : null}
        {plannedProcesses.some(process => !separatelySelected.has(process.processId) && !full.has(process.processId) && !partial.has(process.processId)) ? <details>
          <summary className="cursor-pointer text-sm">Причины невключения процессов подразделений</summary>
          <p className="text-xs text-muted">Укажите причину по каждому процессу, который не войдёт в план. Пустое поле оставляет его нераспределённым.</p>
          <div className="mt-2 grid gap-2">
            {plannedProcesses.filter(process => !separatelySelected.has(process.processId) && !full.has(process.processId) && !partial.has(process.processId)).map(process => (
              <label key={process.processId} className="grid gap-1 text-sm">{process.processName}
                <TextArea value={exclusions[process.processId] ?? ""} maxLength={2000} disabled={busy} rows={2}
                  onChange={event => changeExclusion(process.processId, event.target.value)} />
              </label>
            ))}
          </div>
        </details> : null}
      </section>
      <div className="flex flex-wrap items-center gap-2">
        <Button variant="secondary" disabled={busy || (!program.scope.units.length && !program.scope.processes.length)} onClick={() => {
          const key = nextKey.current--;
          edit(items => [...items, draftRow(key)]);
        }}>Добавить строку</Button>
        {rights.exercise ? <Button variant="secondary" disabled={busy || !choices.length} onClick={() => {
          const key = nextKey.current--;
          edit(items => [...items, { ...draftRow(key), exercise: true }]);
        }}>Добавить испытание</Button> : null}
        {rights.exercise && continuity.data?.length === 0 ? <Link to="/bcp" className="text-xs underline underline-offset-2">Для испытания нужен утверждённый план непрерывности</Link> : null}
        {draft ? <>
          <Button disabled={busy || invalid || duplicate || stale || (approved && !correctionReason.trim())} onClick={() => void save()}>{busy ? "Сохранение…" : "Сохранить таблицу"}</Button>
          <Button variant="ghost" disabled={busy} onClick={() => { setDraft(null); setError(""); onDone?.(); }}>Отменить правки</Button>
        </> : null}
      </div>
      {draft ? <p role="status" className="text-sm text-muted">
        {stale ? "План изменился. Отмените правки и повторите их по актуальной таблице."
          : duplicate ? "Один процесс целиком можно включить только в одну строку. Для повторной проверки укажите часть процесса."
          : invalid ? "Заполните поля изменённых строк, включая процессы выбранных подразделений и границы частичной проверки."
          : approved && !correctionReason.trim() ? "Укажите причину корректировки выше."
          : excluded ? `Строк к исключению после сохранения: ${excluded}.` : "Изменения таблицы ещё не сохранены."}
      </p> : null}
      {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
    </div>
  );
}

/** Таблица плана проверок для просмотра и утверждения: номер, название, область, месяцы, статус. */
export function PlanReviewTable({ lines, year, progress }: { lines: PlanLine[]; year?: number; progress?: Map<number, PlanLineProgress> }) {
  const ordered = [...lines].sort((a, b) => a.position - b.position || a.id - b.id);
  if (!ordered.length) return <p className="text-sm text-muted">В версии нет проверок.</p>;
  return (
    <TableWrap>
      <thead><tr><Th>№</Th><Th>Проверка</Th><Th>Область</Th><Th>Месяцы</Th><Th>{progress ? "Статус / исполнение" : "Причина включения"}</Th></tr></thead>
      <tbody>
        {ordered.map((line, index) => {
          const state = progress?.get(line.id);
          return (
            <tr key={line.id}>
              <Td className="whitespace-nowrap tabular-nums">{line.code || String(index + 1)}</Td>
              <Td>
                <Link to="/plan/lines/$id" params={{ id: String(line.id) }} className={`font-medium ${linkClass}`}>{line.name}</Link>
                <span className="block text-xs text-muted">{line.continuityPlanId ? "Испытание непрерывности" : line.kind === "unplanned" ? "Внеплановая" : "Плановая"}</span>
              </Td>
              <Td><LineScope line={line} /></Td>
              <Td className="whitespace-nowrap">{lineMonths(line, year)}</Td>
              <Td>{progress ? (state ? <LineProgressBadge progress={state} exercise={Boolean(line.continuityPlanId)} /> : "—") : line.reason || "—"}</Td>
            </tr>
          );
        })}
      </tbody>
    </TableWrap>
  );
}
