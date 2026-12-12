import { revokeAccessOfInactiveEmployees } from "./access-revoke.server";
import { getSql, type Sql } from "@/lib/db";
import {
  MATCH_FIELDS,
  classifyOwnerTexts,
  directoryConnection,
  isMatchField,
  parseDirectorySnapshot,
  planDirectorySync,
  previewRoleGrant,
  type DirectoryPerson,
  type EmployeeRow,
  type MatchField,
} from "./directory.ts";

const PROFILES = new Set(["owner", "sur", "sur_head", "auditor", "eio", "it", "is"]);

async function nextId(sql: Sql, prefix: string) {
  const row = (await sql`
    insert into id_seq (prefix, n) values (${prefix}, 1)
    on conflict (prefix) do update set n = id_seq.n + 1
    returning n
  `)[0] as { n?: number } | undefined;
  return `${prefix}-${row?.n ?? 1}`;
}

async function requireAdmin(userId: string) {
  const access = await (await import("./store")).fetchAccess(userId);
  if (!access.isAdmin) throw new Error("Каталог сотрудников ведёт администратор");
  return access;
}

async function readEmployees(sql: Sql): Promise<EmployeeRow[]> {
  return sql<EmployeeRow>`
    select id, name, unit, email, title, active, provider, external_key as "externalKey",
           coalesce(manager_employee_id, '') as "managerEmployeeId"
    from employees
  `;
}

function counts(actions: { op: string }[]) {
  return {
    created: actions.filter((item) => item.op === "create").length,
    updated: actions.filter((item) => item.op === "update" || item.op === "link").length,
    disabled: actions.filter((item) => item.op === "disable").length,
  };
}

export async function directoryAdmin(userId: string) {
  await requireAdmin(userId);
  const sql = await getSql();
  const connection = directoryConnection(process.env);
const [runs, notes, mappings, acting, employees, owners] = await Promise.all([
    sql<{ id: string; status: string; source: string; message: string; created: number; updated: number; disabled: number; blocked: number; actorLabel: string; createdAt: string }>`select id, status, source, message, created_n as "created", updated_n as "updated", disabled_n as "disabled", blocked_n as "blocked", actor_label as "actorLabel", created_at::text as "createdAt" from directory_runs order by created_at desc limit 5`,
    sql<{ runId: string; kind: string; detail: string }>`select run_id as "runId", kind, detail from directory_notes order by id desc limit 40`,
    sql<{ id: string; sourceKind: string; sourceKey: string; sourceLabel: string; profile: string; scope: string; status: string; version: number; confirmedLabel: string; validFrom: string; validTo: string; note: string }>`select id, source_kind as "sourceKind", source_key as "sourceKey", source_label as "sourceLabel", profile, scope, status, version, confirmed_label as "confirmedLabel", valid_from as "validFrom", valid_to as "validTo", note from role_mappings order by updated_at desc`,
    sql<{ id: string; employeeId: string; coversEmployeeId: string; scope: string; validFrom: string; validTo: string; reason: string }>`select id, employee_id as "employeeId", covers_employee_id as "coversEmployeeId", scope, valid_from as "validFrom", valid_to as "validTo", reason from acting_assignments order by valid_to desc, id`,
    readEmployees(sql),
    ownerTexts(sql),
  ]);
  const inactive = employees.filter((item) => !item.active).map((item) => item.id);
  const reassign = inactive.length ? await openTasks(sql, inactive) : [];
  return {
    connection,
    runs,
    notes,
    mappings,
    acting,
    employees: employees.map((item) => ({ id: item.id, name: item.name, unit: item.unit, email: item.email, active: item.active, provider: item.provider })),
    gaps: classifyOwnerTexts(owners, employees),
    reassign,
  };
}

