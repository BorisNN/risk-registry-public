import { getSql, type Sql } from "@/lib/db";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { shiftAssessed } from "@/lib/registry/template-profile";
import { classifyPeriod } from "@/lib/registry/assess-cycle";
import {
  assessedOnEffect,
  attentionOf,
  canComplete,
  coverageNote,
  driftOf,
  exclusionNeedsReason,
  planInclude,
  summarize,
  transitionError,
  versionGate,
  type AssessMutation,
  type AssessPlace,
  type EntityKind,
  type RowDetail,
  type Snapshot,
  type SourceState,
  type UnitRelation,
  type WorkState,
} from "@/lib/registry/self-assess";

type Actor = { id: string; label: string };
type Who = { actor: Actor; canEdit: boolean; canOpenPeriod: boolean };

const CONFLICT = "Состав или результат изменились в другой сессии. Локальный текст не записан и не стёрт. Обновите реестр и повторите действие.";

function clip(value: unknown, max: number) {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}
function text(value: unknown) {
  if (value === null || value === undefined) return "";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value);
}
function day(value: unknown) {
  return text(value).slice(0, 10);
}
function num(value: unknown) {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
}
function kindOf(value: unknown): EntityKind {
  return value === "subprocess" ? "subprocess" : "process";
}

async function nextId(sql: Sql, prefix: string) {
  const rows = await sql`
    insert into id_seq (prefix, n) values (${prefix}, 1)
    on conflict (prefix) do update set n = id_seq.n + 1
    returning n
  `;
  return `${prefix}-${rows[0]?.n ?? 1}`;
}

async function whoOf(userId: string): Promise<Who> {
  const { fetchAccess } = await import("./store");
  const access = await fetchAccess(userId);
  if (!access.isAdmin && !access.allows["view.assess"]) throw new Error("Для вашей роли это действие закрыто");
  const sql = await getSql();
  const user = await sql`select name, email from "user" where id = ${userId} limit 1`;
  return {
    actor: { id: userId, label: text(user[0]?.name || user[0]?.email || "Коллега") },
    canEdit: Boolean(access.isAdmin || access.allows["act.assess"]),
    canOpenPeriod: Boolean(access.isAdmin || access.role === "sur" || access.role === "sur_head"),
  };
}

function editor(who: Who) {
  if (!who.canEdit) throw new Error("Для вашей роли это действие закрыто");
}

async function history(sql: Sql, registryId: string, rowId: string, kind: string, reason: string, actor: Actor, payload: unknown) {
  await sql`
    insert into assess_history (registry_id, row_id, kind, reason, actor_id, actor_label, payload)
    values (${registryId}, ${rowId}, ${kind}, ${reason}, ${actor.id}, ${actor.label}, ${JSON.stringify(payload ?? {})}::jsonb)
  `;
}

async function readPlace(sql: Sql, who: Who, input: { unitId?: string; periodId?: string }): Promise<AssessPlace> {
  const today = mskToday();
  const units = await sql`
    select distinct u.id, u.name
    from employees e
    join org_units u on u.id = e.unit_id
    join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
    where usr.id = ${who.actor.id} and e.active and e.email <> ''
    order by u.name
  `;
  const unitList = units.map((row) => ({ id: text(row.id), name: text(row.name) }));
  const askedUnit = clip(input.unitId, 40);
  const unit = unitList.find((item) => item.id === askedUnit) ?? unitList[0] ?? null;
  const periods = await sql`
    select id, title, starts_on as "startsOn", due_on as "dueOn", status
    from assess_periods
    order by starts_on desc, created_at desc
  `;
  const periodList = periods.map((row) => ({
    id: text(row.id),
    title: text(row.title),
    startsOn: day(row.startsOn),
    dueOn: day(row.dueOn),
    status: text(row.status),
  }));
  const askedPeriod = clip(input.periodId, 40);
  const period = periodList.find((item) => item.id === askedPeriod)
    ?? periodList.find((item) => item.status === "open")
    ?? periodList[0]
    ?? null;
  const settings = await sql`select key, value from app_settings where key in ('assess_from', 'assess_due')`;
  const windowMap = Object.fromEntries(settings.map((row) => [text(row.key), text(row.value)]));
  const base: AssessPlace = {
    unitState: unitList.length === 0 ? "none" : unitList.length === 1 ? "one" : "many",
    units: unitList,
    unitId: unit?.id ?? "",
    unitName: unit?.name ?? "",
    periods: periodList,
    periodId: period?.id ?? "",
    canOpenPeriod: who.canOpenPeriod,
    canEdit: who.canEdit,
    window: { from: windowMap.assess_from || "", due: windowMap.assess_due || "" },
    registry: null,
  };
  if (!unit || !period) return base;
  const registry = (await sql`
    select id, version from assess_registries where period_id = ${period.id} and unit_id = ${unit.id}
  `)[0];
  if (!registry) return base;
  base.registry = await readRegistry(sql, text(registry.id), num(registry.version), unit.id, period.dueOn, today);
  return base;
}

