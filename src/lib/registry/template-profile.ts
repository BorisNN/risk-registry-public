import {
  IT_FIELDS,
  IT_KEYCLOAK_KEY,
  IT_OBJECT_KINDS,
  IT_PYRUS_ID_KEY,
  IT_PYRUS_USER_KEY,
  OR_INCIDENT_FIELDS,
  type TemplateField,
} from "./template-catalog.ts";

const FIELDS: Record<"it" | "incident", TemplateField[]> = {
  it: IT_FIELDS,
  incident: OR_INCIDENT_FIELDS,
};

export function asRecord(value: unknown): Record<string, string> {
  let raw = value;
  if (typeof raw === "string") {
    try {
      raw = JSON.parse(raw);
    } catch {
      return {};
    }
  }
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return {};
  const out: Record<string, string> = {};
  for (const [key, item] of Object.entries(raw)) {
    const text = asText(item);
    if (text) out[key] = text;
  }
  return out;
}

function asText(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  if (typeof value === "boolean") return value ? "да" : "";
  return undefined;
}

/** Пустая строка стирает поле. Пропущенный ключ и неизвестный ключ не трогают запись. */
export function mergeTemplateValues(
  current: Record<string, string>,
  patch: unknown,
  entity: "it" | "incident",
): Record<string, string> {
  const fields = FIELDS[entity];
  const allowed = new Map(fields.map((field) => [field.key, field.max]));
  const next: Record<string, string> = {};
  for (const [key, value] of Object.entries(current)) {
    if (allowed.has(key) && value) next[key] = value;
  }
  if (!patch || typeof patch !== "object" || Array.isArray(patch)) return next;
  for (const [key, value] of Object.entries(patch)) {
    const max = allowed.get(key);
    const text = asText(value);
    if (max === undefined || text === undefined) continue;
    const clipped = text.trim().slice(0, max);
    if (clipped) next[key] = clipped;
    else delete next[key];
  }
  return next;
}

export function knownObjectKind(value: string): boolean {
  return value === "" || (IT_OBJECT_KINDS as readonly string[]).includes(value);
}

export function promoteItIdentity(attrs: Record<string, string>): { keycloakId: string; pyrusId: string } {
  return {
    keycloakId: attrs[IT_KEYCLOAK_KEY] ?? "",
    pyrusId: attrs[IT_PYRUS_USER_KEY] || attrs[IT_PYRUS_ID_KEY] || "",
  };
}

/** Поля шаблона, которые уже есть в карточке инцидента. Второй раз их не показываем. */
const INCIDENT_PROMOTED = new Set(["eventDate", "eventText", "externalNo", "assignee", "measureDue", "deadline", "detectedOn"]);

/** Эти поля заполняет СУРиВК на той же карточке, не отдельным шаблоном. */
export const SUR_INCIDENT_KEYS = ["surStatus", "regulatory", "report0420720"] as const;

export function incidentCardFields(): TemplateField[] {
  return OR_INCIDENT_FIELDS.filter((field) => !INCIDENT_PROMOTED.has(field.key));
}

/** Колонки карточки и ключи шаблона — одни и те же сведения. Пустая строка стирает оба. */
export function syncIncidentCard(
  card: Record<string, string>,
  core: { happenedOn: string; description: string; dueOn: string; assignee: string; externalNo: string },
): Record<string, string> {
  const next = { ...card };
  const write = (key: string, value: string) => {
    const text = value.trim();
    if (text) next[key] = text;
    else delete next[key];
  };
  write("eventDate", core.happenedOn);
  write("eventText", core.description);
  write("externalNo", core.externalNo);
  write("assignee", core.assignee);
  write("measureDue", core.dueOn);
  write("deadline", core.dueOn);
  return next;
}

/** Новая оценка в другой день сдвигает текущую в «предыдущую». В тот же день предыдущая не затирается. */
export function shiftAssessed(current: string, previous: string, today: string): { assessedOn: string; prevAssessedOn: string } {
  const day = today.slice(0, 10);
  const have = current.slice(0, 10);
  const prev = previous.slice(0, 10);
  if (!have || have === day) return { assessedOn: day, prevAssessedOn: prev };
  return { assessedOn: day, prevAssessedOn: have };
}

/** Срок инцидента: сначала срок мероприятия, иначе поле «Срок». */
export function incidentDue(card: Record<string, string>): string {
  return card.measureDue || card.deadline || "";
}

export function incidentAssignee(card: Record<string, string>): string {
  return card.assignee || "";
}

export function incidentExternalNo(card: Record<string, string>): string {
  return card.externalNo || "";
}
