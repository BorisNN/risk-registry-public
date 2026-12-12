export type EnvLike = Record<string, string | undefined>;

export type EmployeeRow = {
  id: string;
  name: string;
  unit: string;
  email: string;
  title: string;
  active: boolean;
  provider: string;
  externalKey: string;
  managerEmployeeId: string;
};

export type DirectoryPerson = {
  externalKey: string;
  name: string;
  email: string;
  title: string;
  unitName: string;
  unitExternalKey: string;
  managerExternalKey: string;
  active: boolean;
  issuer: string;
  subject: string;
};

export type DirectoryGroup = { key: string; label: string; memberKeys: string[] };

export type DirectorySnapshot = {
  provider: "file" | "keycloak" | "ad";
  people: DirectoryPerson[];
  groups: DirectoryGroup[];
  authoritative: boolean;
};

export type SyncAction =
  | { op: "create"; person: DirectoryPerson }
  | { op: "update"; id: string; person: DirectoryPerson; changed: string[] }
  | { op: "link"; id: string; person: DirectoryPerson }
  | { op: "disable"; id: string; name: string };

export type SyncPlan = {
  actions: SyncAction[];
  distinguished: { name: string; keys: string[] }[];
  blocked: { reason: string; name: string }[];
};

const fold = (value: string) => value.trim().toLowerCase();
const clip = (value: unknown, max: number) => String(value ?? "").trim().slice(0, max);

export const DIRECTORY_REQUIREMENTS = [
  { key: "DIRECTORY_PROVIDER", label: "Источник каталога: keycloak или ad" },
  { key: "KEYCLOAK_ISSUER", label: "Адрес realm Keycloak для входа (OIDC)" },
  { key: "KEYCLOAK_CLIENT_ID", label: "Идентификатор клиента входа" },
  { key: "KEYCLOAK_CLIENT_SECRET", label: "Секрет клиента — только через защищённый канал, не в переписку" },
  { key: "BETTER_AUTH_URL", label: "Публичный адрес реестра" },
  { key: "DIRECTORY_ADMIN_URL", label: "Адрес чтения каталога (Admin API Keycloak или шлюз Active Directory)" },
  { key: "DIRECTORY_TOKEN", label: "Токен чтения каталога — только через защищённый канал" },
  { key: "DIRECTORY_UNIT_ATTRIBUTE", label: "Какой атрибут считать подразделением: department, OU или группа. Название само не выбирается" },
] as const;

export type DirectoryConnection = {
  status: "unconfigured" | "configured";
  title: string;
  provider: string;
  missing: string[];
  live: false;
};

/** Вход и каталог разделены. Наличие переменных не означает, что чтение AD уже работает. */
export function directoryConnection(env: EnvLike): DirectoryConnection {
  const provider = fold(env.DIRECTORY_PROVIDER ?? "");
  const known = provider === "keycloak" || provider === "ad";
  const missing = DIRECTORY_REQUIREMENTS.filter((item) => {
    if (item.key === "DIRECTORY_PROVIDER") return !known;
    if (provider === "ad" && (item.key === "KEYCLOAK_ISSUER" || item.key === "KEYCLOAK_CLIENT_ID" || item.key === "KEYCLOAK_CLIENT_SECRET")) return false;
    return !clip(env[item.key], 500);
  }).map((item) => item.label);
  const configured = known && missing.length === 0;
  return {
    status: configured ? "configured" : "unconfigured",
    title: configured
      ? "Параметры каталога указаны. Чтение сервера не включено, сотрудники не синхронизируются сами."
      : "Подключение не настроено",
    provider: known ? provider : "",
    missing,
    live: false,
  };
}

function personOf(raw: Record<string, unknown>): DirectoryPerson {
  return {
    externalKey: clip(raw.externalKey, 200),
    name: clip(raw.name, 200),
    email: clip(raw.email, 200).toLowerCase(),
    title: clip(raw.title, 200),
    unitName: clip(raw.unitName, 200),
    unitExternalKey: clip(raw.unitExternalKey, 200),
    managerExternalKey: clip(raw.managerExternalKey, 200),
    active: raw.active !== false,
    issuer: clip(raw.issuer, 300),
    subject: clip(raw.subject, 200),
  };
}