async function readRegistry(sql: Sql, registryId: string, version: number, unitId: string, periodDue: string, today: string) {
  const rows = await sql`
    select id, entity_kind as "entityKind", entity_id as "entityId", parent_process_id as "parentProcessId",
           inclusion, work_state as "workState", version, stored_name as "storedName", stored_code as "storedCode",
           stored_path as "storedPath", stored_owner as "storedOwner", exclude_reason as "excludeReason"
    from assess_rows where registry_id = ${registryId}
    order by stored_path, stored_name
  `;
  const allProcesses = await sql`
    select id, name, owner, coalesce(ref_code, '') as code, coalesce(primary_unit, '') as "primaryUnit", archived_at as "archivedAt"
    from processes
  `;
  const allSubs = await sql`
    select id, parent_id as "parentId", name, owner, coalesce(nullif(ref_code, ''), tech_process_code, '') as code, archived_at as "archivedAt"
    from subprocesses
  `;
  const links = await sql`select unit_id as "unitId", kind, target_id as "targetId", relation from unit_links`;
  const membership = await sql`select process_id as "processId", unit_name as name from process_units`;
  const namedUnits = await sql`select id, name from org_units`;
  const nameToId = new Map(namedUnits.map((item) => [text(item.name).trim().toLowerCase(), text(item.id)]));
  const risks = await sql`
    select process_id as "processId", coalesce(subprocess_id, '') as "subprocessId", risk_id as "riskId"
    from risk_links
  `;
  const controls = await sql`
    select rl.process_id as "processId", coalesce(rl.subprocess_id, '') as "subprocessId", cl.control_id as "controlId"
    from risk_links rl join control_links cl on cl.risk_id = rl.risk_id
  `;
  const systems = await sql`
    select process_id as "processId", coalesce(subprocess_id, '') as "subprocessId", it_id as "itId"
    from it_links
  `;
  const results = await sql`
    select row_id as "rowId", status, conclusion, comment, completed_at as "completedAt", author_label as "authorLabel"
    from assess_results where is_current
  `;
  const processById = new Map(allProcesses.map((row) => [text(row.id), row]));
  const subById = new Map(allSubs.map((row) => [text(row.id), row]));
  const resultByRow = new Map(results.map((row) => [text(row.rowId), row]));
  const activeSubIds = new Set(rows.filter((row) => row.entityKind === "subprocess" && row.inclusion === "active").map((row) => text(row.entityId)));
  const activeProcessIds = new Set(rows.filter((row) => row.entityKind === "process" && row.inclusion === "active").map((row) => text(row.entityId)));
  let nestedSubprocesses = 0;
  for (const sub of allSubs) {
    if (sub.archivedAt) continue;
    const parentId = text(sub.parentId);
    if (!activeProcessIds.has(parentId) || activeSubIds.has(text(sub.id))) continue;
    nestedSubprocesses += 1;
  }
  const views = rows.map((row) => {
    const entityKind = kindOf(row.entityKind);
    const entityId = text(row.entityId);
    const source = entityKind === "process" ? processById.get(entityId) : subById.get(entityId);
    const sourceState: SourceState = !source ? "missing" : source.archivedAt ? "archived" : "active";
    const parentProcessId = entityKind === "process" ? entityId : text(row.parentProcessId || source?.parentId || "");
    const parent = processById.get(parentProcessId);
    const ownLinks = links.filter((item) => item.kind === entityKind && text(item.targetId) === entityId);
    const parentLinks = links.filter((item) => item.kind === "process" && text(item.targetId) === parentProcessId);
    const memberNames = membership.filter((item) => text(item.processId) === parentProcessId).map((item) => text(item.name));
    const hasNamedUnit = Boolean(text(parent?.primaryUnit || source?.primaryUnit)) || memberNames.some((name) => name.trim());
    const hasAnyUnit = ownLinks.length > 0 || parentLinks.length > 0 || hasNamedUnit;
    let relation: UnitRelation = "none";
    const own = ownLinks.find((item) => text(item.unitId) === unitId);
    const parentRel = parentLinks.find((item) => text(item.unitId) === unitId);
    const namedHit = memberNames.some((name) => nameToId.get(name.trim().toLowerCase()) === unitId)
      || nameToId.get(text(parent?.primaryUnit || source?.primaryUnit).trim().toLowerCase()) === unitId;
    if (sourceState !== "active") relation = "unknown";
    else if (own) relation = own.relation === "primary" ? "primary" : "member";
    else if (namedHit && entityKind === "process" && source) relation = text(source.primaryUnit) && nameToId.get(text(source.primaryUnit).trim().toLowerCase()) === unitId ? "primary" : "member";
    else if (entityKind === "subprocess" && (parentRel || namedHit)) relation = "context";
    const riskCount = sourceState === "active"
      ? new Set(risks.filter((item) => entityKind === "process" ? text(item.processId) === entityId : text(item.subprocessId) === entityId).map((item) => text(item.riskId))).size
      : 0;
    const controlCount = sourceState === "active"
      ? new Set(controls.filter((item) => entityKind === "process" ? text(item.processId) === entityId : text(item.subprocessId) === entityId).map((item) => text(item.controlId))).size
      : 0;
    const systemCount = sourceState === "active"
      ? new Set(systems.filter((item) => entityKind === "process" ? text(item.processId) === entityId : text(item.subprocessId) === entityId).map((item) => text(item.itId))).size
      : 0;
    const liveName = sourceState === "active" ? text(source?.name) : "";
    const result = resultByRow.get(text(row.id));
    const inclusion: "active" | "excluded" = text(row.inclusion) === "excluded" ? "excluded" : "active";
    const workState = (text(row.workState) || "not_started") as WorkState;
    const owner = liveName ? text(source?.owner) : text(row.storedOwner);
    return {
      id: text(row.id),
      entityKind,
      entityId,
      parentProcessId,
      inclusion,
      workState,
      version: num(row.version),
      name: liveName || text(row.storedName) || "Источник недоступен",
      code: sourceState === "active" ? text(source?.code) : text(row.storedCode),
      path: sourceState === "active"
        ? (entityKind === "subprocess" && text(parent?.name) ? `${text(parent?.name)} › ${text(source?.name)}` : text(source?.name))
        : text(row.storedPath),
      owner,
      ownerCaption: "Владелец процесса" as const,
      riskCount,
      controlCount,
      systemCount,
      sourceState,
      hasAnyUnit: sourceState === "active" ? hasAnyUnit : false,
      relation,
      attention: attentionOf({
        inclusion,
        workState,
        sourceState,
        owner,
        hasAnyUnit: sourceState === "active" ? hasAnyUnit : false,
        relation,
        riskCount,
        controlCount,
        periodDue,
        today,
      }),
      conclusion: text(result?.conclusion),
      comment: text(result?.comment),
      resultStatus: (result ? (text(result.status) === "completed" ? "completed" : "draft") : "") as "" | "draft" | "completed",
      completedAt: result?.completedAt ? text(result.completedAt) : "",
      authorLabel: text(result?.authorLabel),
      excludeReason: text(row.excludeReason),
    };
  });
  return {
    id: registryId,
    version,
    summary: summarize(views, nestedSubprocesses),
    rows: views,
  };
}

