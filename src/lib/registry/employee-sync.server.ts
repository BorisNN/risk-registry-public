import { createHash, randomUUID, timingSafeEqual } from "node:crypto";
import { getSql, type Sql } from "@/lib/db";
import { parseAgentSnapshot, employeeSourceConfig, readEmployeeSource, type EmployeeSource } from "./employee-source.server";
import type { EmployeeSourcePerson } from "./employee-source";
import { revokeAccessOfInactiveEmployees } from "./access-revoke.server";

type Config = ReturnType<typeof employeeSourceConfig>;
type Employee = {
  id: string; name: string; email: string; title: string; provider: string; externalKey: string;
  sourceActive: boolean; state: string; version: number; externalId: string | null; hasIdentity: boolean;
};
type Change = {
  kind: "create" | "update" | "match" | "missing";
  previous?: Employee;
  person?: EmployeeSourcePerson;
  candidates?: { id: string; name: string; email: string }[];
  fields: string[];
};
type SyncPreview = {
  fingerprint: string;
  changes: Change[];
  total: number;
  disabled: number;
  reasons: string[];
  missingEmails: number;
  missingTitles: number;
};
const env = process.env;
const digest = (input: unknown) => createHash("sha256").update(JSON.stringify(input)).digest("hex");

function scopeSignature(config: Config) {
  return digest([
    config.provider, env.EMPLOYEE_PYRUS_LOGIN, env.EMPLOYEE_PYRUS_MEMBER_TYPES, env.EMPLOYEE_PYRUS_BANNED_BLOCKS, env.EMPLOYEE_PYRUS_READ_DETAILS,
    env.EMPLOYEE_KEYCLOAK_URL, env.EMPLOYEE_KEYCLOAK_REALM, env.EMPLOYEE_KEYCLOAK_SEARCH, env.EMPLOYEE_KEYCLOAK_NAME_ATTRIBUTE, env.EMPLOYEE_KEYCLOAK_TITLE_ATTRIBUTE,
    env.EMPLOYEE_AD_URL, env.EMPLOYEE_AD_BASE_DN, env.EMPLOYEE_AD_FILTER, env.EMPLOYEE_AD_NAME_ATTR, env.EMPLOYEE_AD_EMAIL_ATTR, env.EMPLOYEE_AD_TITLE_ATTR,
  ]);
}

async function admin(userId: string) {
  const access = await (await import("./store")).fetchAccess(userId);
  if (!access.isAdmin) throw new Error("Настройки синхронизации доступны администратору");
  return access;
}

function connection() {
  const config = employeeSourceConfig();
  if (!config.provider || config.missing.length) throw new Error("Заполните настройки источника сотрудников");
  return { ...config, provider: config.provider };
}

async function readPeople(sql: Sql, config: Config & { provider: EmployeeSource }): Promise<EmployeeSourcePerson[]> {
  if (config.provider !== "ad-agent") return readEmployeeSource();
  const [snapshot] = await sql<{ people: EmployeeSourcePerson[] }>`select people from employee_agent_snapshots
    where connection_id = ${config.connectionId} and received_at > now() - interval '24 hours'`;
  if (!snapshot) throw new Error("Актуальный снимок агента AD отсутствует");
  return snapshot.people;
}

async function log(sql: Sql, config: Config, status: string, actorLabel: string, counts = { created: 0, updated: 0, disabled: 0, blocked: 0 }, message = "") {
  await sql`insert into directory_runs (id, status, source, message, actor_label, created_n, updated_n, disabled_n, blocked_n)
    values (${randomUUID()}, ${status}, ${config.connectionId}, ${message}, ${actorLabel}, ${counts.created}, ${counts.updated}, ${counts.disabled}, ${counts.blocked})`;
}

function providerLabel(source: EmployeeSource) {
  return source === "ad-agent" ? "ad" : source;
}