export function parseDirectorySnapshot(raw: unknown): DirectorySnapshot {
  const body = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const provider = body.provider === "keycloak" || body.provider === "ad" ? body.provider : "file";
  if (!Array.isArray(body.people) || body.people.length > 5000) throw new Error("В снимке нужен список сотрудников, не больше 5000");
  const people = body.people.map((item) => personOf((item ?? {}) as Record<string, unknown>));
  const groups = Array.isArray(body.groups) ? body.groups.slice(0, 500).map((item) => {
    const row = (item ?? {}) as Record<string, unknown>;
    const memberKeys = Array.isArray(row.memberKeys) ? row.memberKeys.map((key) => clip(key, 200)).filter(Boolean).slice(0, 5000) : [];
    return { key: clip(row.key, 200), label: clip(row.label, 200), memberKeys };
  }).filter((group) => group.key) : [];
  return { provider, people, groups, authoritative: body.authoritative === true };
}

function changedFields(row: EmployeeRow, person: DirectoryPerson): string[] {
  const changed: string[] = [];
  if (row.name !== person.name) changed.push("ФИО");
  if (fold(row.email) !== fold(person.email)) changed.push("почта");
  if (row.title !== person.title) changed.push("должность");
  if (row.unit !== person.unitName) changed.push("подразделение");
  if (row.active !== person.active) changed.push("активность");
  return changed;
}

export function planDirectorySync(stored: EmployeeRow[], people: DirectoryPerson[], options: { provider: string; authoritative: boolean; allowIdentityLink?: boolean }): SyncPlan {
  const provider = fold(options.provider) || "file";
  const actions: SyncAction[] = [];
  const blocked: { reason: string; name: string }[] = [];
  const seen = new Set<string>();
  const incoming = new Set<string>();
  const used = new Set<string>();
  const byKey = new Map<string, EmployeeRow[]>();
  for (const row of stored) {
    if (!row.externalKey) continue;
    const key = `${fold(row.provider)}|${row.externalKey}`;
    byKey.set(key, [...(byKey.get(key) ?? []), row]);
  }
  for (const source of people) {
    const person = { ...source, externalKey: source.externalKey.trim(), name: source.name.trim() };
    if (!person.externalKey || !person.name) {
      blocked.push({ reason: "Нет устойчивого ключа или ФИО. Запись не создана.", name: person.name || person.externalKey });
      continue;
    }
    if (seen.has(person.externalKey)) {
      blocked.push({ reason: "Ключ повторяется в снимке. Вторая запись не слита.", name: person.name });
      continue;
    }
    seen.add(person.externalKey);
    incoming.add(person.externalKey);
    const same = (byKey.get(`${provider}|${person.externalKey}`) ?? []).filter((row) => !used.has(row.id));
    if (same.length > 1) {
      blocked.push({ reason: "В реестре уже несколько записей с этим ключом. Слияние не выполнено.", name: person.name });
      continue;
    }
    if (same.length === 1) {
      used.add(same[0].id);
      const changed = changedFields(same[0], person);
      if (changed.length || person.managerExternalKey) actions.push({ op: "update", id: same[0].id, person, changed });
      continue;
    }
    if (stored.some((row) => row.externalKey === person.externalKey && fold(row.provider) !== provider)) {
      blocked.push({ reason: "Такой ключ уже есть у другого источника. Записи не слиты.", name: person.name });
      continue;
    }
    if (options.allowIdentityLink === false) {
      actions.push({ op: "create", person });
      continue;
    }
    const email = fold(person.email);
    const byEmail = email ? stored.filter((row) => !used.has(row.id) && !row.externalKey && fold(row.email) === email) : [];
    if (byEmail.length > 1) {
      blocked.push({ reason: "Несколько локальных записей с этой почтой. Слияние не выполнено.", name: person.name });
      continue;
    }
    if (byEmail.length === 1) {
      used.add(byEmail[0].id);
      actions.push({ op: "link", id: byEmail[0].id, person });
      continue;
    }
    const byName = stored.filter((row) => !used.has(row.id) && !row.externalKey && fold(row.name) === fold(person.name) && fold(row.unit) === fold(person.unitName) && (!row.email || !email || fold(row.email) === email));
    if (byName.length > 1) {
      blocked.push({ reason: "Несколько локальных однофамильцев в том же подразделении. Слияние не выполнено.", name: person.name });
      continue;
    }
    if (byName.length === 1) {
      used.add(byName[0].id);
      actions.push({ op: "link", id: byName[0].id, person });
      continue;
    }
    actions.push({ op: "create", person });
  }
  const names = new Map<string, string[]>();
  for (const person of people) {
    const name = fold(person.name);
    if (!name || !person.externalKey.trim()) continue;
    names.set(name, [...(names.get(name) ?? []), person.externalKey.trim()]);
  }
  const distinguished = [...names.entries()]
    .filter(([, keys]) => new Set(keys).size > 1)
    .map(([name, keys]) => ({ name, keys: [...new Set(keys)] }));
  if (options.authoritative) {
    for (const row of stored) {
      if (fold(row.provider) !== provider || !row.externalKey || !row.active) continue;
      if (!incoming.has(row.externalKey)) actions.push({ op: "disable", id: row.id, name: row.name });
    }
  }
  return { actions, distinguished, blocked };
}