async function sourceOf(sql: Sql, kind: EntityKind, id: string) {
  if (kind === "subprocess") {
    const row = (await sql`
      select s.id, s.name, s.owner, s.parent_id as "parentId", s.archived_at as "archivedAt",
             coalesce(nullif(s.ref_code, ''), s.tech_process_code, '') as code, coalesce(p.name, '') as "processName"
      from subprocesses s left join processes p on p.id = s.parent_id
      where s.id = ${id}
    `)[0];
    if (!row) return null;
    const processName = text(row.processName);
    return {
      name: text(row.name),
      code: text(row.code),
      path: processName ? `${processName} › ${text(row.name)}` : text(row.name),
      owner: text(row.owner),
      parentProcessId: text(row.parentId),
      archived: Boolean(row.archivedAt),
    };
  }
  const row = (await sql`
    select id, name, owner, coalesce(ref_code, '') as code, archived_at as "archivedAt"
    from processes where id = ${id}
  `)[0];
  if (!row) return null;
  return { name: text(row.name), code: text(row.code), path: text(row.name), owner: text(row.owner), parentProcessId: id, archived: Boolean(row.archivedAt) };
}

export async function loadAssessPlace(userId: string, input: { unitId?: string; periodId?: string } = {}) {
  const who = await whoOf(userId);
  return readPlace(await getSql(), who, input);
}

