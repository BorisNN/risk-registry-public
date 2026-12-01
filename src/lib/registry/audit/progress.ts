/**
 * Исполнение строки годового плана: какая часть области покрыта тематическими проверками,
 * идут ли они и не просрочено ли начало по плановому месяцу. Чистые функции без базы данных.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

export const MONTHS = ["январь", "февраль", "март", "апрель", "май", "июнь", "июль", "август", "сентябрь", "октябрь", "ноябрь", "декабрь"] as const;

export function monthLabel(month: number): string {
  return MONTHS[month - 1] ?? "—";
}

export function monthRange(start: number, end: number): string {
  return start === end ? monthLabel(start) : `${monthLabel(start)} — ${monthLabel(end)}`;
}

type ScopeLine = {
  continuityPlanId?: number;
  exerciseStartedOn?: string | null;
  exerciseCompletedOn?: string | null;
  id: number;
  startMonth: number;
  endMonth: number;
  processes: { id: string; name: string; controls: { id: string; included: boolean }[] }[];
};

export type AuditForProgress = {
  id: string;
  name: string;
  status: string;
  plannedStartOn: string | null;
  dueOn: string | null;
  startedOn: string | null;
  submittedOn: string | null;
  completedOn: string | null;
  lineIds: number[];
  processIds: string[];
  controlKeys: string[];
};

export const LINE_STATES = ["Тематическая проверка не создана", "Запланирована частично", "Запланирована", "Идёт", "Выполнена"] as const;
export type LineState = (typeof LINE_STATES)[number];

export type LineProgress = {
  state: LineState;
  processesTotal: number;
  processesCovered: number;
  controlsTotal: number;
  controlsCovered: number;
  uncovered: string[];
  audits: { id: string; name: string; plannedStartOn: string | null; dueOn: string | null; startedOn: string | null; completedOn: string | null; stage: string }[];
  overdueStart: boolean;
  overdueEnd: boolean;
};

export function auditStage(audit: { status: string; startedOn: string | null; submittedOn: string | null; completedOn: string | null }): string {
  if (audit.completedOn) return "Завершена";
  if (audit.submittedOn) return "Результаты у руководителя";
  if (audit.startedOn) return "Тестирование";
  if (audit.status === "Утверждён") return "План тестирования утверждён";
  return "Черновик плана тестирования";
}

function monthKey(year: number, month: number): string {
  return `${year}-${String(month).padStart(2, "0")}`;
}

/**
 * Покрытие строки: процесс покрыт, если входит хотя бы в одну связанную проверку; контроль — если включён в её тесты.
 * Начало просрочено, когда плановый месяц начала или точная дата начала связанной проверки прошли, а ни одна проверка строки не начата.
 * Окончание просрочено, когда месяц окончания прошёл, а строка не выполнена.
 */