async function buildPlan(sql: Sql, config: Config & { provider: EmployeeSource }, people: EmployeeSourcePerson[]) {
  const stored = await sql<Employee>`select e.id, e.name, e.email, e.title, e.provider, e.external_key as "externalKey",
    e.source_active as "sourceActive", e.source_state as state, e.ref_version as version, x.external_id as "externalId",
    exists(select 1 from employee_external_identities a where a.employee_id = e.id) as "hasIdentity"
    from employees e left join employee_external_identities x on x.employee_id = e.id and x.connection_id = ${config.connectionId}
    order by e.id, x.external_id`;
  const [last] = await sql<{ provider: string; signature: string; count: number }>`select provider, scope_signature as signature, last_count as count
    from employee_sync_connections where id = ${config.connectionId}`;
  if (last && last.provider !== providerLabel(config.provider)) throw new Error("Для другого поставщика задайте новый ID подключения");
  const byExternal = new Map(stored.filter(row => row.externalId).map(row => [row.externalId, row]));
  const present = new Set(people.map(item => item.externalId));
  const changes: Change[] = [];
  let disabled = 0;
  for (const person of people) {
    const prior = byExternal.get(person.externalId);
    if (prior) {
      const fields = [
        ...(prior.name === person.name ? [] : ["ФИО"]),
        ...(prior.email === person.email ? [] : ["Почта"]),
        ...(prior.title === person.title ? [] : ["Должность"]),
        ...(prior.state === person.state && prior.sourceActive === person.active ? [] : ["Состояние в источнике"]),
      ];
      if (fields.length) {
        changes.push({ kind: "update", previous: prior, person, fields });
        if (prior.sourceActive && !person.active) disabled += 1;
      }
      continue;
    }
    const email = person.email.toLowerCase();
    const candidates = stored.filter(row => !row.hasIdentity && (
      (row.provider === "local" && ((email && row.email.toLowerCase() === email) || row.name.toLowerCase() === person.name.toLowerCase())) ||
      (row.provider === providerLabel(config.provider) && row.externalKey === person.externalId)
    )).map(row => ({ id: row.id, name: row.name, email: row.email }));
    changes.push({ kind: candidates.length ? "match" : "create", person, fields: [], ...(candidates.length ? { candidates } : {}) });
  }
  for (const row of stored) {
    if (row.externalId && !present.has(row.externalId) && row.state !== "missing") {
      changes.push({ kind: "missing", previous: row, fields: ["Не найден в источнике"] });
      if (row.sourceActive) disabled += 1;
    }
  }
  const signature = scopeSignature(config);
  const reasons: string[] = [];
  if (!last) reasons.push("Первичная загрузка");
  if (last && last.signature !== signature) reasons.push("Изменилась область выборки или сопоставление полей");
  if (last?.count && people.length / last.count < config.minRatio) reasons.push("Выборка существенно сократилась");
  if (disabled > config.maxDisabled) reasons.push("Превышен порог деактиваций");
  if (changes.some(change => change.kind === "match")) reasons.push("Нужно подтвердить сопоставления");
  const autoMissing = env.EMPLOYEE_SYNC_AUTO_MISSING === "true";
  if (!autoMissing && changes.some(change => change.kind === "missing")) reasons.push("Сотрудники отсутствуют в полной выборке");
  // Fingerprints bind confirmation to the source payload, current versions, and selected scope.
  const preview: SyncPreview = {
    fingerprint: digest([config.connectionId, signature, people, stored, last ?? null, config.maxDisabled, config.minRatio, autoMissing]),
    total: people.length, changes, disabled, reasons,
    missingEmails: people.filter(person => !person.email).length,
    missingTitles: people.filter(person => !person.title).length,
  };
  return { preview, signature };
}

export async function employeeSyncSettings(userId: string) {
  await admin(userId);
  const config = employeeSourceConfig();
  const sql = await getSql();
  const [last] = await sql<{ date: string; count: number }>`select last_success_at::text as date, last_count as count
    from employee_sync_connections where id = ${config.connectionId}`;
  return { ...config, last: last ?? null };
}

export async function probeEmployeeSource(userId: string) {
  const access = await admin(userId);
  const config = connection();
  const sql = await getSql();
  let people: EmployeeSourcePerson[];
  try {
    people = await readPeople(sql, config);
  } catch {
    await log(sql, config, "error", access.label, undefined, "Не удалось получить полную выборку. Проверьте настройки, сеть и права чтения.");
    throw new Error("Не удалось получить полную выборку. Проверьте настройки, сеть и права чтения.");
  }
  await log(sql, config, "checked", access.label, undefined, `Получено записей: ${people.length}`);
  return { count: people.length, missingEmails: people.filter(person => !person.email).length, missingTitles: people.filter(person => !person.title).length };
}

async function lock(sql: Sql, id: string) {
  const [result] = await sql<{ locked: boolean }>`select pg_try_advisory_xact_lock(hashtext(${"employee-source:" + id})) as locked`;
  if (!result.locked) throw new Error("Синхронизация этого источника уже выполняется");
}

