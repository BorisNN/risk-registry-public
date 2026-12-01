/**
 * Год учёта, задания и строки работы самооценки. Без базы.
 *
 * Решения версии 3.0:
 * - Год хранится числом. Срок, название и глобальное окно год не задают и не меняют.
 * - Верхний уровень таблицы — только процессы. Подпроцесс вложен, даже если это отдельная единица.
 * - Годовой и внеплановый результаты не делят одну строку и не входят в прогресс друг друга.
 * - assessedOn — совместимая дата последнего завершения процесса. Она не закрывает другое задание или год.
 * - Просмотр не начинает работу. Сохранение черновика не завершает строку.
 * - Пустой состав не даёт 100%. Просрочка — признак, не статус.
 */

export type ReviewKind = "annual" | "unscheduled";
export type TaskStatus = "draft" | "issued" | "in_progress" | "completed" | "cancelled";
export type ScopeKind = "process" | "unit";
export type Coverage = "full" | "selected";
export type Inclusion = "active" | "excluded";
export type WorkState = "not_started" | "in_progress" | "completed";

export type WorkNode = {
  id: string;
  entityKind: "process" | "subprocess";
  entityId: string;
  parentProcessId: string;
  parentSubId?: string;
  parentName?: string;
  name: string;
  workUnit: boolean;
  inclusion: Inclusion;
  workState: WorkState;
};

export const ASSESSED_ON_RULE =
  "assessedOn сдвигается только при завершении строки процесса. Это не статус кампании: другое задание и другой год не закрываются. Внеплановое завершение годовой результат не меняет. Просмотр, начало и черновик дату не двигают.";

export const SNAPSHOT_FIELDS = [
  "process.id",
  "process.name",
  "process.code",
  "process.owner",
  "process.description",
  "risk.id",
  "risk.name",
  "risk.levelBefore",
  "risk.levelAfter",
  "risk.owner",
  "risk.status",
  "control.id",
  "control.name",
  "control.controlType",
  "control.frequency",
  "control.executor",
  "control.owner",
  "subprocess.id",
  "subprocess.name",
  "subprocess.owner",
] as const;

export function classifyPeriod(startsOn: string, dueOn: string): { year: number | null; classification: "annual" | "unclassified" } {
  const startYear = Number(startsOn.slice(0, 4));
  const dueYear = Number(dueOn.slice(0, 4));
  if (!Number.isInteger(startYear) || !Number.isInteger(dueYear) || startYear < 2000 || dueYear < 2000) {
    return { year: null, classification: "unclassified" };
  }
  if (startYear === dueYear) return { year: startYear, classification: "annual" };
  return { year: null, classification: "unclassified" };
}

/** Срок в следующем календарном году не переносит год учёта. */
export function yearAfterDue(year: number, _dueOn: string): number {
  return year;
}

export function canOrganizeRole(input: { isAdmin: boolean; role: string }): boolean {
  return input.isAdmin || input.role === "sur" || input.role === "sur_head";
}

/** act.assess не заменяет членство. Межподразделенческий доступ есть только у роли СУР или администратора. */
export function canReachUnit(input: { organize: boolean; member: boolean }): boolean {
  return input.organize || input.member;
}

export function canIssueTask(input: { organize: boolean; act: boolean }): boolean {
  return input.organize && input.act;
}

export function canWorkTarget(input: { organize: boolean; member: boolean; act: boolean }): boolean {
  if (!input.act && !input.organize) return false;
  if (input.organize && input.act) return true;
  return input.member && input.act;
}

export function ownerAssignment(matches: { userId: string; canWork: boolean }[]): { ok: true; userId: string } | { ok: false; message: string } {
  const unique = [...new Map(matches.map((item) => [item.userId, item])).values()];
  if (unique.length !== 1) {
    return { ok: false, message: "Владелец не сопоставлен одной учётной записи. Совпадение имени назначение не создаёт." };
  }
  if (!unique[0].canWork) {
    return { ok: false, message: "У найденного владельца нет доступа к работе. Назначение права не расширяет." };
  }
  return { ok: true, userId: unique[0].userId };
}

export function issueGaps(input: {
  kind: ReviewKind;
  reason: string;
  executorId: string;
  dueOn: string;
  startedOn: string;
  itemCount: number;
  executorCanWork: boolean;
}): string | null {
  if (!input.itemCount) return "Сначала сохраните непустой состав. Задание без процессов не выдаётся.";
  if (input.kind === "unscheduled" && !input.reason.trim()) return "Для внепланового пересмотра нужно основание.";
  if (!input.executorId) return "Выберите исполнителя.";
  if (!input.executorCanWork) return "Исполнитель не может работать с этим периметром. Выдача права не расширяет.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(input.dueOn) || !/^\d{4}-\d{2}-\d{2}$/.test(input.startedOn)) return "Укажите срок.";
  if (input.dueOn < input.startedOn) return "Срок не может быть раньше даты запуска.";
  return null;
}