export function lineProgress(line: ScopeLine, year: number, audits: AuditForProgress[], today: string): LineProgress {
  if (line.continuityPlanId) {
    const now = today.slice(0, 7);
    return {
      state: line.exerciseCompletedOn ? "Выполнена" : line.exerciseStartedOn ? "Идёт" : "Запланирована",
      processesTotal: line.processes.length, processesCovered: 0, controlsTotal: 0, controlsCovered: 0,
      uncovered: [], audits: [],
      overdueStart: !line.exerciseStartedOn && monthKey(year, line.startMonth) < now,
      overdueEnd: !line.exerciseCompletedOn && monthKey(year, line.endMonth) < now,
    };
  }
  const linked = audits.filter((audit) => (audit.lineIds ?? []).map(Number).includes(Number(line.id)));
  const processIds = new Set(linked.flatMap((audit) => audit.processIds ?? []));
  const controlKeys = new Set(linked.flatMap((audit) => audit.controlKeys ?? []));
  const controls = line.processes.flatMap((process) => process.controls.filter((control) => control.included).map((control) => `${process.id}:${control.id}`));
  const processesCovered = line.processes.filter((process) => processIds.has(process.id)).length;
  const full = line.processes.length > 0 && processesCovered === line.processes.length;
  const started = linked.some((audit) => audit.startedOn || audit.completedOn);
  const done = full && linked.length > 0 && linked.every((audit) => audit.completedOn);
  const state: LineState = !linked.length ? "Тематическая проверка не создана" : done ? "Выполнена" : started ? "Идёт" : full ? "Запланирована" : "Запланирована частично";
  const now = today.slice(0, 7);
  return {
    state,
    processesTotal: line.processes.length,
    processesCovered,
    controlsTotal: controls.length,
    controlsCovered: controls.filter((key) => controlKeys.has(key)).length,
    uncovered: line.processes.filter((process) => !processIds.has(process.id)).map((process) => process.name || process.id),
    audits: linked.map((audit) => ({ id: audit.id, name: audit.name, plannedStartOn: audit.plannedStartOn, dueOn: audit.dueOn,
      startedOn: audit.startedOn, completedOn: audit.completedOn, stage: auditStage(audit) })),
    // Точная дата начала из тематической проверки уточняет плановый месяц: прошла — начало просрочено.
    overdueStart: !started && (monthKey(year, line.startMonth) < now || linked.some((audit) => Boolean(audit.plannedStartOn) && String(audit.plannedStartOn) < today)),
    overdueEnd: !done && monthKey(year, line.endMonth) < now,
  };
}

type DiffLine = {
  continuityPlanId?: number;
  id: number;
  code?: string;
  name: string;
  position: number;
  startMonth: number;
  endMonth: number;
  kind?: string;
  reason: string;
  partialScope?: string;
  units?: string[];
  processes: { id: string; name: string }[];
};

function label(line: DiffLine): string {
  return line.code ? `${line.code} «${line.name}»` : `«${line.name}»`;
}

/**
 * Изменения версии плана относительно последней утверждённой: по строкам, номерам, срокам, подразделениям и процессам.
 * Контроли в годовом плане не выбираются (их подбирают в тематической проверке), поэтому в сравнении их нет.
 */
export function diffLines(prev: DiffLine[] | null, next: DiffLine[]): string[] {
  const out: string[] = [];
  if (!prev) {
    for (const line of next) out.push(`Включена строка ${label(line)} (${monthRange(line.startMonth, line.endMonth)})`);
    return out;
  }
  const before = new Map(prev.map((line) => [Number(line.id), line]));
  const after = new Map(next.map((line) => [Number(line.id), line]));
  const order = (list: DiffLine[]) => [...list].sort((a, b) => a.position - b.position || a.id - b.id).map((line) => Number(line.id));
  for (const line of next) {
    const old = before.get(Number(line.id));
    if (!old) {
      out.push(`Добавлена${line.kind === "unplanned" ? " внеплановая" : ""} строка ${label(line)} (${monthRange(line.startMonth, line.endMonth)})${line.reason ? `. Причина: ${line.reason}` : ""}`);
      continue;
    }
    if (old.name !== line.name) out.push(`Строка ${label(old)} переименована в «${line.name}»`);
    if ((old.code ?? "") && line.code && old.code !== line.code) out.push(`Номер «${line.name}»: ${old.code} → ${line.code}`);
    if (old.startMonth !== line.startMonth || old.endMonth !== line.endMonth) {
      out.push(`Сроки ${label(line)}: ${monthRange(old.startMonth, old.endMonth)} → ${monthRange(line.startMonth, line.endMonth)}`);
    }
    if ((old.partialScope ?? "") !== (line.partialScope ?? "")) out.push(`Границы проверки ${label(line)}: ${line.partialScope || "весь процесс"}`);
    if ((old.reason ?? "") !== (line.reason ?? "")) out.push(`Причина включения ${label(line)} изменена: ${line.reason || "—"}`);
    const oldUnits = new Set(old.units ?? []);
    const newUnits = new Set(line.units ?? []);
    for (const unit of newUnits) if (!oldUnits.has(unit)) out.push(`В ${label(line)} добавлено подразделение «${unit}»`);
    for (const unit of oldUnits) if (!newUnits.has(unit)) out.push(`Из ${label(line)} исключено подразделение «${unit}»`);
    const oldProcesses = new Set(old.processes.map((process) => process.id));
    const newProcesses = new Set(line.processes.map((process) => process.id));
    for (const process of line.processes) if (!oldProcesses.has(process.id)) out.push(`В ${label(line)} добавлен процесс «${process.name}»`);
    for (const process of old.processes) if (!newProcesses.has(process.id)) out.push(`Из ${label(line)} исключён процесс «${process.name}»`);
  }
  for (const line of prev) if (!after.has(Number(line.id))) out.push(`Исключена строка ${label(line)}`);
  const kept = (list: number[]) => list.filter((id) => before.has(id) && after.has(id));
  if (kept(order(prev)).join(",") !== kept(order(next)).join(",")) {
    out.push(`Изменена очерёдность: ${order(next).map((id) => label(after.get(id)!)).join(" → ")}`);
  }
  return out;
}