export async function createAssessPeriod(userId: string, input: { title?: string; startsOn?: string; dueOn?: string; unitId?: string }) {
  const who = await whoOf(userId);
  if (!who.canOpenPeriod) throw new Error("Период самооценки открывает администратор или сотрудник СУР");
  const title = clip(input.title, 200);
  const startsOn = clip(input.startsOn, 40);
  const dueOn = clip(input.dueOn, 40);
  if (!title) throw new Error("Укажите название периода");
  if (!/^\d{4}-\d{2}-\d{2}$/.test(startsOn) || !/^\d{4}-\d{2}-\d{2}$/.test(dueOn)) throw new Error("Даты периода укажите как ГГГГ-ММ-ДД");
  if (startsOn > dueOn) throw new Error("Начало периода позже срока");
  const sql = await getSql();
  const id = await nextId(sql, "SAP");
  const classified = classifyPeriod(startsOn, dueOn);
  await sql`
    insert into assess_periods (id, title, starts_on, due_on, status, created_by, accounting_year, classification)
    values (${id}, ${title}, ${startsOn}::date, ${dueOn}::date, 'open', ${who.actor.id}, ${classified.year}, ${classified.classification})
  `;
  return readPlace(sql, who, { unitId: input.unitId, periodId: id });
}

export async function includeAssessRows(userId: string, input: {
  periodId?: string;
  unitId?: string;
  expectedVersion?: number;
  items?: { kind?: string; id?: string }[];
}): Promise<AssessMutation> {
  const who = await whoOf(userId);
  editor(who);
  const periodId = clip(input.periodId, 40);
  const unitId = clip(input.unitId, 40);
  const expected = Number(input.expectedVersion ?? 0);
  const items = (input.items ?? []).slice(0, 500).map((item) => ({ kind: kindOf(item?.kind), id: clip(item?.id, 40) })).filter((item) => item.id);
  if (!periodId || !unitId) throw new Error("Выберите период и подразделение");
  if (!items.length) throw new Error("Не выбраны объекты");
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const period = (await tx`select id from assess_periods where id = ${periodId}`)[0];
    if (!period) throw new Error("Период не найден");
    const allowed = (await tx`
      select u.id from employees e
      join org_units u on u.id = e.unit_id
      join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
      where usr.id = ${who.actor.id} and e.active and u.id = ${unitId}
      limit 1
    `)[0];
    if (!allowed) throw new Error("Подразделение вам не назначено");
    const registry = (await tx`
      select id, version from assess_registries where period_id = ${periodId} and unit_id = ${unitId} for update
    `)[0];
    const existing = registry
      ? await tx`select entity_kind as "entityKind", entity_id as "entityId", inclusion from assess_rows where registry_id = ${text(registry.id)}`
      : [];
    const plan = planInclude(existing.map((row) => ({ entityKind: kindOf(row.entityKind), entityId: text(row.entityId), inclusion: text(row.inclusion) === "excluded" ? "excluded" as const : "active" as const })), items);
    const actual = registry ? num(registry.version) : 0;
    const gate = versionGate(expected, actual, plan.every((item) => item.action === "skip"));
    if (gate === "conflict") {
      return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { unitId, periodId }) };
    }
    if (gate === "idempotent" && registry) {
      return { ok: true, place: await readPlace(tx, who, { unitId, periodId }) };
    }
    let registryId = text(registry?.id);
    if (!registry) {
      registryId = await nextId(tx, "SAR");
      await tx`
        insert into assess_registries (id, period_id, unit_id, version, created_by)
        values (${registryId}, ${periodId}, ${unitId}, 1, ${who.actor.id})
      `;
    }
    let changed = false;
    for (const item of plan) {
      if (item.action === "skip") continue;
      const source = await sourceOf(tx, item.kind, item.id);
      if (!source) throw new Error(item.kind === "subprocess" ? "Подпроцесс не найден" : "Процесс не найден");
      if (item.action === "insert") {
        if (source.archived) throw new Error(`«${source.name}» в архиве и в новый состав не включается`);
        const rowId = await nextId(tx, "SROW");
        await tx`
          insert into assess_rows (
            id, registry_id, entity_kind, entity_id, parent_process_id, inclusion, work_state, basis,
            stored_name, stored_code, stored_path, stored_owner
          ) values (
            ${rowId}, ${registryId}, ${item.kind}, ${item.id}, ${source.parentProcessId}, 'active', 'not_started', 'catalog',
            ${source.name}, ${source.code}, ${source.path}, ${source.owner}
          )
        `;
        await history(tx, registryId, rowId, "include", "", who.actor, { kind: item.kind, id: item.id });
        changed = true;
      } else {
        if (!source.archived) {
          await tx`
            update assess_rows set inclusion = 'active', exclude_reason = '',
              stored_name = ${source.name}, stored_code = ${source.code}, stored_path = ${source.path}, stored_owner = ${source.owner},
              updated_at = now()
            where registry_id = ${registryId} and entity_kind = ${item.kind} and entity_id = ${item.id}
          `;
        } else {
          await tx`
            update assess_rows set inclusion = 'active', exclude_reason = '', updated_at = now()
            where registry_id = ${registryId} and entity_kind = ${item.kind} and entity_id = ${item.id}
          `;
        }
        const row = (await tx`select id from assess_rows where registry_id = ${registryId} and entity_kind = ${item.kind} and entity_id = ${item.id}`)[0];
        await history(tx, registryId, text(row?.id), "reinclude", "", who.actor, { kind: item.kind, id: item.id });
        changed = true;
      }
    }
    if (changed && registry) {
      await tx`update assess_registries set version = version + 1, updated_at = now() where id = ${registryId}`;
    }
    return { ok: true, place: await readPlace(tx, who, { unitId, periodId }) };
  });
}