async function ownerTexts(sql: Sql) {
  const [processes, subprocesses, risks, controls, executors, kris, recommendations, incidents] = await Promise.all([
    sql<{ id: string; raw: string; employeeId: string }>`select id, owner as raw, coalesce(owner_employee_id, '') as "employeeId" from processes where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, owner as raw, coalesce(owner_employee_id, '') as "employeeId" from subprocesses where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, owner as raw, coalesce(owner_employee_id, '') as "employeeId" from risks where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, owner as raw, coalesce(owner_employee_id, '') as "employeeId" from controls where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, executor as raw, coalesce(executor_employee_id, '') as "employeeId" from controls where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, owner as raw, coalesce(owner_employee_id, '') as "employeeId" from kris where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, owner as raw, coalesce(owner_employee_id, '') as "employeeId" from recommendations where archived_at is null`,
    sql<{ id: string; raw: string; employeeId: string }>`select id, assignee as raw, coalesce(assignee_employee_id, '') as "employeeId" from incidents where archived_at is null`,
  ]);
  const pack = (entity: string, field: string, rows: { id: string; raw: string; employeeId: string }[]) => rows.map((row) => ({ entity, id: row.id, field, raw: row.raw, employeeId: row.employeeId }));
  return [
    ...pack("process", "owner", processes),
    ...pack("subprocess", "owner", subprocesses),
    ...pack("risk", "owner", risks),
    ...pack("control", "owner", controls),
    ...pack("control", "executor", executors),
    ...pack("kri", "owner", kris),
    ...pack("recommendation", "owner", recommendations),
    ...pack("incident", "assignee", incidents),
  ];
}

async function openTasks(sql: Sql, ids: string[]) {
  return sql<{ entity: string; id: string; name: string }>`
    select 'recommendation' as entity, id, title as name from recommendations
    where archived_at is null and owner_employee_id = any(${ids}::text[]) and status not in ('Подтверждена', 'Отклонена')
    union all
    select 'incident', id, name from incidents
    where archived_at is null and assignee_employee_id = any(${ids}::text[])
  `;
}

export async function probeDirectory(userId: string) {
  const access = await requireAdmin(userId);
  const connection = directoryConnection(process.env);
  const sql = await getSql();
  const id = await nextId(sql, "DIR");
  const message = connection.status === "unconfigured"
    ? "Подключение не настроено. Сотрудники не изменены и не удалены."
    : "Параметры указаны, но чтение каталога с сервера не включено. Сотрудники не изменены.";
  await sql`
    insert into directory_runs (id, status, source, message, actor_label)
    values (${id}, 'skipped', ${connection.provider || "none"}, ${message}, ${access.label})
  `;
  return { id, connection, message };
}