export function coverageOf(selected: number, total: number, scope: ScopeKind): Coverage {
  if (scope === "process") return "selected";
  if (total > 0 && selected === total) return "full";
  return "selected";
}

export function coverageLabel(coverage: Coverage): string {
  return coverage === "full" ? "Все объекты состава" : "Выбранные объекты состава";
}

export function countsTowardAnnual(kind: ReviewKind): boolean {
  return kind === "annual";
}

export function taskProgress(rows: { inclusion: Inclusion; workState: WorkState; workUnit: boolean }[]): {
  active: number;
  completed: number;
  percent: number | null;
  label: string;
} {
  const activeRows = rows.filter((row) => row.workUnit && row.inclusion === "active");
  const completed = activeRows.filter((row) => row.workState === "completed").length;
  if (!activeRows.length) {
    return { active: 0, completed: 0, percent: null, label: "Нет действующих строк. Завершение на 100% не ставится." };
  }
  const percent = Math.round((completed / activeRows.length) * 100);
  return { active: activeRows.length, completed, percent, label: `${completed} из ${activeRows.length}` };
}

export function completeTaskDecision(rows: { inclusion: Inclusion; workState: WorkState; workUnit: boolean }[]): "complete" | "cancel-instead" | "open" {
  const units = rows.filter((row) => row.workUnit);
  const active = units.filter((row) => row.inclusion === "active");
  if (!active.length) return units.length ? "cancel-instead" : "open";
  if (active.every((row) => row.workState === "completed")) return "complete";
  return "open";
}

export function isOverdue(status: TaskStatus, dueOn: string, today: string): boolean {
  if (status === "completed" || status === "cancelled") return false;
  return Boolean(dueOn) && today > dueOn;
}

export function parallelDecision(input: { sameRequest: boolean; overlaps: number; confirm: boolean }): "idempotent" | "confirm" | "allow" {
  if (input.sameRequest) return "idempotent";
  if (input.overlaps > 0 && !input.confirm) return "confirm";
  return "allow";
}

export function dueChangePlan(year: number, dueOn: string, startedOn: string, reason: string): { ok: true; year: number } | { ok: false; message: string } {
  if (!reason.trim()) return { ok: false, message: "Укажите основание изменения срока." };
  if (dueOn < startedOn) return { ok: false, message: "Срок не может быть раньше даты запуска." };
  return { ok: true, year };
}

/** Storage can retain a parent for historical references without presenting it as an object in scope. */
export function isAssessmentObject(row: Pick<WorkNode, "entityKind" | "workUnit">): boolean {
  return row.entityKind === "subprocess" || row.workUnit;
}

export function assessmentRows<T extends Pick<WorkNode, "entityKind" | "workUnit">>(rows: readonly T[]): T[] {
  return rows.filter(isAssessmentObject);
}

/** Обновление строки не подменяет комментарий, который ещё не сохранили. */
export function nextWorkDraft<T extends { conclusion: string; comment: string }>(
  draft: T,
  row: { conclusion: string; comment: string },
  fresh: { conclusion: string; comment: string } | undefined,
  saved: boolean,
): T | { conclusion: string; comment: string } {
  const unsaved = draft.conclusion !== row.conclusion || draft.comment !== row.comment;
  if (fresh && (saved || !unsaved)) return { conclusion: fresh.conclusion, comment: fresh.comment };
  return draft;
}

export type CompositionItem = { kind: "process" | "subprocess"; id: string; workUnit?: boolean };
export type CompositionBranch = {
  processId: string;
  children: { id: string; parentId: string; name: string; code: string; path: string; owner: string }[];
  archived: number;
};
export type CompositionInput = {
  year?: number;
  unitId?: string;
  reviewKind?: string;
  registryId?: string;
  expectedVersion?: number;
  items?: CompositionItem[];
  branches?: { processId: string; childIds: string[] }[];
};

export function sameBranch(actual: readonly string[], expected: readonly string[]) {
  const ids = new Set(expected);
  return actual.length === expected.length && ids.size === expected.length && actual.every((id) => ids.has(id));
}

export function coveredSubprocesses(root: string, rows: readonly { id: string; parentId: string; workUnit: boolean; excluded: boolean }[]) {
  const eligible = rows.filter((row) => !row.excluded);
  const ids = new Set(eligible.map((row) => row.id));
  const groups = new Map<string, string[]>();
  for (const row of eligible) {
    if (row.workUnit) continue;
    const parent = ids.has(row.parentId) ? row.parentId : "";
    const siblings = groups.get(parent) ?? [];
    siblings.push(row.id);
    groups.set(parent, siblings);
  }
  const covered = new Set([root]);
  const queue = [root];
  for (let i = 0; i < queue.length; i++) {
    for (const id of groups.get(queue[i]) ?? []) {
      if (covered.has(id)) continue;
      covered.add(id);
      queue.push(id);
    }
  }
  return [...covered];
}