async function lockRow(sql: Sql, rowId: string) {
  const row = (await sql`
    select id, registry_id as "registryId", entity_kind as "entityKind", entity_id as "entityId",
           parent_process_id as "parentProcessId", inclusion, work_state as "workState", version
    from assess_rows where id = ${rowId}
    for update
  `)[0];
  if (!row) throw new Error("Строка реестра не найдена");
  const registry = (await sql`
    select period_id as "periodId", unit_id as "unitId", version as "registryVersion"
    from assess_registries where id = ${text(row.registryId)}
    for update
  `)[0];
  if (!registry) throw new Error("Реестр не найден");
  return { ...row, ...registry };
}

export async function excludeAssessRow(userId: string, input: { rowId?: string; reason?: string; rowVersion?: number }): Promise<AssessMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const reason = clip(input.reason, 2000);
  const expected = Number(input.rowVersion ?? -1);
  if (!rowId) throw new Error("Строка не выбрана");
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = await lockRow(tx, rowId);
    const placeInput = { unitId: text(row.unitId), periodId: text(row.periodId) };
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, placeInput) };
    const state = text(row.workState) as WorkState;
    if (exclusionNeedsReason(state) && !reason) throw new Error("Для начатой или завершённой строки укажите основание исключения");
    if (text(row.inclusion) === "excluded") return { ok: true, place: await readPlace(tx, who, placeInput) };
    await tx`
      update assess_rows set inclusion = 'excluded', exclude_reason = ${reason}, version = version + 1, updated_at = now()
      where id = ${rowId}
    `;
    await tx`update assess_registries set version = version + 1, updated_at = now() where id = ${text(row.registryId)}`;
    await history(tx, text(row.registryId), rowId, "exclude", reason, who.actor, { workState: state });
    return { ok: true, place: await readPlace(tx, who, placeInput) };
  });
}