export async function applyDirectorySnapshot(userId: string, raw: unknown) {
  const access = await requireAdmin(userId);
  if (process.env.EMPLOYEE_SOURCE && process.env.EMPLOYEE_DIRECTORY_MODE === "centralized") {
    throw new Error("В централизованном режиме сотрудников создаёт источник");
  }
  const snapshot = parseDirectorySnapshot({ ...(raw && typeof raw === "object" ? raw : {}), provider: "file", authoritative: false });
  const sql = await getSql();
  const stored = await readEmployees(sql);
  const plan = planDirectorySync(stored, snapshot.people, { provider: snapshot.provider, authoritative: snapshot.authoritative, allowIdentityLink: false });
  const idByKey = new Map(stored.filter((row) => row.externalKey).map((row) => [`${row.provider}|${row.externalKey}`, row.id]));
  const disabled: string[] = [];
  await sql.transaction(async (tx) => {
    for (const action of plan.actions) {
      if (action.op === "disable") {
        await tx`update employees set active = false, synced_at = now() where id = ${action.id}`;
        disabled.push(action.id);
        continue;
      }
      const person = action.person;
      if (action.op === "create") {
        const id = await nextId(tx, "EMP");
        await tx`
          insert into employees (id, name, unit, email, title, active, provider, external_key, issuer, subject, unit_key, source, synced_at)
          values (${id}, ${person.name}, ${person.unitName}, ${person.email}, ${person.title}, ${person.active}, ${snapshot.provider},
                  ${person.externalKey}, ${person.issuer}, ${person.subject}, ${person.unitExternalKey}, 'directory', now())
        `;
        idByKey.set(`${snapshot.provider}|${person.externalKey}`, id);
        continue;
      }
      await tx`
        update employees set name = ${person.name},
          unit = case when ${person.unitName} <> '' then ${person.unitName} else unit end,
          email = case when ${person.email} <> '' then ${person.email} else email end,
          title = ${person.title}, active = ${person.active}, provider = ${snapshot.provider}, external_key = ${person.externalKey},
          issuer = case when ${person.issuer} <> '' then ${person.issuer} else issuer end,
          subject = case when ${person.subject} <> '' then ${person.subject} else subject end,
          unit_key = case when ${person.unitExternalKey} <> '' then ${person.unitExternalKey} else unit_key end,
          source = 'directory', synced_at = now()
        where id = ${action.id}
      `;
      idByKey.set(`${snapshot.provider}|${person.externalKey}`, action.id);
    }
    for (const action of plan.actions) {
      if (action.op === "disable" || !action.person.managerExternalKey) continue;
      const self = idByKey.get(`${snapshot.provider}|${action.person.externalKey}`) ?? "";
      const manager = idByKey.get(`${snapshot.provider}|${action.person.managerExternalKey}`) ?? "";
      if (manager && manager !== self) await tx`update employees set manager_employee_id = ${manager} where id = ${self}`;
    }
    for (const group of snapshot.groups) {
      await tx`
        insert into directory_groups (key, label, provider) values (${group.key}, ${group.label}, ${snapshot.provider})
        on conflict (key) do update set label = ${group.label}, provider = ${snapshot.provider}
      `;
      await tx`delete from directory_group_members where group_key = ${group.key}`;
      for (const key of group.memberKeys) {
        const employeeId = idByKey.get(`${snapshot.provider}|${key}`);
        if (employeeId) await tx`insert into directory_group_members (group_key, employee_id) values (${group.key}, ${employeeId}) on conflict do nothing`;
      }
    }
    if (snapshot.authoritative) {
      const keys = snapshot.groups.map((group) => group.key);
      await tx`delete from directory_groups where provider = ${snapshot.provider} and not (key = any(${keys.length ? keys : ["__none__"]}::text[]))`;
    }
    await attachEmployeeUnits(tx);
    // RR-153: выключенные снимком сотрудники теряют доступ в той же транзакции.
    const inactive = plan.actions.flatMap((action) => action.op === "disable" ? [action.id] : (action.op === "update" || action.op === "link") && !action.person.active ? [action.id] : []);
    await revokeAccessOfInactiveEmployees(tx, inactive, { id: userId, label: access.label });
  });
  const tally = counts(plan.actions);
  const runId = await nextId(sql, "DIR");
  await sql`
    insert into directory_runs (id, status, source, message, created_n, updated_n, disabled_n, blocked_n, actor_label)
    values (${runId}, 'applied', ${snapshot.provider}, ${"Применён снимок файла. Это не чтение Active Directory или Keycloak."},
            ${tally.created}, ${tally.updated}, ${tally.disabled}, ${plan.blocked.length}, ${access.label})
  `;
  for (const item of plan.blocked) await sql`insert into directory_notes (run_id, kind, detail) values (${runId}, 'blocked', ${`${item.name}: ${item.reason}`})`;
  for (const item of plan.distinguished) await sql`insert into directory_notes (run_id, kind, detail) values (${runId}, 'namesake', ${`${item.name}: ключи ${item.keys.join(", ")}. Записи не слиты.`})`;
  const reassign = disabled.length ? await openTasks(sql, disabled) : [];
  for (const item of reassign) await sql`insert into directory_notes (run_id, kind, detail) values (${runId}, 'reassign', ${`${item.entity} ${item.id}: ${item.name}`})`;
  return { id: runId, ...tally, blocked: plan.blocked, distinguished: plan.distinguished, reassign };
}

async function attachEmployeeUnits(sql: Sql) {
  await sql`
    insert into org_units (id, name)
    select 'OU-' || substr(md5(lower(btrim(unit))), 1, 12), btrim(unit)
    from employees
    where btrim(unit) <> ''
    on conflict (name) do nothing
  `;
  await sql`
    update employees e set unit_id = u.id
    from org_units u
    where btrim(e.unit) <> '' and lower(u.name) = lower(btrim(e.unit))
      and e.unit_id is distinct from u.id
  `;
}

export async function confirmEmployeeMatch(userId: string, input: { entity?: string; id?: string; field?: string; employeeId?: string }) {
  await requireAdmin(userId);
  const key = `${input.entity ?? ""}.${input.field ?? ""}`;
  if (!isMatchField(key)) throw new Error("Это поле не сопоставляется со справочником сотрудников");
  const spec = MATCH_FIELDS[key as MatchField];
  const entityId = String(input.id ?? "").trim().slice(0, 40);
  const employeeId = String(input.employeeId ?? "").trim().slice(0, 40);
  if (!entityId || !employeeId) throw new Error("Выберите запись и сотрудника");
  const sql = await getSql();
  const employee = (await sql`select id from employees where id = ${employeeId}`)[0];
  if (!employee) throw new Error("Сотрудник не найден");
  const updated = await sql.query(`update ${spec.table} set ${spec.column} = $1 where id = $2 returning id`, [employeeId, entityId]);
  if (!updated[0]) throw new Error("Запись не найдена");
  return { id: entityId, employeeId };
}

