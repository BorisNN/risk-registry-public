export type EmployeeSourcePerson = {
  externalId: string;
  name: string;
  email: string;
  title: string;
  active: boolean;
  state: string;
};

export const MAX_EMPLOYEE_SNAPSHOT = 5000;

export function stringAttribute(value: unknown, max = 200): string {
  const text = typeof value === "string" ? value.trim() : "";
  if (text.length > max) throw new Error("Атрибут сотрудника превышает допустимую длину");
  return text;
}

export function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Источник вернул запись неверного формата");
  return value as Record<string, unknown>;
}

export function validateEmployeeSnapshot(people: EmployeeSourcePerson[]): EmployeeSourcePerson[] {
  if (people.length > MAX_EMPLOYEE_SNAPSHOT) throw new Error("Выборка превышает 5000 сотрудников");
  const seen = new Set<string>();
  for (const person of people) {
    if (!person.externalId || !person.name || typeof person.active !== "boolean" || !person.state || seen.has(person.externalId)) {
      throw new Error("Снимок содержит неполную запись или повторяющийся внешний ID");
    }
    seen.add(person.externalId);
  }
  return [...people].sort((a, b) => a.externalId.localeCompare(b.externalId, "en"));
}

export function pyrusPerson(value: unknown, bannedBlocks: boolean): EmployeeSourcePerson {
  const item = record(value);
  const id = typeof item.id === "number" && Number.isSafeInteger(item.id) && item.id > 0 ? String(item.id) : "";
  const banned = item.banned === true;
  const fired = item.fired === true;
  const employment = item.fired === undefined ? "employment-unknown" : fired ? "fired" : "employed";
  const access = item.banned === undefined ? "access-unknown" : banned ? "banned" : "access-allowed";
  return {
    externalId: id,
    name: stringAttribute([stringAttribute(item.last_name), stringAttribute(item.first_name)].filter(Boolean).join(" ")),
    email: stringAttribute(item.email), title: stringAttribute(item.position),
    active: !fired && (!banned || !bannedBlocks),
    state: `${employment}:${access}`,
  };
}

export function keycloakPerson(value: unknown, titleAttribute: string, nameAttribute: string): EmployeeSourcePerson {
  const item = record(value);
  if (typeof item.enabled !== "boolean") throw new Error("В ответе Keycloak отсутствует состояние пользователя");
  const attributes = item.attributes ? record(item.attributes) : {};
  const attr = (key: string) => Array.isArray(attributes[key]) ? stringAttribute(attributes[key][0]) : stringAttribute(attributes[key]);
  return {
    externalId: stringAttribute(item.id),
    name: (nameAttribute && attr(nameAttribute)) || stringAttribute([stringAttribute(item.lastName), stringAttribute(item.firstName)].filter(Boolean).join(" ")) || stringAttribute(item.username),
    email: stringAttribute(item.email), title: titleAttribute ? attr(titleAttribute) : "",
    active: item.enabled, state: item.enabled ? "enabled" : "disabled",
  };
}

export function adGuid(value: Uint8Array) {
  if (value.length !== 16) throw new Error("В AD отсутствует корректный objectGUID");
  const hex = (bytes: Uint8Array) => Array.from(bytes, byte => byte.toString(16).padStart(2, "0")).join("");
  return [
    hex(value.slice(0, 4).reverse()), hex(value.slice(4, 6).reverse()),
    hex(value.slice(6, 8).reverse()), hex(value.slice(8, 10)), hex(value.slice(10)),
  ].join("-");
}