async function currentDraft(sql: Sql, rowId: string) {
  return (await sql`
    select id, version, status, conclusion, comment from assess_results
    where row_id = ${rowId} and is_current
    limit 1
  `)[0];
}

export async function saveAssessDraft(userId: string, input: { rowId?: string; conclusion?: string; comment?: string; rowVersion?: number }): Promise<AssessMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const conclusion = clip(input.conclusion, 4000);
  const comment = clip(input.comment, 4000);
  const expected = Number(input.rowVersion ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = await lockRow(tx, rowId);
    const placeInput = { unitId: text(row.unitId), periodId: text(row.periodId) };
    const state = text(row.workState) as WorkState;
    const inclusion = text(row.inclusion) === "excluded" ? "excluded" : "active";
    const problem = transitionError("save", state, inclusion);
    if (problem) throw new Error(problem);
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, placeInput) };
    const draft = await currentDraft(tx, rowId);
    if (draft && text(draft.status) === "draft") {
      await tx`
        update assess_results set conclusion = ${conclusion}, comment = ${comment}, saved_at = now(), author_id = ${who.actor.id}, author_label = ${who.actor.label}
        where id = ${text(draft.id)}
      `;
    } else {
      const id = await nextId(tx, "SRES");
      const version = num(draft?.version) + 1;
      if (draft) await tx`update assess_results set is_current = false where id = ${text(draft.id)}`;
      await tx`
        insert into assess_results (id, row_id, version, status, is_current, conclusion, comment, author_id, author_label, saved_at)
        values (${id}, ${rowId}, ${version}, 'draft', true, ${conclusion}, ${comment}, ${who.actor.id}, ${who.actor.label}, now())
      `;
    }
    await tx`update assess_rows set work_state = 'in_progress', version = version + 1, updated_at = now() where id = ${rowId}`;
    await history(tx, text(row.registryId), rowId, "save", "", who.actor, {});
    return { ok: true, place: await readPlace(tx, who, placeInput) };
  });
}

export async function startAssessRow(userId: string, input: { rowId?: string; rowVersion?: number }): Promise<AssessMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const expected = Number(input.rowVersion ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = await lockRow(tx, rowId);
    const placeInput = { unitId: text(row.unitId), periodId: text(row.periodId) };
    const state = text(row.workState) as WorkState;
    const inclusion = text(row.inclusion) === "excluded" ? "excluded" : "active";
    const problem = transitionError("start", state, inclusion);
    if (problem) throw new Error(problem);
    if (state === "in_progress") return { ok: true, place: await readPlace(tx, who, placeInput) };
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, placeInput) };
    await tx`update assess_rows set work_state = 'in_progress', version = version + 1, updated_at = now() where id = ${rowId}`;
    await history(tx, text(row.registryId), rowId, "start", "", who.actor, {});
    return { ok: true, place: await readPlace(tx, who, placeInput) };
  });
}

