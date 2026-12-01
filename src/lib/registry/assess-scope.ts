/** Правила начального экрана самооценки. Без обращения к базе: их проверяют тесты. */

export type UnitRelation = "primary" | "member";
export type ShownRelation = UnitRelation | "context" | "none";

export type AssessUser = {
  id: string;
  label: string;
  email: string;
  unitIds: string[];
};

export type AssessRecord = {
  kind: "process" | "subprocess";
  id: string;
  parentId: string;
  name: string;
  code: string;
  path: string;
  owner: string;
  createdBy: string;
  assessedOn: string;
  prevAssessedOn: string;
  riskCount: number;
  controlCount: number;
  systemCount: number;
  relations: { unitId: string; relation: UnitRelation }[];
};

export type AssessHit = {
  kind: "process" | "subprocess";
  id: string;
  parentId: string;
  name: string;
  code: string;
  path: string;
  owner: string;
  assessedOn: string;
  prevAssessedOn: string;
  riskCount: number;
  controlCount: number;
  systemCount: number;
  relation: ShownRelation;
};

export function normalizeQuery(value: string) {
  return value.trim().replace(/\s+/g, " ").toLowerCase();
}

export function samePerson(owner: string, user: Pick<AssessUser, "label" | "email">) {
  const value = owner.trim().toLowerCase();
  if (!value) return false;
  const label = user.label.trim().toLowerCase();
  const email = user.email.trim().toLowerCase();
  return value === label || value === email;
}

/** Личное участие не считается связью подразделения. */
export function unitRelation(relations: { unitId: string; relation: UnitRelation }[], unitId: string): UnitRelation | "none" {
  if (!unitId) return "none";
  return relations.find((item) => item.unitId === unitId)?.relation ?? "none";
}

export function shownRelation(record: AssessRecord, records: AssessRecord[], unitId: string): ShownRelation {
  const own = unitRelation(record.relations, unitId);
  if (own !== "none") return own;
  if (record.kind !== "subprocess" || !unitId) return "none";
  const parent = records.find((item) => item.kind === "process" && item.id === record.parentId);
  if (parent && unitRelation(parent.relations, unitId) !== "none") return "context";
  return "none";
}

export function canSeeRecord(record: AssessRecord, user: AssessUser, orgWide: boolean, records: AssessRecord[]): boolean {
  if (orgWide) return true;
  if (record.relations.some((item) => user.unitIds.includes(item.unitId))) return true;
  if (record.kind === "process") return record.createdBy === user.id || samePerson(record.owner, user);
  const parent = records.find((item) => item.kind === "process" && item.id === record.parentId);
  if (!parent) return false;
  return parent.createdBy === user.id || samePerson(parent.owner, user) || parent.relations.some((item) => user.unitIds.includes(item.unitId));
}

export function matchesQuery(record: Pick<AssessRecord, "name" | "code" | "path" | "id">, query: string) {
  const needle = normalizeQuery(query);
  if (!needle) return true;
  return [record.name, record.code, record.path, record.id].some((item) => normalizeQuery(item).includes(needle));
}

export function filterAssess(input: {
  records: AssessRecord[];
  user: AssessUser;
  orgWide: boolean;
  scope: "unit" | "org";
  unitId: string;
  query: string;
  limit: number;
}) {
  const visible = input.records.filter((record) => canSeeRecord(record, input.user, input.orgWide, input.records));
  const scoped = visible.filter((record) => {
    if (input.scope === "org") return true;
    return shownRelation(record, visible, input.unitId) !== "none";
  });
  const found = scoped.filter((record) => matchesQuery(record, input.query));
  const limited = found.slice(0, Math.max(1, input.limit));
  const hits: AssessHit[] = limited.map((record) => ({
    kind: record.kind,
    id: record.id,
    parentId: record.parentId,
    name: record.name,
    code: record.code,
    path: record.path,
    owner: record.owner,
    assessedOn: record.assessedOn,
    prevAssessedOn: record.prevAssessedOn,
    riskCount: record.riskCount,
    controlCount: record.controlCount,
    systemCount: record.systemCount,
    relation: shownRelation(record, visible, input.unitId),
  }));
  return { hits, truncated: found.length > limited.length, total: found.length };
}

export function relationText(relation: ShownRelation, unitName: string) {
  if (!unitName) return "Рабочее подразделение не выбрано";
  if (relation === "primary") return `Основное ответственное подразделение: ${unitName}`;
  if (relation === "member") return `Участвует подразделение: ${unitName}`;
  if (relation === "context") return `Подпроцесс процесса подразделения «${unitName}». Отдельной связи нет.`;
  return `Нет связи с подразделением «${unitName}»`;
}

export function linkConfirm(kind: "process" | "subprocess", name: string, path: string, unitName: string) {
  if (kind === "subprocess") {
    return `Связать подпроцесс «${name}» (${path || "путь не указан"}) с подразделением «${unitName}»? Это участие подразделения, не ответственность за весь родительский процесс.`;
  }
  return `Связать процесс «${name}» с подразделением «${unitName}»?`;
}

/** Открытие не назначает владельца, связь и дату самооценки. */
export function openPlan() {
  return { assignsOwner: false, writesUnitLink: false, stampsAssessment: false };
}

export type CatalogBranch<T> = { process: T; children: T[] };
export type CatalogLoose<T> = { parentId: string; label: string; children: T[] };

/** Подпроцесс остаётся видимым, даже если родительский процесс не попал в выдачу. */
export function groupCatalogHits<T extends { kind: "process" | "subprocess"; id: string; parentId: string; name: string; path: string }>(hits: readonly T[]): {
  branches: CatalogBranch<T>[];
  loose: CatalogLoose<T>[];
} {
  const processes = hits.filter((hit) => hit.kind === "process");
  const processIds = new Set(processes.map((hit) => hit.id));
  const children = new Map<string, T[]>();
  const orphans = new Map<string, T[]>();
  for (const hit of hits) {
    if (hit.kind !== "subprocess") continue;
    const key = hit.parentId || "";
    const bucket = processIds.has(key) ? children : orphans;
    const list = bucket.get(key) ?? [];
    list.push(hit);
    bucket.set(key, list);
  }
  const byPath = (left: T, right: T) => left.path.localeCompare(right.path, "ru");
  return {
    branches: processes.map((process) => ({ process, children: (children.get(process.id) ?? []).slice().sort(byPath) })),
    loose: [...orphans.entries()].map(([parentId, subs]) => ({
      parentId,
      label: subs[0]?.path.split(" › ")[0] || "Родительский процесс вне выдачи",
      children: subs.slice().sort(byPath),
    })),
  };
}
