/**
 * Правила сохраняемого реестра самооценки. Без базы: их проверяют тесты.
 *
 * Принятые решения (минимальная модель, без новой методики оценки рисков):
 * - Единица самооценки — явно включённая строка. Подпроцесс становится единицей
 *   только если его включили отдельно. Вложенные подпроцессы родительской строки
 *   в знаменатель не входят и своего статуса не получают.
 * - Отдельного назначения ответственного за самооценку нет. Колонка — «Владелец процесса».
 *   Включение в реестр владельца и исполнителя не меняет.
 * - «В работе» — явное начало или сохранение результата. Просмотр дату и статус не меняет.
 * - «Завершена» — серверная команда при непустом сохранённом выводе или комментарии.
 *   Заполненность карточки прогрессом не считается.
 * - Завершённая версия не редактируется. Пересмотр создаёт новую версию и оставляет
 *   прежний снимок. Дата assessedOn процесса сдвигается только при завершении строки
 *   процесса и не закрывает другой период.
 * - Правка глобального окна самооценки не создаёт и не переписывает период.
 */

export type EntityKind = "process" | "subprocess";
export type Inclusion = "active" | "excluded";
export type WorkState = "not_started" | "in_progress" | "completed";
export type SourceState = "active" | "archived" | "missing";
export type UnitRelation = "primary" | "member" | "context" | "none" | "unknown";

export type AssessAttention = { tone: "required" | "overdue" | "advice" | "archive"; text: string };

export type AssessSummary = {
  processes: number;
  subprocessUnits: number;
  nestedSubprocesses: number;
  units: number;
  excluded: number;
  notStarted: number;
  inProgress: number;
  completed: number;
};

export type Snapshot = {
  risks: { id: string; name: string }[];
  controls: { id: string; name: string }[];
  systems: { id: string; name: string }[];
  subprocesses: { id: string; name: string }[];
  capturedAt: string;
};

export type Drift = {
  hasSnapshot: boolean;
  currentHidden: boolean;
  addedRisks: { id: string; name: string }[];
  removedRisks: { id: string; name: string }[];
  addedControls: { id: string; name: string }[];
  removedControls: { id: string; name: string }[];
};

/** Изменение глобального окна не является новым периодом и не переписывает старый. */
export const WINDOW_EDIT_CREATES_PERIOD = false;

/** Обычная дата assessedOn сама по себе новый период не завершает. */
export function legacyDateCompletesPeriod(): false {
  return false;
}

export function assessedOnEffect(action: "view" | "start" | "save" | "complete" | "revise", kind: EntityKind): "shift-process" | "none" {
  if (action === "complete" && kind === "process") return "shift-process";
  return "none";
}

export function coverageNote(kind: EntityKind): string {
  if (kind === "subprocess") {
    return "Это отдельная единица самооценки: подпроцесс включён явно. Завершение родительского процесса её не закрывает и в его счётчик не входит.";
  }
  return "Единица — этот процесс. Подпроцессы без отдельной строки показаны в периметре и своего статуса самооценки не имеют.";
}

export function attentionOf(input: {
  inclusion: Inclusion;
  workState: WorkState;
  sourceState: SourceState;
  owner: string;
  hasAnyUnit: boolean;
  relation: UnitRelation;
  riskCount: number;
  controlCount: number;
  periodDue: string;
  today: string;
}): AssessAttention[] {
  if (input.inclusion === "excluded") return [];
  if (input.sourceState !== "active") {
    return [{
      tone: "archive",
      text: input.sourceState === "archived" ? "Источник в архиве" : "Источник недоступен",
    }];
  }
  const flags: AssessAttention[] = [];
  if (!input.owner.trim()) flags.push({ tone: "required", text: "Нет владельца" });
  if (!input.hasAnyUnit) flags.push({ tone: "required", text: "Подразделение не указано" });
  else if (input.relation === "none") flags.push({ tone: "advice", text: "Нет связи с выбранным подразделением" });
  if (input.workState !== "completed" && input.periodDue && input.today > input.periodDue) {
    flags.push({ tone: "overdue", text: "Срок периода прошёл, самооценка не завершена" });
  }
  if (!input.riskCount) flags.push({ tone: "advice", text: "Нет связанных рисков" });
  if (!input.controlCount) flags.push({ tone: "advice", text: "Нет связанных контролей" });
  return flags;
}