async function mappingMembers(sql: Sql, sourceKind: string, sourceKey: string) {
  if (sourceKind === "group") {
    return sql<{ email: string }>`
      select e.email from directory_group_members m
      join employees e on e.id = m.employee_id
      where m.group_key = ${sourceKey} and e.email <> '' and e.active
    `;
  }
  return sql<{ email: string }>`select email from employees where unit_key = ${sourceKey} and email <> '' and active`;
}

async function accounts(sql: Sql) {
  const [users, roles, profiles, admins] = await Promise.all([
    sql<{ id: string; email: string; name: string }>`select id, email, name from "user" where "emailVerified"`,
    sql<{ userId: string; role: string }>`select user_id as "userId", role from app_roles`,
    sql<{ userId: string; kind: string }>`select user_id as "userId", kind from expert_profiles`,
    sql<{ userId: string; email: string }>`select user_id as "userId", email from app_admins`,
  ]);
  const adminIds = new Set(admins.map((item) => item.userId));
  const adminEmails = new Set(admins.map((item) => item.email.toLowerCase()));
  return users.filter((user) => user.email).map((user) => ({
    userId: user.id,
    email: user.email,
    role: roles.find((item) => item.userId === user.id)?.role ?? "",
    admin: adminIds.has(user.id) || adminEmails.has(user.email.toLowerCase()),
    profiles: profiles.filter((item) => item.userId === user.id).map((item) => item.kind),
    name: user.name || user.email,
  }));
}

export async function saveRoleMapping(userId: string, input: { sourceKind?: string; sourceKey?: string; sourceLabel?: string; profile?: string; scope?: string; validFrom?: string; validTo?: string }) {
  const access = await requireAdmin(userId);
  const sourceKind = input.sourceKind === "unit" ? "unit" : input.sourceKind === "group" ? "group" : "";
  const sourceKey = String(input.sourceKey ?? "").trim().slice(0, 200);
  const profile = String(input.profile ?? "").trim();
  if (!sourceKind || !sourceKey || !PROFILES.has(profile)) throw new Error("Укажите группу или подразделение и профиль");
  const sql = await getSql();
  const id = await nextId(sql, "MAP");
  await sql`
    insert into role_mappings (id, source_kind, source_key, source_label, profile, scope, status, valid_from, valid_to, note)
    values (${id}, ${sourceKind}, ${sourceKey}, ${String(input.sourceLabel ?? "").trim().slice(0, 200)}, ${profile},
            ${String(input.scope ?? "").trim().slice(0, 200)}, 'proposed', ${String(input.validFrom ?? "").slice(0, 40)},
            ${String(input.validTo ?? "").slice(0, 40)}, 'Предложение. Право не выдано.')
  `;
  await sql`
    insert into role_mapping_events (mapping_id, action, detail, actor_id, actor_label)
    values (${id}, 'propose', 'Правило записано как предложение и никому не выдало право.', ${userId}, ${access.label})
  `;
  return { id };
}

export async function previewRoleMapping(userId: string, mappingId: string) {
  await requireAdmin(userId);
  const sql = await getSql();
  const mapping = (await sql<{ sourceKind: string; sourceKey: string; profile: string; status: string }>`
    select source_kind as "sourceKind", source_key as "sourceKey", profile, status from role_mappings where id = ${mappingId}
  `)[0];
  if (!mapping) throw new Error("Правило не найдено");
  const members = await mappingMembers(sql, mapping.sourceKind, mapping.sourceKey);
  const preview = previewRoleGrant(mapping.profile, members.map((item) => item.email), await accounts(sql));
  return { ...preview, status: mapping.status, members: members.length };
}