async function livePerimeter(sql: Sql, kind: EntityKind, entityId: string, parentProcessId: string) {
  const processId = kind === "process" ? entityId : parentProcessId;
  const risks = await sql`
    select r.id, r.name from risk_links l join risks r on r.id = l.risk_id and r.archived_at is null
    where l.process_id = ${processId} and (${kind} = 'process' or l.subprocess_id = ${entityId})
    order by r.name
  `;
  const controls = await sql`
    select distinct c.id, c.name
    from risk_links l
    join control_links cl on cl.risk_id = l.risk_id
    join controls c on c.id = cl.control_id and c.archived_at is null
    where l.process_id = ${processId} and (${kind} = 'process' or l.subprocess_id = ${entityId})
    order by c.name
  `;
  const systems = await sql`
    select i.id, i.name from it_links l join it_systems i on i.id = l.it_id and i.archived_at is null
    where l.process_id = ${processId} and (${kind} = 'process' or l.subprocess_id = ${entityId})
    order by i.name
  `;
  const subprocesses = kind === "process"
    ? await sql`select id, name from subprocesses where parent_id = ${entityId} and archived_at is null order by name`
    : [];
  return {
    risks: risks.map((row) => ({ id: text(row.id), name: text(row.name) })),
    controls: controls.map((row) => ({ id: text(row.id), name: text(row.name) })),
    systems: systems.map((row) => ({ id: text(row.id), name: text(row.name) })),
    subprocesses: subprocesses.map((row) => ({ id: text(row.id), name: text(row.name) })),
  };
}

export async function completeAssessRow(userId: string, input: { rowId?: string; rowVersion?: number }): Promise<AssessMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const expected = Number(input.rowVersion ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = await lockRow(tx, rowId);
    const placeInput = { unitId: text(row.unitId), periodId: text(row.periodId) };
    const state = text(row.workState) as WorkState;
    const inclusion = text(row.inclusion) === "excluded" ? "excluded" : "active";
    const problem = transitionError("complete", state, inclusion);
    if (problem) throw new Error(problem);
    if (state === "completed") return { ok: true, place: await readPlace(tx, who, placeInput) };
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, placeInput) };
    const draft = await currentDraft(tx, rowId);
    const textBody = `${text(draft?.conclusion)}\n${text(draft?.comment)}`;
    if (!draft || text(draft.status) !== "draft" || !canComplete(textBody)) {
      throw new Error("Сначала сохраните вывод или комментарий. Завершение не записывает несохранённый текст");
    }
    const kind = kindOf(row.entityKind);
    const source = await sourceOf(tx, kind, text(row.entityId));
    if (!source || source.archived) throw new Error("Источник в архиве или недоступен. Завершение не фиксирует скрытый периметр");
    const live = await livePerimeter(tx, kind, text(row.entityId), text(row.parentProcessId));
    const snapshot: Snapshot = { ...live, capturedAt: new Date().toISOString() };
    await tx`
      update assess_results set status = 'completed', snapshot = ${JSON.stringify(snapshot)}::jsonb, completed_at = now(),
        author_id = ${who.actor.id}, author_label = ${who.actor.label}
      where id = ${text(draft.id)}
    `;
    await tx`update assess_rows set work_state = 'completed', version = version + 1, updated_at = now() where id = ${rowId}`;
    if (assessedOnEffect("complete", kind) === "shift-process") {
      const prior = (await tx`select assessed_on as "assessedOn", prev_assessed_on as "prevAssessedOn" from processes where id = ${text(row.entityId)} and archived_at is null`)[0];
      if (prior) {
        const shifted = shiftAssessed(text(prior.assessedOn), text(prior.prevAssessedOn), mskToday());
        await tx`
          update processes set assessed_on = ${shifted.assessedOn}, prev_assessed_on = ${shifted.prevAssessedOn}, updated_by = ${who.actor.id}
          where id = ${text(row.entityId)}
        `;
      }
    }
    await history(tx, text(row.registryId), rowId, "complete", "", who.actor, { resultId: text(draft.id) });
    return { ok: true, place: await readPlace(tx, who, placeInput) };
  });
}