export type LevelSnap = { id: string; name: string; levelBefore: string; levelAfter: string };

export function levelDrift(snapshot: LevelSnap[] | null, current: LevelSnap[] | null): { id: string; name: string; was: string; now: string }[] {
  if (!snapshot || !current) return [];
  const changed: { id: string; name: string; was: string; now: string }[] = [];
  for (const prev of snapshot) {
    const next = current.find((item) => item.id === prev.id);
    if (!next) continue;
    if (next.levelBefore !== prev.levelBefore || next.levelAfter !== prev.levelAfter) {
      changed.push({
        id: prev.id,
        name: next.name || prev.name,
        was: `${prev.levelBefore} → ${prev.levelAfter}`,
        now: `${next.levelBefore} → ${next.levelAfter}`,
      });
    }
  }
  return changed;
}

export function annualTotals(tasks: { kind: ReviewKind; rows: { inclusion: Inclusion; workState: WorkState; workUnit: boolean }[] }[]): { active: number; completed: number } {
  const rows = tasks.filter((task) => countsTowardAnnual(task.kind)).flatMap((task) => task.rows);
  const progress = taskProgress(rows);
  return { active: progress.active, completed: progress.completed };
}

export type CycleTask = {
  id: string;
  year: number;
  kind: ReviewKind;
  scopeKind: ScopeKind;
  unitId: string;
  unitName: string;
  processId: string;
  coverage: Coverage;
  coverageText: string;
  reason: string;
  note: string;
  initiatorId: string;
  initiatorLabel: string;
  executorId: string;
  executorLabel: string;
  startedOn: string;
  dueOn: string;
  status: TaskStatus;
  overdue: boolean;
  progress: string;
  percent: number | null;
  version: number;
  priorTaskId: string;
  registryId: string;
  mine: boolean;
};

export type CycleRow = {
  id: string;
  registryRowId: string;
  entityKind: "process" | "subprocess";
  entityId: string;
  parentProcessId: string;
  parentSubId?: string;
  parentName?: string;
  name: string;
  code: string;
  owner: string;
  path: string;
  workUnit: boolean;
  inclusion: Inclusion;
  workState: WorkState;
  version: number;
  riskCount: number;
  controlCount: number;
  conclusion: string;
  comment: string;
  sourceState: "active" | "archived" | "missing";
  attention: string[];
  unitLinked: boolean;
};

export type CycleRegistry = {
  id: string;
  version: number;
  kind: ReviewKind;
  year: number;
  rows: CycleRow[];
  historicalResults: number;
};

export type CyclePlace = {
  year: number;
  canOrganize: boolean;
  canEdit: boolean;
  memberUnitIds: string[];
  units: { id: string; name: string; member: boolean }[];
  unitId: string;
  unitName: string;
  campaign: null | { id: string; year: number; suggestedDue: string };
  registry: CycleRegistry | null;
  unscheduled: { id: string; version: number; workUnits: number }[];
  tasks: CycleTask[];
  unclassified: { id: string; title: string; startsOn: string; dueOn: string }[];
  task: null | { card: CycleTask; rows: CycleRow[]; topCount: number; nestedCount: number; workUnits: number };
  window: { from: string; due: string };
};

export type ExistingTaskHint = { id: string; kind: ReviewKind; status: TaskStatus; dueOn: string; reason: string };

export type CycleMutation =
  | { ok: true; place: CyclePlace }
  | { ok: false; conflict?: boolean; needsConfirm?: boolean; message: string; existing?: ExistingTaskHint[]; place?: CyclePlace };

export type ExecutorOption = { id: string; label: string; hint: string };

export type WorkDetail = {
  rowId: string;
  version: number;
  description: string;
  sourceState: "active" | "archived" | "missing";
  coverage: string;
  subprocesses: { id: string; name: string; separate: boolean }[];
  risks: { id: string; name: string; levelBefore: string; levelAfter: string; linkIds: number[]; canUnlink: boolean; shared: boolean }[];
  controls: { id: string; name: string; riskLinks: { linkId: number; riskId: string; riskName: string }[]; processLinkIds: number[]; canUnlink: boolean; shared: boolean }[];
  systems: { id: string; name: string; linkIds: number[]; canUnlink: boolean; shared: boolean }[];
  outsource: { id: string; name: string; linkIds: number[]; canUnlink: boolean; shared: boolean }[];
  kris: { id: string; name: string; links: { linkId: number; riskId: string; riskName: string }[]; canUnlink: boolean; shared: boolean }[];
  visibility: { risks: boolean; controls: boolean; assets: boolean };
  result: { status: string; conclusion: string; comment: string; completedAt: string; authorLabel: string } | null;
  history: { kind: string; reason: string; actorLabel: string; createdAt: string }[];
  levelChanges: { id: string; name: string; was: string; now: string }[];
  otherTasks: { id: string; kind: ReviewKind; status: TaskStatus; dueOn: string }[];
  currentHidden: boolean;
};

