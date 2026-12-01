export const REFERENCE_GROUPS = [
  { kind: "employee", title: "Сотрудники", used: "Владельцы объектов и участники процессов" },
  { kind: "direction", title: "Направления", used: "Область деятельности процесса" },
  { kind: "unit", title: "Подразделения", used: "Процессы, инциденты и самооценка" },
  { kind: "risk_type", title: "Типы рисков", used: "Карточки и фильтры рисков" },
  { kind: "risk_subtype", title: "Подтипы рисков", used: "Подтипы в карточке риска" },
  { kind: "control_type", title: "Типы контролей", used: "Карточки контролей" },
  { kind: "kri_type", title: "Типы индикаторов", used: "Карточки индикаторов" },
  { kind: "level", title: "Уровни", used: "Уровни риска до и после мер" },
  { kind: "status", title: "Статусы", used: "Карточки рисков" },
  { kind: "frequency", title: "Периодичность", used: "Карточки контролей и индикаторов" },
  { kind: "pd", title: "ПДн", used: "Признак обработки персональных данных" },
  { kind: "tp", title: "Технологические процессы", used: "Признак связи с технологическим процессом" },
] as const;
export type ReferenceKind = (typeof REFERENCE_GROUPS)[number]["kind"];
export type ReferenceRow = {
  id: string;
  kind: ReferenceKind;
  name: string;
  parent: string;
  active: boolean;
  version: number;
  changedAt: string;
  changedBy: string | null;
  employee?: { email: string; title: string; unitName: string; provider: string; externalId: string; state: string; available: boolean };
};
export type ReferenceInput = {
  kind: ReferenceKind;
  id?: string;
  version?: number;
  key?: string;
  name?: string;
  parent?: string;
  active?: boolean;
  line?: string;
  employee?: { email?: string; title?: string; provider?: string; externalId?: string; state?: string };
};
export type ReferenceFilter = {
  kind?: ReferenceKind;
  status?: "all" | "active" | "inactive";
  query?: string;
};
export function canEditReference(role: string, isAdmin: boolean, kind: ReferenceKind) {
  return isAdmin || (["sur", "sur_head"].includes(role) && ["risk_type", "risk_subtype"].includes(kind));
}
export function matchesReference(row: ReferenceRow, filter: ReferenceFilter) {
  return (!filter.kind || row.kind === filter.kind) &&
    (filter.status === "all" || !filter.status || (row.employee?.available ?? row.active) === (filter.status === "active")) &&
    (!filter.query || row.name.toLowerCase().includes(filter.query.trim().toLowerCase()));
}