export type OwnerText = { entity: string; id: string; field: string; raw: string; employeeId: string };
export type IdentityGap = OwnerText & { suggestion: string; reason: string };

export function classifyOwnerTexts(rows: OwnerText[], employees: { id: string; name: string }[]): { linked: number; unmatched: IdentityGap[]; ambiguous: IdentityGap[] } {
  const unmatched: IdentityGap[] = [];
  const ambiguous: IdentityGap[] = [];
  let linked = 0;
  for (const row of rows) {
    if (row.employeeId) {
      linked += 1;
      continue;
    }
    if (!row.raw.trim()) continue;
    const hits = employees.filter((item) => fold(item.name) === fold(row.raw));
    if (hits.length > 1) ambiguous.push({ ...row, suggestion: "", reason: "Несколько сотрудников с таким ФИО. Нужен явный выбор." });
    else if (hits.length === 1) unmatched.push({ ...row, suggestion: hits[0].id, reason: "Единственное совпадение ФИО не применено: его подтверждает администратор." });
    else unmatched.push({ ...row, suggestion: "", reason: "В каталоге нет сотрудника с таким ФИО." });
  }
  return { linked, unmatched, ambiguous };
}

export type AccountRef = { userId: string; email: string; role: string; admin: boolean; profiles: string[] };

export function previewRoleGrant(profile: string, memberEmails: string[], accounts: AccountRef[]) {
  const grant: { userId: string; email: string; from: string; to: string; kind: "role" | "profile" }[] = [];
  const already: { userId: string; email: string }[] = [];
  const waiting: string[] = [];
  const protectedAdmins: string[] = [];
  const seen = new Set<string>();
  for (const email of memberEmails.map(fold).filter(Boolean)) {
    if (seen.has(email)) continue;
    seen.add(email);
    const found = accounts.filter((account) => fold(account.email) === email);
    if (found.length !== 1) {
      waiting.push(email);
      continue;
    }
    const account = found[0];
    if (profile === "it" || profile === "is") {
      if (account.profiles.includes(profile)) already.push({ userId: account.userId, email: account.email });
      else grant.push({ userId: account.userId, email: account.email, from: account.profiles.join(", ") || "нет профиля", to: profile, kind: "profile" });
      continue;
    }
    if (account.admin) {
      protectedAdmins.push(account.email);
      continue;
    }
    if (account.role === profile) already.push({ userId: account.userId, email: account.email });
    else grant.push({ userId: account.userId, email: account.email, from: account.role || "нет роли", to: profile, kind: "role" });
  }
  return { grant, already, waiting, protected: protectedAdmins };
}

export const MATCH_FIELDS = {
  "process.owner": { table: "processes", column: "owner_employee_id" },
  "subprocess.owner": { table: "subprocesses", column: "owner_employee_id" },
  "risk.owner": { table: "risks", column: "owner_employee_id" },
  "control.owner": { table: "controls", column: "owner_employee_id" },
  "control.executor": { table: "controls", column: "executor_employee_id" },
  "kri.owner": { table: "kris", column: "owner_employee_id" },
  "recommendation.owner": { table: "recommendations", column: "owner_employee_id" },
  "incident.assignee": { table: "incidents", column: "assignee_employee_id" },
} as const;

export type MatchField = keyof typeof MATCH_FIELDS;

export function isMatchField(value: string): value is MatchField {
  return Object.prototype.hasOwnProperty.call(MATCH_FIELDS, value);
}