export function summarize(
  rows: { entityKind: EntityKind; inclusion: Inclusion; workState: WorkState }[],
  nestedSubprocesses: number,
): AssessSummary {
  const active = rows.filter((row) => row.inclusion === "active");
  const processes = active.filter((row) => row.entityKind === "process").length;
  const subprocessUnits = active.filter((row) => row.entityKind === "subprocess").length;
  return {
    processes,
    subprocessUnits,
    nestedSubprocesses,
    units: processes + subprocessUnits,
    excluded: rows.filter((row) => row.inclusion === "excluded").length,
    notStarted: active.filter((row) => row.workState === "not_started").length,
    inProgress: active.filter((row) => row.workState === "in_progress").length,
    completed: active.filter((row) => row.workState === "completed").length,
  };
}

export type IncludeAction = "insert" | "reinclude" | "skip";

export function planInclude(
  existing: { entityKind: EntityKind; entityId: string; inclusion: Inclusion }[],
  items: { kind: EntityKind; id: string }[],
): { kind: EntityKind; id: string; action: IncludeAction }[] {
  const seen = new Set<string>();
  const plan: { kind: EntityKind; id: string; action: IncludeAction }[] = [];
  for (const item of items) {
    const key = `${item.kind}:${item.id}`;
    if (!item.id || seen.has(key)) continue;
    seen.add(key);
    const row = existing.find((entry) => entry.entityKind === item.kind && entry.entityId === item.id);
    if (!row) plan.push({ ...item, action: "insert" });
    else if (row.inclusion === "excluded") plan.push({ ...item, action: "reinclude" });
    else plan.push({ ...item, action: "skip" });
  }
  return plan;
}

/** Повтор того же состава при устаревшей версии не создаёт вторую строку. */
export function versionGate(expected: number, actual: number, requestedAlreadyActive: boolean): "apply" | "idempotent" | "conflict" {
  if (expected === actual) return "apply";
  if (requestedAlreadyActive) return "idempotent";
  return "conflict";
}

export function transitionError(
  action: "view" | "start" | "save" | "complete" | "revise",
  state: WorkState,
  inclusion: Inclusion,
): string | null {
  if (action === "view") return null;
  if (inclusion === "excluded" && action !== "revise") return "Строка исключена из реестра";
  if (action === "start") {
    if (state === "completed") return "Завершённую строку возвращает в работу только пересмотр";
    return null;
  }
  if (action === "save") {
    if (state === "completed") return "Завершённый результат не переписывается. Нужен явный пересмотр";
    return null;
  }
  if (action === "complete") {
    if (inclusion !== "active") return "Исключённую строку нельзя завершить";
    return null;
  }
  if (state !== "completed") return "Пересмотр доступен только для завершённой строки";
  if (inclusion !== "active") return "Сначала верните строку в реестр";
  return null;
}

export function nextWorkState(action: "view" | "start" | "save" | "complete" | "revise", state: WorkState): WorkState {
  if (action === "view") return state;
  if (action === "start") return state === "not_started" ? "in_progress" : state;
  if (action === "save") return state === "completed" ? state : "in_progress";
  if (action === "complete") return "completed";
  if (action === "revise") return "in_progress";
  return state;
}

export function canComplete(text: string): boolean {
  return text.trim().length > 0;
}

export function exclusionNeedsReason(state: WorkState): boolean {
  return state !== "not_started";
}