async function synchronize(actorLabel: string, options: { schedule?: boolean; fingerprint?: string; matches?: Record<string, string> }) {
  const config = connection();
  const root = await getSql();
  try {
    return await root.transaction(async sql => {
      await lock(sql, config.connectionId);
      if (options.schedule) {
        const [recent] = await sql`select id from directory_runs where source = ${config.connectionId}
          and status in ('scheduled', 'pending', 'error')
          and created_at > now() - ${config.intervalMinutes} * interval '1 minute' limit 1`;
        if (recent) return { result: "recent" as const };
      }
      const people = await readPeople(sql, config);
      await sql`lock table employees in share row exclusive mode`;
      const { preview, signature } = await buildPlan(sql, config, people);
      if (!options.schedule && options.fingerprint === undefined) return { result: "preview" as const, preview };
      if (options.fingerprint !== undefined && options.fingerprint !== preview.fingerprint) return { result: "stale" as const };
      if (options.schedule && preview.reasons.length) {
        await log(sql, config, "pending", actorLabel, { created: 0, updated: 0, disabled: 0, blocked: preview.changes.length }, preview.reasons.join(". "));
        return { result: "pending" as const };
      }
      const counters = await applyPlan(sql, config, preview, options.matches ?? {});
      await sql`insert into employee_sync_connections (id, provider, scope_signature, last_count)
        values (${config.connectionId}, ${providerLabel(config.provider)}, ${signature}, ${preview.total})
        on conflict (id) do update set scope_signature = excluded.scope_signature, last_count = excluded.last_count, last_success_at = now()`;
      await log(sql, config, options.schedule ? "scheduled" : "applied", actorLabel, counters, "Обработана полная выборка");
      return { result: "applied" as const, counters };
    });
  } catch {
    await log(root, config, "error", actorLabel, undefined, "Синхронизация прервана. Предыдущие данные сохранены.");
    throw new Error("Синхронизация прервана. Проверьте полную выборку, подключение и сопоставления.");
  }
}

async function applyPlan(sql: Sql, config: Config & { provider: EmployeeSource }, preview: SyncPreview, matches: Record<string, string>) {
  const counters = { created: 0, updated: 0, disabled: 0, blocked: 0 };
  const provider = providerLabel(config.provider);
  const used = new Set<string>();
  const missing: { id: string; version: number }[] = [];
  const writes: { id: string; version: number | null; create: boolean; name: string; email: string; title: string; externalId: string; active: boolean; state: string }[] = [];
  for (const change of preview.changes) {
    if (change.kind === "missing" && change.previous) {
      missing.push({ id: change.previous.id, version: change.previous.version });
      counters.disabled += 1;
      continue;
    }
    const person = change.person!;
    let id = change.previous?.id;
    if (change.kind === "match") {
      if (!Object.hasOwn(matches, person.externalId)) throw new Error("Укажите решение для кандидата");
      id = matches[person.externalId];
      if (id && !change.candidates?.some(row => row.id === id)) throw new Error("Недопустимое сопоставление");
    }
    if (id && used.has(id)) throw new Error("Недопустимое сопоставление");
    if (id) used.add(id);
    writes.push({ id: id || "", version: change.previous?.version ?? null, create: !id,
      name: person.name, email: person.email, title: person.title, externalId: person.externalId,
      active: person.active, state: person.state });
    if (id) {
      counters.updated += 1;
      if (change.previous?.sourceActive && !person.active) counters.disabled += 1;
    } else counters.created += 1;
  }
  // Reserve identifiers once; all writes still belong to the caller's atomic transaction.
  if (counters.created) {
    const [seq] = await sql<{ n: number }>`insert into id_seq (prefix, n) values ('EMP', ${counters.created})
      on conflict (prefix) do update set n = id_seq.n + excluded.n returning n`;
    let next = seq.n - counters.created;
    for (const row of writes) if (row.create) row.id = `EMP-${++next}`;
  }
  for (let offset = 0; offset < missing.length; offset += 500) {
    const batch = missing.slice(offset, offset + 500);
    const result = await sql`update employees e set source_active = false, source_state = 'missing', synced_at = now()
      from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb) as x(id text, version int)
      where e.id = x.id and e.ref_version = x.version returning e.id`;
    if (result.length !== batch.length) throw new Error("Запись уже изменилась");
  }
  for (let offset = 0; offset < writes.length; offset += 500) {
    const batch = writes.slice(offset, offset + 500);
    const created = batch.filter(row => row.create);
    const updated = batch.filter(row => !row.create);
    if (created.length) await sql`insert into employees
      (id, name, email, title, provider, source, external_key, source_active, source_state, synced_at)
      select x.id, x.name, x.email, x.title, ${provider}, 'directory', ${config.connectionId + ":"} || x."externalId", x.active, x.state, now()
      from jsonb_to_recordset(${JSON.stringify(created)}::jsonb)
        as x(id text, name text, email text, title text, "externalId" text, active boolean, state text)`;
    if (updated.length) {
      const result = await sql`update employees e set name = x.name, email = x.email, title = x.title,
        provider = ${provider}, source = 'directory', external_key = ${config.connectionId + ":"} || x."externalId",
        source_active = x.active, source_state = x.state, synced_at = now()
        from jsonb_to_recordset(${JSON.stringify(updated)}::jsonb)
          as x(id text, version int, name text, email text, title text, "externalId" text, active boolean, state text)
        where e.id = x.id and (x.version is null or e.ref_version = x.version) returning e.id`;
      if (result.length !== updated.length) throw new Error("Запись уже изменилась");
    }
    await sql`insert into employee_external_identities (employee_id, connection_id, external_id)
      select x.id, ${config.connectionId}, x."externalId" from jsonb_to_recordset(${JSON.stringify(batch)}::jsonb)
        as x(id text, "externalId" text) on conflict do nothing`;
  }
  // RR-153: сотрудник, отсутствующий или выключенный в источнике, теряет доступ в той же транзакции.
  const deactivated = [...missing.map(row => row.id), ...writes.filter(row => row.id && !row.active).map(row => row.id)];
  await revokeAccessOfInactiveEmployees(sql, deactivated, { id: `system:employee-sync:${config.connectionId}`, label: `Синхронизация каталога (${provider})` });
  return counters;
}