export async function reviseAssessRow(userId: string, input: { rowId?: string; reason?: string; rowVersion?: number }): Promise<AssessMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const reason = clip(input.reason, 2000);
  const expected = Number(input.rowVersion ?? -1);
  if (!reason) throw new Error("Укажите основание пересмотра");
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = await lockRow(tx, rowId);
    const placeInput = { unitId: text(row.unitId), periodId: text(row.periodId) };
    const state = text(row.workState) as WorkState;
    const inclusion = text(row.inclusion) === "excluded" ? "excluded" : "active";
    const problem = transitionError("revise", state, inclusion);
    if (problem) throw new Error(problem);
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, placeInput) };
    const current = await currentDraft(tx, rowId);
    if (current) await tx`update assess_results set is_current = false where id = ${text(current.id)}`;
    const id = await nextId(tx, "SRES");
    await tx`
      insert into assess_results (id, row_id, version, status, is_current, conclusion, comment, author_id, author_label, saved_at)
      values (${id}, ${rowId}, ${num(current?.version) + 1}, 'draft', true, '', '', ${who.actor.id}, ${who.actor.label}, now())
    `;
    await tx`update assess_rows set work_state = 'in_progress', version = version + 1, updated_at = now() where id = ${rowId}`;
    await history(tx, text(row.registryId), rowId, "revise", reason, who.actor, { previousResultId: text(current?.id) });
    return { ok: true, place: await readPlace(tx, who, placeInput) };
  });
}

export async function loadAssessDetail(userId: string, rowIdInput: string): Promise<RowDetail> {
  const who = await whoOf(userId);
  const rowId = clip(rowIdInput, 40);
  const sql = await getSql();
  const row = (await sql`
    select r.id, r.entity_kind as "entityKind", r.entity_id as "entityId", r.parent_process_id as "parentProcessId",
           r.version, r.registry_id as "registryId", g.unit_id as "unitId"
    from assess_rows r join assess_registries g on g.id = r.registry_id
    where r.id = ${rowId}
  `)[0];
  if (!row) throw new Error("Строка реестра не найдена");
  const allowed = (await sql`
    select u.id from employees e
    join org_units u on u.id = e.unit_id
    join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
    where usr.id = ${who.actor.id} and e.active and u.id = ${text(row.unitId)}
    limit 1
  `)[0];
  if (!allowed) throw new Error("Подразделение вам не назначено");
  const kind = kindOf(row.entityKind);
  const source = await sourceOf(sql, kind, text(row.entityId));
  const sourceState: SourceState = !source ? "missing" : source.archived ? "archived" : "active";
  const live = sourceState === "active" ? await livePerimeter(sql, kind, text(row.entityId), text(row.parentProcessId)) : null;
  const separate = new Set((await sql`
    select entity_id as id from assess_rows
    where registry_id = ${text(row.registryId)} and entity_kind = 'subprocess' and inclusion = 'active'
  `).map((item) => text(item.id)));
  const result = (await sql`
    select status, conclusion, comment, completed_at as "completedAt", author_label as "authorLabel", snapshot
    from assess_results where row_id = ${rowId} and is_current limit 1
  `)[0];
  const snapshotRaw = result?.snapshot;
  const snapshot = snapshotRaw && typeof snapshotRaw === "object" && Array.isArray((snapshotRaw as Snapshot).risks)
    ? snapshotRaw as Snapshot
    : null;
  const historyRows = await sql`
    select kind, reason, actor_label as "actorLabel", created_at as "createdAt"
    from assess_history where row_id = ${rowId}
    order by created_at desc
    limit 30
  `;
  let description = "";
  if (sourceState === "active" && kind === "process") {
    description = text((await sql`select description from processes where id = ${text(row.entityId)}`)[0]?.description);
  } else if (sourceState === "active") {
    description = text((await sql`select description from subprocesses where id = ${text(row.entityId)}`)[0]?.description);
  }
  return {
    rowId,
    version: num(row.version),
    description,
    sourceState,
    coverage: coverageNote(kind),
    risks: live?.risks ?? [],
    controls: live?.controls ?? [],
    systems: live?.systems ?? [],
    subprocesses: (live?.subprocesses ?? []).map((item) => ({ ...item, separate: separate.has(item.id) })),
    result: result ? {
      status: text(result.status),
      conclusion: text(result.conclusion),
      comment: text(result.comment),
      completedAt: result.completedAt ? text(result.completedAt) : "",
      authorLabel: text(result.authorLabel),
    } : null,
    history: historyRows.map((item) => ({
      kind: text(item.kind),
      reason: text(item.reason),
      actorLabel: text(item.actorLabel),
      createdAt: text(item.createdAt),
    })),
    drift: driftOf(snapshot, live ? { risks: live.risks, controls: live.controls } : null),
  };
}