export function driftOf(
  snapshot: Snapshot | null,
  current: { risks: { id: string; name: string }[]; controls: { id: string; name: string }[] } | null,
): Drift {
  const empty: Drift = {
    hasSnapshot: Boolean(snapshot),
    currentHidden: snapshot !== null && current === null,
    addedRisks: [],
    removedRisks: [],
    addedControls: [],
    removedControls: [],
  };
  if (!snapshot || !current) return empty;
  const added = (before: { id: string; name: string }[], after: { id: string; name: string }[]) =>
    after.filter((item) => !before.some((prev) => prev.id === item.id));
  const removed = (before: { id: string; name: string }[], after: { id: string; name: string }[]) =>
    before.filter((item) => !after.some((next) => next.id === item.id));
  return {
    hasSnapshot: true,
    currentHidden: false,
    addedRisks: added(snapshot.risks, current.risks),
    removedRisks: removed(snapshot.risks, current.risks),
    addedControls: added(snapshot.controls, current.controls),
    removedControls: removed(snapshot.controls, current.controls),
  };
}

export type RegistryFilter = {
  query: string;
  status: "active" | "not_started" | "in_progress" | "completed" | "excluded";
  attention: "all" | "any" | "required" | "overdue" | "advice" | "archive";
};

export type RowView = {
  id: string;
  entityKind: EntityKind;
  entityId: string;
  parentProcessId: string;
  inclusion: Inclusion;
  workState: WorkState;
  version: number;
  name: string;
  code: string;
  path: string;
  owner: string;
  ownerCaption: "Владелец процесса";
  riskCount: number;
  controlCount: number;
  systemCount: number;
  sourceState: SourceState;
  hasAnyUnit: boolean;
  relation: UnitRelation;
  attention: AssessAttention[];
  conclusion: string;
  comment: string;
  resultStatus: "" | "draft" | "completed";
  completedAt: string;
  authorLabel: string;
  excludeReason: string;
};

export type AssessPlace = {
  unitState: "none" | "one" | "many";
  units: { id: string; name: string }[];
  unitId: string;
  unitName: string;
  periods: { id: string; title: string; startsOn: string; dueOn: string; status: string }[];
  periodId: string;
  canOpenPeriod: boolean;
  canEdit: boolean;
  window: { from: string; due: string };
  registry: null | { id: string; version: number; summary: AssessSummary; rows: RowView[] };
};

export type RowDetail = {
  rowId: string;
  version: number;
  description: string;
  sourceState: SourceState;
  coverage: string;
  risks: { id: string; name: string }[];
  controls: { id: string; name: string }[];
  systems: { id: string; name: string }[];
  subprocesses: { id: string; name: string; separate: boolean }[];
  result: { status: string; conclusion: string; comment: string; completedAt: string; authorLabel: string } | null;
  history: { kind: string; reason: string; actorLabel: string; createdAt: string }[];
  drift: Drift;
};

export type AssessMutation =
  | { ok: true; place: AssessPlace }
  | { ok: false; conflict: true; message: string; place: AssessPlace };

export function filterRegistry<T extends {
  name: string;
  code: string;
  path: string;
  owner: string;
  entityId: string;
  inclusion: Inclusion;
  workState: WorkState;
  attention: AssessAttention[];
}>(rows: readonly T[], filter: RegistryFilter): { shown: T[]; activeTotal: number } {
  const activeTotal = rows.filter((row) => row.inclusion === "active").length;
  const needle = filter.query.trim().toLowerCase();
  const shown = rows.filter((row) => {
    if (filter.status === "excluded") {
      if (row.inclusion !== "excluded") return false;
    } else if (row.inclusion !== "active") return false;
    else if (filter.status !== "active" && row.workState !== filter.status) return false;
    if (filter.attention === "any" && row.attention.length === 0) return false;
    if (filter.attention !== "all" && filter.attention !== "any" && !row.attention.some((item) => item.tone === filter.attention)) return false;
    if (!needle) return true;
    return [row.name, row.code, row.path, row.owner, row.entityId].some((item) => item.toLowerCase().includes(needle));
  });
  return { shown, activeTotal };
}