export async function previewEmployeeSync(userId: string) {
  const access = await admin(userId);
  const result = await synchronize(access.label, {});
  if (result.result !== "preview") throw new Error("Предпросмотр недоступен");
  return result.preview;
}

export async function confirmEmployeeSync(userId: string, fingerprint: string, matches: Record<string, string>) {
  const access = await admin(userId);
  const result = await synchronize(access.label, { fingerprint, matches });
  if (result.result !== "applied") throw new Error("Данные изменились. Повторите предпросмотр.");
  return result.counters;
}

export function authorizedEmployeeJob(request: Request, secret: string | undefined) {
  if (!secret || secret.length < 32) return false;
  const actual = Buffer.from(request.headers.get("authorization") ?? "", "utf8");
  const expected = Buffer.from(`Bearer ${secret}`, "utf8");
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

export async function runScheduledEmployeeSync(request: Request) {
  if (!authorizedEmployeeJob(request, env.EMPLOYEE_SYNC_JOB_TOKEN)) return new Response(null, { status: 401 });
  const settings = employeeSourceConfig();
  if (!settings.provider || settings.missing.length) return Response.json({ status: "unconfigured" }, { status: 409 });
  try {
    const result = await synchronize("Планировщик каталога", { schedule: true });
    return Response.json({ status: result.result });
  } catch {
    return Response.json({ status: "error" }, { status: 503 });
  }
}

export async function receiveEmployeeAgentSnapshot(request: Request) {
  if (!authorizedEmployeeJob(request, env.EMPLOYEE_AD_AGENT_TOKEN)) return new Response(null, { status: 401 });
  const config = employeeSourceConfig();
  if (config.provider !== "ad-agent" || config.missing.length) return Response.json({ status: "unconfigured" }, { status: 409 });
  try {
    if (!request.body) return new Response(null, { status: 400 });
    const reader = request.body.getReader();
    let size = 0;
    const decoder = new TextDecoder();
    let body = "";
    try {
      for (;;) {
        const part = await reader.read();
        if (part.done) break;
        size += part.value.length;
        if (size > 5_000_000) return new Response(null, { status: 413 });
        body += decoder.decode(part.value, { stream: true });
      }
    } finally {
      await reader.cancel();
    }
    const people = parseAgentSnapshot(JSON.parse(body + decoder.decode()));
    const sql = await getSql();
    await sql`insert into employee_agent_snapshots (connection_id, people)
      values (${config.connectionId}, ${JSON.stringify(people)}::jsonb)
      on conflict (connection_id) do update set people = excluded.people, received_at = now()`;
    return Response.json({ accepted: people.length }, { status: 202 });
  } catch {
    return Response.json({ status: "invalid_snapshot" }, { status: 400 });
  }
}