export async function confirmRoleMapping(userId: string, mappingId: string) {
  const access = await requireAdmin(userId);
  const preview = await previewRoleMapping(userId, mappingId);
  const sql = await getSql();
  const mapping = (await sql<{ profile: string }>`select profile from role_mappings where id = ${mappingId}`)[0];
  if (!mapping) throw new Error("Правило не найдено");
  await sql.transaction(async (tx) => {
    const grants = await tx<{ userId: string; profile: string; previousRole: string; hadRole: boolean }>`
      select user_id as "userId", profile, previous_role as "previousRole", had_role as "hadRole"
      from role_mapping_grants where mapping_id = ${mappingId}
    `;
    const keep = new Set([...preview.grant, ...preview.already].map((item) => item.userId));
    for (const grant of grants) {
      if (keep.has(grant.userId)) continue;
      if (grant.profile === "it" || grant.profile === "is") await tx`delete from expert_profiles where user_id = ${grant.userId} and kind = ${grant.profile}`;
      else if (grant.hadRole) await tx`update app_roles set role = ${grant.previousRole} where user_id = ${grant.userId}`;
      else await tx`delete from app_roles where user_id = ${grant.userId}`;
      await tx`delete from role_mapping_grants where mapping_id = ${mappingId} and user_id = ${grant.userId}`;
    }
    for (const item of preview.grant) {
      const account = (await accounts(tx)).find((row) => row.userId === item.userId);
      if (!account) continue;
      if (item.kind === "profile") {
        await tx`
          insert into expert_profiles (user_id, email, label, kind) values (${account.userId}, ${account.email}, ${account.name}, ${mapping.profile})
          on conflict (user_id, kind) do update set email = ${account.email}, label = ${account.name}
        `;
      } else {
        const current = (await tx<{ role: string }>`select role from app_roles where user_id = ${account.userId}`)[0];
        await tx`
          insert into app_roles (user_id, email, label, role) values (${account.userId}, ${account.email}, ${account.name}, ${mapping.profile})
          on conflict (user_id) do update set email = ${account.email}, label = ${account.name}, role = ${mapping.profile}
        `;
        await tx`
          insert into role_mapping_grants (mapping_id, user_id, profile, previous_role, had_role)
          values (${mappingId}, ${account.userId}, ${mapping.profile}, ${current?.role ?? ""}, ${Boolean(current)})
          on conflict (mapping_id, user_id) do nothing
        `;
        continue;
      }
      await tx`
        insert into role_mapping_grants (mapping_id, user_id, profile, previous_role, had_role)
        values (${mappingId}, ${account.userId}, ${mapping.profile}, '', false)
        on conflict (mapping_id, user_id) do nothing
      `;
    }
    await tx`
      update role_mappings set status = 'confirmed', version = version + 1, confirmed_by = ${userId}, confirmed_label = ${access.label},
        note = 'Подтверждено. Пустая группа и сотрудник без учётной записи право не получили.', updated_at = now()
      where id = ${mappingId}
    `;
    await tx`
      insert into role_mapping_events (mapping_id, action, detail, actor_id, actor_label)
      values (${mappingId}, 'confirm', ${`Выдано: ${preview.grant.map((item) => item.email).join(", ") || "никому"}. Без учётной записи: ${preview.waiting.join(", ") || "нет"}. Администраторы не изменены: ${preview.protected.join(", ") || "нет"}.`}, ${userId}, ${access.label})
    `;
  });
  return preview;
}

export async function saveActing(userId: string, input: { employeeId?: string; coversEmployeeId?: string; scope?: string; validFrom?: string; validTo?: string; reason?: string }) {
  const access = await requireAdmin(userId);
  const employeeId = String(input.employeeId ?? "").trim().slice(0, 40);
  const covers = String(input.coversEmployeeId ?? "").trim().slice(0, 40);
  const from = String(input.validFrom ?? "").trim().slice(0, 40);
  const to = String(input.validTo ?? "").trim().slice(0, 40);
  if (!employeeId || !covers || employeeId === covers) throw new Error("Укажите заместителя и того, кого он замещает");
  if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from) || to && !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error("Период укажите как ГГГГ-ММ-ДД");
  const sql = await getSql();
  const found = await sql`select id from employees where id = any(${[employeeId, covers]}::text[])`;
  if (found.length !== 2) throw new Error("Оба сотрудника должны быть в каталоге");
  const id = await nextId(sql, "ACT");
  await sql`
    insert into acting_assignments (id, employee_id, covers_employee_id, scope, valid_from, valid_to, reason, created_by)
    values (${id}, ${employeeId}, ${covers}, ${String(input.scope ?? "").trim().slice(0, 200)}, ${from}, ${to}, ${String(input.reason ?? "").trim().slice(0, 500)}, ${access.label})
  `;
  return { id };
}