export type ScopeSet = {
  units: string[];
  processes: { id: string; name: string }[];
  exclusions?: Record<string, string>;
  exclusionNames?: Record<string, string>;
};

/** Изменения набора на год (шаг 1): какие процессы и подразделения добавлены или исключены. */
export function diffScope(prev: ScopeSet | null | undefined, next: ScopeSet): string[] {
  if (!prev) return [];
  const out: string[] = [];
  const oldUnits = new Set(prev.units ?? []);
  const newUnits = new Set(next.units ?? []);
  for (const unit of newUnits) if (!oldUnits.has(unit)) out.push(`В набор на год добавлено подразделение «${unit}»`);
  for (const unit of oldUnits) if (!newUnits.has(unit)) out.push(`Из набора на год исключено подразделение «${unit}»`);
  const oldProcesses = new Map((prev.processes ?? []).map((process) => [process.id, process.name]));
  const newProcesses = new Map((next.processes ?? []).map((process) => [process.id, process.name]));
  for (const [id, name] of newProcesses) if (!oldProcesses.has(id)) out.push(`В набор на год добавлен процесс «${name || id}»`);
  for (const [id, name] of oldProcesses) if (!newProcesses.has(id)) out.push(`Из набора на год исключён процесс «${name || id}»`);
  for (const [id, reason] of Object.entries(next.exclusions ?? {})) {
    if (prev.exclusions?.[id] !== reason) out.push(`Не включён «${next.exclusionNames?.[id] ?? id}»: ${reason}`);
  }
  for (const id of Object.keys(prev.exclusions ?? {})) {
    if (!Object.hasOwn(next.exclusions ?? {}, id)) out.push(`Отменено исключение «${prev.exclusionNames?.[id] ?? id}»`);
  }
  return out;
}

/** Номер проверки в плане: порядковый номер с двумя цифрами и год, например 01_2026. */
export function lineCode(seq: number, year: number): string {
  return `${String(seq).padStart(2, "0")}_${year}`;
}

/** Captures the editable state of a plan independently of audit progress. */
export function planTableSnapshot(status: string, version: number, lines: DiffLine[], exclusions: Record<string, string> = {}): string {
  return JSON.stringify([status, version, Object.entries(exclusions).sort(([a], [b]) => a.localeCompare(b)), lines.map(line => [
    line.id, line.code, line.name, line.position, line.startMonth, line.endMonth, line.kind, line.reason, line.partialScope ?? "", line.continuityPlanId ?? null,
    [...(line.units ?? [])].sort(), line.processes.map(process => process.id).sort(),
  ])]);
}
