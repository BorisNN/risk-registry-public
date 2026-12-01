import { getSql, type Sql } from "@/lib/db";
import { mskToday } from "@/lib/registry/audit/monitoring";
import {
  ASSESSED_ON_RULE,
  canIssueTask,
  canOrganizeRole,
  canReachUnit,
  canWorkTarget,
  completeTaskDecision,
  coverageLabel,
  coverageOf,
  coveredSubprocesses,
  dueChangePlan,
  isOverdue,
  issueGaps,
  assessmentRows,
  isAssessmentObject,
  levelDrift,
  ownerAssignment,
  parallelDecision,
  taskProgress,
  sameBranch,
  type CompositionBranch,
  type CompositionInput,
  yearAfterDue,
  type CycleMutation,
  type CyclePlace,
  type CycleRegistry,
  type CycleRow,
  type CycleTask,
  type ExecutorOption,
  type ExistingTaskHint,
  type ReviewKind,
  type ScopeKind,
  type TaskStatus,
  type WorkDetail,
  type WorkState,
} from "@/lib/registry/assess-cycle";
import { assessedOnEffect } from "@/lib/registry/self-assess";
import { linkUnitMembers } from "@/lib/registry/unit-member";
import { shiftAssessed } from "@/lib/registry/template-profile";

type Actor = { id: string; label: string };
type Who = { allows: Record<string, boolean>; actor: Actor; canEdit: boolean; organize: boolean; isAdmin: boolean; role: string };

const CONFLICT = "Состав или результат изменились в другой сессии. Локальный текст не записан и не стёрт. Обновите задание и повторите действие.";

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
function linkIds(value: unknown): number[] {
  const list = Array.isArray(value) ? value : [];
  return [...new Set(list.map((item) => Number(item)).filter((item) => Number.isInteger(item) && item > 0))];
}
function linkRows(value: unknown) {
  const list = Array.isArray(value) ? value : [];
  const seen = new Set<number>();
  const rows: { linkId: number; riskId: string; riskName: string }[] = [];
  for (const item of list) {
    if (!item || typeof item !== "object") continue;
    const linkId = Number((item as { linkId?: unknown }).linkId);
    if (!Number.isInteger(linkId) || linkId < 1 || seen.has(linkId)) continue;
    seen.add(linkId);
    rows.push({ linkId, riskId: text((item as { riskId?: unknown }).riskId), riskName: text((item as { riskName?: unknown }).riskName) });
  }
  return rows;
}
function withoutDetach<T extends Record<string, unknown>>(rows: T[]) {
  return rows.map(({ detach, riskDetach, processDetach, detachCount, directCount, ownCount, sharedCount, ...item }) => item);
}
function kindOf(value: unknown): "process" | "subprocess" {
  return value === "subprocess" ? "subprocess" : "process";
}
function reviewKind(value: unknown): ReviewKind {
  return value === "unscheduled" ? "unscheduled" : "annual";
}
function yearOf(value: unknown, fallback: number) {
  const parsed = Number(value);
  if (!Number.isInteger(parsed) || parsed < 2000 || parsed > 2100) return fallback;
  return parsed;
}

async function reserveIds(sql: Sql, prefix: string, count: number) {
  if (!count) return 0;
  const rows = await sql`
    insert into id_seq (prefix, n) values (${prefix}, ${count})
    on conflict (prefix) do update set n = id_seq.n + excluded.n
    returning n
  `;
  return num(rows[0].n) - count;
}

async function nextId(sql: Sql, prefix: string) {
  return `${prefix}-${(await reserveIds(sql, prefix, 1)) + 1}`;
}

async function whoOf(userId: string): Promise<Who> {
  const { fetchAccess } = await import("./store");
  const access = await fetchAccess(userId);
  if (!access.isAdmin && !access.allows["view.assess"]) throw new Error("Для вашей роли это действие закрыто");
  const sql = await getSql();
  const user = await sql`select name, email from "user" where id = ${userId} limit 1`;
  const canEdit = Boolean(access.isAdmin || access.allows["act.assess"]);
  return {
    allows: access.allows,
    actor: { id: userId, label: text(user[0]?.name || user[0]?.email || "Коллега") },
    canEdit,
    organize: canOrganizeRole({ isAdmin: Boolean(access.isAdmin), role: text(access.role) }) && canEdit,
    isAdmin: Boolean(access.isAdmin),
    role: text(access.role),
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

async function memberUnits(sql: Sql, userId: string) {
  const rows = await sql`
    select distinct u.id, u.name
    from employees e
    join org_units u on u.id = e.unit_id
    join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
    where usr.id = ${userId} and e.active and e.email <> ''
    order by u.name
  `;
  return rows.map((row) => ({ id: text(row.id), name: text(row.name) }));
}

async function userCanWork(userId: string, unitId: string): Promise<boolean> {
  const { fetchAccess } = await import("./store");
  const access = await fetchAccess(userId);
  const organize = canOrganizeRole({ isAdmin: Boolean(access.isAdmin), role: text(access.role) });
  const act = Boolean(access.isAdmin || access.allows["act.assess"]);
  if (!access.isAdmin && !access.allows["view.assess"]) return false;
  const sql = await getSql();
  const member = Boolean((await sql`
    select e.id from employees e
    join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
    where usr.id = ${userId} and usr."emailVerified" and e.active and e.unit_id = ${unitId}
      and (select count(*) from employees candidate
        where candidate.active and lower(candidate.email) = lower(usr.email)) = 1
    limit 1
  `)[0]);
  return canWorkTarget({ organize, member, act });
}

async function ensureCampaign(sql: Sql, year: number, actor: Actor) {
  const id = `SAC-${year}`;
  await sql`
    insert into assess_campaigns (id, accounting_year, title, created_by, origin)
    values (${id}, ${year}, ${`Годовая кампания ${year}`}, ${actor.id}, 'user')
    on conflict (id) do nothing
  `;
  return id;
}

async function sourceOf(sql: Sql, kind: "process" | "subprocess", id: string) {
  if (kind === "subprocess") {
    const row = (await sql`
      select s.id, s.name, s.owner, s.parent_id as "parentId", s.parent_sub_id as "parentSubId", s.archived_at as "archivedAt", s.description,
             coalesce(nullif(s.ref_code, ''), s.tech_process_code, '') as code, coalesce(p.name, '') as "processName"
      from subprocesses s left join processes p on p.id = s.parent_id
      where s.id = ${id}
    `)[0];
    if (!row) return null;
    const processName = text(row.processName);
    return {
      name: text(row.name),
      code: text(row.code),
      owner: text(row.owner),
      path: processName ? `${processName} › ${text(row.name)}` : text(row.name),
      parentProcessId: text(row.parentId),
      parentSubId: text(row.parentSubId),
      description: text(row.description),
      archived: Boolean(row.archivedAt),
    };
  }
  const row = (await sql`
    select id, name, owner, description, coalesce(ref_code, '') as code, archived_at as "archivedAt"
    from processes where id = ${id}
  `)[0];
  if (!row) return null;
  return {
    name: text(row.name), code: text(row.code), owner: text(row.owner), path: text(row.name),
    parentProcessId: id, parentSubId: "", description: text(row.description), archived: Boolean(row.archivedAt),
  };
}

async function readPlace(sql: Sql, who: Who, input: { year?: number; unitId?: string; taskId?: string; registryId?: string }): Promise<CyclePlace> {
  const today = mskToday();
  const year = yearOf(input.year, Number(today.slice(0, 4)));
  const members = await memberUnits(sql, who.actor.id);
  const memberIds = members.map((item) => item.id);
  const unitRows = who.organize
    ? await sql`select id, name from org_units order by name`
    : members;
  const units = (who.organize ? unitRows : members).map((row) => ({
    id: text(row.id),
    name: text(row.name),
    member: memberIds.includes(text(row.id)),
  }));
  const askedUnit = clip(input.unitId, 40);
  const unit = units.find((item) => item.id === askedUnit) ?? units.find((item) => item.member) ?? units[0] ?? null;
  const settings = await sql`select key, value from app_settings where key in ('assess_from', 'assess_due')`;
  const windowMap = Object.fromEntries(settings.map((row) => [text(row.key), text(row.value)]));
  const campaignRow = (await sql`
    select id, accounting_year as year, suggested_due as "suggestedDue"
    from assess_campaigns where accounting_year = ${year} limit 1
  `)[0];
  const unclassified = who.organize
    ? (await sql`
        select id, title, starts_on as "startsOn", due_on as "dueOn"
        from assess_periods where classification = 'unclassified'
        order by starts_on desc
      `).map((row) => ({ id: text(row.id), title: text(row.title), startsOn: day(row.startsOn), dueOn: day(row.dueOn) }))
    : [];
  const taskRows = await sql`
    select t.*, u.name as "unitName"
    from assess_tasks t
    left join org_units u on u.id = t.unit_id
    where t.accounting_year = ${year}
    order by t.due_on, t.created_at
  `;
  const visibleTasks = taskRows.filter((row) => who.organize || text(row.executor_id) === who.actor.id || text(row.initiator_id) === who.actor.id || memberIds.includes(text(row.unit_id)));
  const work = visibleTasks.length
    ? await sql`
        select task_id as "taskId", inclusion, work_state as "workState", work_unit as "workUnit"
        from assess_work_rows
        where task_id in (select id from assess_tasks where accounting_year = ${year})
      `
    : [];
  const tasks: CycleTask[] = visibleTasks.map((row) => toTask(row, work.filter((item) => text(item.taskId) === text(row.id)), who.actor.id, today));
  let registry: CycleRegistry | null = null;
  const unscheduled: CyclePlace["unscheduled"] = [];
  if (unit && campaignRow) {
    const annual = (await sql`
      select id, version from assess_registries
      where campaign_id = ${text(campaignRow.id)} and unit_id = ${unit.id} and review_kind = 'annual'
      limit 1
    `)[0];
    if (!input.registryId && annual) registry = await readRegistry(sql, text(annual.id), num(annual.version), "annual", year);
  }
  if (unit) {
    const extras = await sql`
      select id, version from assess_registries
      where unit_id = ${unit.id} and accounting_year = ${year} and review_kind = 'unscheduled'
      order by created_at desc
    `;
    for (const extra of extras) {
      const count = num((await sql`
        select count(*)::int as n from assess_rows
        where registry_id = ${text(extra.id)} and inclusion = 'active' and work_unit
      `)[0]?.n);
      unscheduled.push({ id: text(extra.id), version: num(extra.version), workUnits: count });
    }
    if (input.registryId) {
      const picked = (await sql`
        select id, version, review_kind as kind, accounting_year as year from assess_registries
        where id = ${clip(input.registryId, 40)} and unit_id = ${unit.id} and accounting_year = ${year}
      `)[0];
      if (picked && canReachUnit({ organize: who.organize, member: unit.member })) {
        registry = await readRegistry(sql, text(picked.id), num(picked.version), reviewKind(picked.kind), num(picked.year) || year);
      }
    }
  }
  const askedTask = clip(input.taskId, 40);
  const selected = tasks.find((item) => item.id === askedTask) ?? null;
  let task: CyclePlace["task"] = null;
  if (selected) {
    const rows = await readWorkRows(sql, selected.id, unit?.id ?? selected.unitId);
    const nestedCount = rows.filter((row) => row.entityKind === "subprocess" && !row.workUnit && row.inclusion === "active").length;
    task = {
      card: selected,
      rows,
      topCount: assessmentRows(rows).filter((row) => row.entityKind === "process").length,
      nestedCount,
      workUnits: rows.filter((row) => row.workUnit && row.inclusion === "active").length,
    };
  }
  return {
    year,
    canOrganize: who.organize,
    canEdit: who.canEdit,
    memberUnitIds: memberIds,
    units,
    unitId: unit?.id ?? "",
    unitName: unit?.name ?? "",
    campaign: campaignRow ? { id: text(campaignRow.id), year, suggestedDue: day(campaignRow.suggestedDue) } : null,
    registry,
    unscheduled,
    tasks,
    unclassified,
    task,
    window: { from: windowMap.assess_from || "", due: windowMap.assess_due || "" },
  };
}

function toTask(row: Record<string, unknown>, work: Record<string, unknown>[], userId: string, today: string): CycleTask {
  const progress = taskProgress(work.map((item) => ({
    inclusion: text(item.inclusion) === "excluded" ? "excluded" : "active",
    workState: (text(item.workState) || "not_started") as WorkState,
    workUnit: item.workUnit !== false && item.workUnit !== "f" && item.workUnit !== "false",
  })));
  const status = text(row.status) as TaskStatus;
  const dueOn = day(row.due_on ?? row.dueOn);
  const kind = reviewKind(row.review_kind ?? row.kind);
  return {
    id: text(row.id),
    year: num(row.accounting_year ?? row.year),
    kind,
    scopeKind: text(row.scope_kind) === "process" ? "process" : "unit",
    unitId: text(row.unit_id ?? row.unitId),
    unitName: text(row.unitName),
    processId: text(row.process_id ?? row.processId),
    coverage: text(row.coverage) === "full" ? "full" : "selected",
    coverageText: coverageLabel(text(row.coverage) === "full" ? "full" : "selected"),
    reason: text(row.reason),
    note: text(row.note),
    initiatorId: text(row.initiator_id),
    initiatorLabel: text(row.initiator_label),
    executorId: text(row.executor_id),
    executorLabel: text(row.executor_label),
    startedOn: day(row.started_on),
    dueOn,
    status,
    overdue: isOverdue(status, dueOn, today),
    progress: progress.label,
    percent: progress.percent,
    version: num(row.version),
    priorTaskId: text(row.prior_task_id),
    registryId: text(row.registry_id),
    mine: text(row.executor_id) === userId,
  };
}

async function readRegistry(sql: Sql, registryId: string, version: number, kind: ReviewKind, year: number): Promise<CycleRegistry> {
  const rows = await sql`
    select id, entity_kind as "entityKind", entity_id as "entityId", parent_process_id as "parentProcessId",
           inclusion, work_state as "workState", work_unit as "workUnit", version, perimeter_parent as "perimeterParent",
           stored_name as "storedName", stored_code as "storedCode", stored_owner as "storedOwner", stored_path as "storedPath"
    from assess_rows where registry_id = ${registryId}
    order by stored_path, stored_name
  `;
  const historical = num((await sql`
    select count(*)::int as n from assess_results s
    join assess_rows r on r.id = s.row_id
    where r.registry_id = ${registryId} and s.status = 'completed' and coalesce(s.work_row_id, '') = ''
  `)[0]?.n);
  return { id: registryId, version, kind, year, historicalResults: historical, rows: await enrichRows(sql, rows, true, text((await sql`select unit_id as "unitId" from assess_registries where id = ${registryId}`)[0]?.unitId)) };
}

async function readWorkRows(sql: Sql, taskId: string, unitId: string): Promise<CycleRow[]> {
  const rows = await sql`
    select id, entity_kind as "entityKind", entity_id as "entityId", parent_process_id as "parentProcessId",
           inclusion, work_state as "workState", work_unit as "workUnit", version, perimeter_parent as "perimeterParent",
           stored_name as "storedName", stored_code as "storedCode", stored_owner as "storedOwner", stored_path as "storedPath"
    from assess_work_rows where task_id = ${taskId}
    order by stored_path, stored_name
  `;
  return enrichRows(sql, rows, false, unitId);
}

async function enrichRows(sql: Sql, rows: Record<string, unknown>[], registry: boolean, unitId = ""): Promise<CycleRow[]> {
  const processes = await sql`select id, name, owner, coalesce(ref_code, '') as code, archived_at as "archivedAt" from processes`;
  const subs = await sql`select id, parent_id as "parentId", parent_sub_id as "parentSubId", name, owner, coalesce(nullif(ref_code, ''), tech_process_code, '') as code, archived_at as "archivedAt" from subprocesses`;
  const risks = await sql`select process_id as "processId", coalesce(subprocess_id, '') as "subprocessId", risk_id as "riskId" from risk_links`;
  const controls = await sql`
    select rl.process_id as "processId", coalesce(rl.subprocess_id, '') as "subprocessId", cl.control_id as "controlId"
    from risk_links rl join control_links cl on cl.risk_id = rl.risk_id
  `;
  const directControls = await sql`
    select process_id as "processId", coalesce(subprocess_id, '') as "subprocessId", control_id as "controlId"
    from control_process_links
  `;
  const controlLinks = [...controls, ...directControls];
  const resultSql = registry
    ? await sql`
        select row_id as "rowId", conclusion, comment from assess_results
        where is_current and coalesce(work_row_id, '') = ''
      `
    : await sql`select work_row_id as "rowId", conclusion, comment from assess_results where is_current and coalesce(work_row_id, '') <> ''`;
  const processById = new Map(processes.map((row) => [text(row.id), row]));
  const subById = new Map(subs.map((row) => [text(row.id), row]));
  const resultByRow = new Map(resultSql.map((row) => [text(row.rowId), row]));
  const membership = unitId
    ? await sql`select kind, target_id as "targetId" from unit_links where unit_id = ${unitId}`
    : [];
  const linked = new Set(membership.map((row) => `${text(row.kind)}:${text(row.targetId)}`));
  const storedBySub = new Map(rows.filter((row) => row.entityKind === "subprocess").map((row) => [text(row.entityId), row]));
  return rows.map((row) => {
    const entityKind = kindOf(row.entityKind);
    const entityId = text(row.entityId);
    const source = entityKind === "process" ? processById.get(entityId) : subById.get(entityId);
    const sourceState = !source ? "missing" as const : source.archivedAt ? "archived" as const : "active" as const;
    const liveName = sourceState === "active" ? text(source?.name) : "";
    const result = resultByRow.get(text(row.id));
    const workUnit = row.workUnit !== false && text(row.workUnit) !== "false" && text(row.workUnit) !== "f";
    const riskCount = sourceState === "active"
      ? new Set(risks.filter((item) => entityKind === "process" ? text(item.processId) === entityId : text(item.subprocessId) === entityId).map((item) => text(item.riskId))).size
      : 0;
    const controlCount = sourceState === "active"
      ? new Set(controlLinks.filter((item) => entityKind === "process" ? text(item.processId) === entityId : text(item.subprocessId) === entityId).map((item) => text(item.controlId))).size
      : 0;
    const owner = liveName ? text(source?.owner) : text(row.storedOwner);
    const attention: string[] = [];
    if (text(row.inclusion) !== "excluded" && workUnit) {
      if (sourceState === "archived") attention.push("Источник в архиве");
      else if (sourceState === "missing") attention.push("Источник недоступен");
      else {
        if (!owner.trim()) attention.push("Нет владельца");
        if (!riskCount) attention.push("Нет связанных рисков");
        if (!controlCount) attention.push("Нет связанных контролей");
      }
    }
    const parent = processById.get(entityKind === "process" ? entityId : text(row.parentProcessId || source?.parentId));
    const parentSubId = text(row.perimeterParent ?? source?.parentSubId);
    const parents: string[] = [];
    const seen = new Set([entityId]);
    for (let id = parentSubId; id && !seen.has(id);) {
      seen.add(id);
      const stored = storedBySub.get(id);
      const live = subById.get(id);
      const name = text(live?.name || stored?.storedName);
      if (name) parents.unshift(name);
      id = text(stored?.perimeterParent ?? live?.parentSubId);
    }
    return {
      id: text(row.id),
      registryRowId: registry ? text(row.id) : "",
      entityKind,
      entityId,
      parentProcessId: entityKind === "process" ? entityId : text(row.parentProcessId || source?.parentId),
      parentSubId,
      parentName: text(parent?.name) || text(row.storedPath).split(" › ")[0],
      name: liveName || text(row.storedName) || "Источник недоступен",
      code: sourceState === "active" ? text(source?.code) : text(row.storedCode),
      owner,
      path: sourceState === "active" && entityKind === "subprocess" && parent ? [text(parent.name), ...parents, text(source?.name)].join(" › ") : text(row.storedPath || liveName),
      workUnit,
      inclusion: text(row.inclusion) === "excluded" ? "excluded" : "active",
      workState: (text(row.workState) || "not_started") as WorkState,
      version: num(row.version),
      riskCount,
      controlCount,
      conclusion: text(result?.conclusion),
      comment: text(result?.comment),
      sourceState,
      attention,
      unitLinked: linked.has(`${entityKind}:${entityId}`),
    };
  });
}

export async function loadCyclePlace(userId: string, input: { year?: number; unitId?: string; taskId?: string; registryId?: string } = {}) {
  const who = await whoOf(userId);
  return readPlace(await getSql(), who, input);
}

export async function confirmPeriodYear(userId: string, input: { periodId?: string; year?: number; unitId?: string }): Promise<CycleMutation> {
  const who = await whoOf(userId);
  if (!who.organize) throw new Error("Год неразобранного периода подтверждает сотрудник СУР или администратор");
  const periodId = clip(input.periodId, 40);
  const year = yearOf(input.year, 0);
  if (!periodId || !year) throw new Error("Укажите период и год учёта");
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const period = (await tx`select id, classification from assess_periods where id = ${periodId} for update`)[0];
    if (!period) throw new Error("Период не найден");
    const campaignId = await ensureCampaign(tx, year, who.actor);
    await tx`
      update assess_periods set accounting_year = ${year}, classification = 'annual'
      where id = ${periodId}
    `;
    const registries = await tx`select id, unit_id as "unitId" from assess_registries where period_id = ${periodId}`;
    for (const registry of registries) {
      const clash = (await tx`
        select id from assess_registries
        where campaign_id = ${campaignId} and unit_id = ${text(registry.unitId)} and review_kind = 'annual' and id <> ${text(registry.id)}
      `)[0];
      if (clash) continue;
      await tx`
        update assess_registries set accounting_year = ${year}, review_kind = 'annual', campaign_id = ${campaignId}
        where id = ${text(registry.id)}
      `;
    }
    await history(tx, "", "", "classify-year", "Год подтверждён уполномоченным лицом, не миграцией и не дедлайном.", who.actor, { periodId, year });
    return { ok: true, place: await readPlace(tx, who, { year, unitId: input.unitId }) };
  });
}

async function readCompositionBranch(sql: Sql, processId: string): Promise<CompositionBranch> {
  const process = await sourceOf(sql, "process", processId);
  if (!process || process.archived) throw new Error("Процесс недоступен для включения ветки");
  const processName = process.name;
  const rows = await sql`
    select id, name, owner, parent_sub_id as "parentSubId", archived_at,
           coalesce(nullif(ref_code, ''), tech_process_code, '') as code
    from subprocesses where parent_id = ${processId} order by name, id
  `;
  const live = rows.filter((row) => !row.archived_at);
  const byId = new Map(live.map((row) => [text(row.id), row]));
  function pathOf(row: Record<string, unknown>) {
    const names = [text(row.name)];
    const guard = new Set<string>([text(row.id)]);
    let cursor = text(row.parentSubId);
    while (cursor && !guard.has(cursor)) {
      guard.add(cursor);
      const parent = byId.get(cursor);
      if (!parent) break;
      names.unshift(text(parent.name));
      cursor = text(parent.parentSubId);
    }
    names.unshift(processName);
    return names.join(" › ");
  }
  return {
    processId,
    children: live.map((row) => ({
      id: text(row.id), parentId: processId, name: text(row.name), owner: text(row.owner),
      code: text(row.code), path: pathOf(row as Record<string, unknown>),
    })),
    archived: rows.filter((row) => row.archived_at).length,
  };
}

export async function loadCompositionBranch(userId: string, input: { unitId: string; processId: string }) {
  const who = await whoOf(userId);
  editor(who);
  const sql = await getSql();
  if (!who.organize && !(await memberUnits(sql, userId)).some((unit) => unit.id === input.unitId)) {
    throw new Error("Подразделение вам не назначено");
  }
  return readCompositionBranch(sql, clip(input.processId, 40));
}

export async function saveProcessComposition(userId: string, input: CompositionInput): Promise<CycleMutation> {
  const who = await whoOf(userId);
  editor(who);
  const today = mskToday();
  const year = yearOf(input.year, Number(today.slice(0, 4)));
  const unitId = clip(input.unitId, 40);
  const kind = reviewKind(input.reviewKind);
  const expected = Number(input.expectedVersion ?? 0);
  if (!unitId || !Array.isArray(input.items) || !Number.isSafeInteger(expected) || expected < 0) {
    throw new Error("Некорректный состав или версия");
  }
  const items = new Map<string, { kind: "process" | "subprocess"; id: string }>();
  for (const item of input.items) {
    if (!item || (item.kind !== "process" && item.kind !== "subprocess") || !item.id || item.id !== clip(item.id, 40)) {
      throw new Error("Некорректная строка состава");
    }
    const key = `${item.kind}:${item.id}`;
    if (items.has(key)) throw new Error("В составе повторяется одна и та же строка");
    items.set(key, { kind: item.kind, id: item.id });
  }
  const sql = await getSql();
  const reachable = who.organize || (await memberUnits(sql, who.actor.id)).some((item) => item.id === unitId);
  if (!canReachUnit({ organize: who.organize, member: reachable })) throw new Error("Подразделение вам не назначено");
  return sql.transaction(async (tx) => {
    let registryId = clip(input.registryId, 40);
    let version = 0;
    const [unit] = await tx`select name from org_units where id = ${unitId} for update`;
    if (!unit) throw new Error("Подразделение не найдено");
    if (kind === "annual") {
      const campaignId = await ensureCampaign(tx, year, who.actor);
      const existing = (await tx`
        select id, version from assess_registries
        where campaign_id = ${campaignId} and unit_id = ${unitId} and review_kind = 'annual'
        for update
      `)[0];
      if (existing) {
        registryId = text(existing.id);
        version = num(existing.version);
      } else {
        if (expected) return { ok: false, conflict: true, message: CONFLICT };
        registryId = await nextId(tx, "SAR");
        await tx`
          insert into assess_registries (id, period_id, unit_id, version, created_by, campaign_id, accounting_year, review_kind, cycle_key)
          values (${registryId}, null, ${unitId}, 1, ${who.actor.id}, ${campaignId}, ${year}, 'annual', '')
        `;
        version = 0;
      }
    } else if (registryId) {
      const existing = (await tx`
        select id, version, unit_id as "unitId" from assess_registries where id = ${registryId} and accounting_year = ${year} and review_kind = 'unscheduled' for update
      `)[0];
      if (!existing || text(existing.unitId) !== unitId) throw new Error("Внеплановый состав не найден");
      version = num(existing.version);
    } else {
      if (expected) return { ok: false, conflict: true, message: CONFLICT };
      registryId = await nextId(tx, "SAR");
      await tx`
        insert into assess_registries (id, period_id, unit_id, version, created_by, accounting_year, review_kind, cycle_key)
        values (${registryId}, null, ${unitId}, 1, ${who.actor.id}, ${year}, 'unscheduled', ${registryId})
      `;
      version = 0;
    }
    if (expected !== version) {
      return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year, unitId, registryId }) };
    }
    const existingRows = await tx`
      select id, entity_kind as "entityKind", entity_id as "entityId", inclusion, work_unit as "workUnit", parent_process_id as "parentProcessId"
      from assess_rows where registry_id = ${registryId}
    `;
    const existingByKey = new Map(existingRows.map((row) => [`${kindOf(row.entityKind)}:${text(row.entityId)}`, row]));
    const existingKeys = new Map([...existingByKey].filter(([, row]) => text(row.inclusion) === "active"));
    const checkedChildren = new Map<string, Set<string>>();
    for (const branch of input.branches ?? []) {
      if (!items.has(`process:${branch.processId}`) || checkedChildren.has(branch.processId) || !Array.isArray(branch.childIds)) {
        throw new Error("Некорректный запрос ветки");
      }
      const current = await readCompositionBranch(tx, branch.processId);
      if (!sameBranch(current.children.map((row) => row.id), branch.childIds)) {
        throw new Error("Каталог изменился. Обновите ветку перед сохранением");
      }
      checkedChildren.set(branch.processId, new Set(branch.childIds));
    }
    const subIds = [...new Set([
      ...[...items.values()].filter((item) => item.kind === "subprocess").map((item) => item.id),
      ...[...checkedChildren.values()].flatMap((ids) => [...ids]),
    ])];
    const subs = await tx`
      select id, name, owner, parent_id as "parentProcessId", parent_sub_id as "parentSubId",
             coalesce(nullif(ref_code, ''), tech_process_code, '') as code, archived_at as archived
      from subprocesses where id in (select jsonb_array_elements_text(${JSON.stringify(subIds)}::jsonb))
    `;
    const processIds = [...new Set([
      ...[...items.values()].filter((item) => item.kind === "process").map((item) => item.id),
      ...subs.map((item) => text(item.parentProcessId)),
    ])];
    const processes = await tx`
      select id, name, owner, id as "parentProcessId", '' as "parentSubId", coalesce(ref_code, '') as code, archived_at as archived
      from processes where id in (select jsonb_array_elements_text(${JSON.stringify(processIds)}::jsonb))
    `;
    const subById = new Map(subs.map((row) => [text(row.id), row]));
    const processById = new Map(processes.map((row) => [text(row.id), row]));
    const changes = new Map<string, Record<string, unknown>>();
    const retained = new Set(items.keys());
    function stage(kind: "process" | "subprocess", source: Record<string, unknown>, workUnit: boolean, inclusion = "active") {
      const key = `${kind}:${text(source.id)}`;
      const parent = processById.get(text(source.parentProcessId));
      changes.set(key, {
        id: text(existingByKey.get(key)?.id), entity_kind: kind, entity_id: text(source.id),
        parent_process_id: text(source.parentProcessId), perimeter_parent: text(source.parentSubId),
        inclusion, work_unit: workUnit, stored_name: text(source.name), stored_code: text(source.code), stored_owner: text(source.owner),
        stored_path: kind === "subprocess" && parent ? `${text(parent.name)} › ${text(source.name)}` : text(source.name),
      });
    }
    for (const [key, item] of items) {
      const source = (item.kind === "process" ? processById : subById).get(item.id);
      const saved = existingKeys.get(key);
      if ((!source || source.archived) && saved) {
        if (!truthy(saved.workUnit)) {
          await tx`update assess_rows set work_unit = true, updated_at = now() where id = ${text(saved.id)}`;
        }
        const parentId = text(saved.parentProcessId);
        if (item.kind === "subprocess" && !items.has(`process:${parentId}`)) {
          const parentKey = `process:${parentId}`;
          retained.add(parentKey);
          const parent = existingKeys.get(parentKey);
          if (parent && truthy(parent.workUnit)) {
            await tx`update assess_rows set work_unit = false, updated_at = now() where id = ${text(parent.id)}`;
          }
        }
        continue;
      }
      if (!source || source.archived) throw new Error("Источник недоступен для включения в состав");
      const parentId = text(source.parentProcessId);
      if (item.kind === "subprocess") {
        const parent = processById.get(parentId);
        const parentKey = `process:${parentId}`;
        const parentSelected = items.has(parentKey);
        if (!parent || (parent.archived && !saved)) throw new Error("Родительский процесс недоступен");
        if (!parentSelected && !retained.has(parentKey)) {
          retained.add(parentKey);
          stage("process", parent, false);
        }
      }
      if (saved && !checkedChildren.has(parentId)) {
        if (!truthy(saved.workUnit)) {
          await tx`update assess_rows set work_unit = true, updated_at = now() where id = ${text(saved.id)}`;
        }
      } else {
        stage(item.kind, source, true);
      }
    }
    for (const [parentId, childIds] of checkedChildren) {
      for (const id of childIds) {
        const key = `subprocess:${id}`;
        if (items.has(key) || existingByKey.has(key)) continue;
        const source = subById.get(id);
        if (!source || source.archived || source.parentProcessId !== parentId) {
          throw new Error("Каталог изменился. Обновите ветку перед сохранением");
        }
        stage("subprocess", source, false, "excluded");
      }
    }
    const updates = [...changes.values()];
    let next = await reserveIds(tx, "SROW", updates.filter((row) => !row.id).length);
    for (const row of updates) if (!row.id) row.id = `SROW-${++next}`;
    if (updates.length) await tx`
      insert into assess_rows (
        id, registry_id, entity_kind, entity_id, parent_process_id, inclusion, work_state, work_unit, basis,
        stored_name, stored_code, stored_path, stored_owner, perimeter_parent, exclude_reason
      )
      select r.id, ${registryId}, r.entity_kind, r.entity_id, r.parent_process_id, r.inclusion, 'not_started', r.work_unit, 'catalog',
             r.stored_name, r.stored_code, r.stored_path, r.stored_owner, r.perimeter_parent,
             case when r.inclusion = 'excluded' then 'Исключено из периметра при сохранении состава' else '' end
      from jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) as r(
        id text, entity_kind text, entity_id text, parent_process_id text, inclusion text, work_unit boolean,
        stored_name text, stored_code text, stored_path text, stored_owner text, perimeter_parent text
      )
      on conflict (id) do update set
        parent_process_id = excluded.parent_process_id, perimeter_parent = excluded.perimeter_parent,
        inclusion = excluded.inclusion, work_unit = excluded.work_unit, stored_name = excluded.stored_name,
        stored_code = excluded.stored_code, stored_path = excluded.stored_path, stored_owner = excluded.stored_owner, updated_at = now()
    `;
    const removed = existingRows.filter((row) => text(row.inclusion) === "active" &&
      !retained.has(`${kindOf(row.entityKind)}:${text(row.entityId)}`)).map((row) => text(row.id));
    if (removed.length) await tx`
      update assess_rows set inclusion = 'excluded',
        exclude_reason = case when exclude_reason = '' then 'Убрано при сохранении состава' else exclude_reason end,
        updated_at = now()
      where id in (select jsonb_array_elements_text(${JSON.stringify(removed)}::jsonb))
    `;
    const linked = await linkUnitMembers(tx, {
      unitId,
      unitName: text(unit.name),
      actorId: who.actor.id,
      actorLabel: who.actor.label,
      items: [...items.values()],
    });
    await tx`update assess_registries set version = version + 1, updated_at = now() where id = ${registryId}`;
    await history(tx, registryId, "", "composition", "", who.actor, { year, kind, count: items.size, linked });
    return { ok: true, place: await readPlace(tx, who, { year, unitId, registryId: kind === "unscheduled" ? registryId : "" }) };
  });
}

export async function issueReviewTask(userId: string, input: {
  mode?: string;
  year?: number;
  reviewKind?: string;
  unitId?: string;
  registryId?: string;
  scopeKind?: string;
  processId?: string;
  executorId?: string;
  reason?: string;
  dueOn?: string;
  note?: string;
  confirmParallel?: boolean;
  clientRequestId?: string;
  expectedVersion?: number;
}): Promise<CycleMutation> {
  const who = await whoOf(userId);
  if (input.mode !== "issue") throw new Error("Задание на самооценку выдаёт СУРиВК или администратор");
  if (!canIssueTask({ organize: who.organize, act: who.canEdit })) throw new Error("Выдавать задание может сотрудник СУРиВК или администратор");
  const today = mskToday();
  const year = yearOf(input.year, Number(today.slice(0, 4)));
  const kind = reviewKind(input.reviewKind);
  const unitId = clip(input.unitId, 40);
  const registryId = clip(input.registryId, 40);
  const scopeKind: ScopeKind = input.scopeKind === "process" ? "process" : "unit";
  const processId = clip(input.processId, 40);
  const executorId = clip(input.executorId, 80);
  const reason = clip(input.reason, 2000) || (kind === "annual" ? "Годовой пересмотр" : "");
  const dueOn = clip(input.dueOn, 40);
  const requestId = clip(input.clientRequestId, 80);
  if (!requestId) throw new Error("Повторите запуск: нет идентификатора запроса");
  const sql = await getSql();
  const executorCanWork = executorId ? await userCanWork(executorId, unitId) : false;
  return sql.transaction(async (tx) => {
    const registry = (await tx`
      select id, version, unit_id as "unitId", accounting_year as year, review_kind as kind
      from assess_registries where id = ${registryId} for update
    `)[0];
    if (!registry || text(registry.unitId) !== unitId || num(registry.year) !== year) throw new Error("Сначала сохраните состав реестра");
    const same = requestId ? (await tx`
      select id from assess_tasks where initiator_id = ${who.actor.id} and client_request_id = ${requestId} limit 1
    `)[0] : null;
    if (same) return { ok: true, place: await readPlace(tx, who, { year, unitId, taskId: text(same.id), registryId }) };
    if (input.expectedVersion !== undefined && input.expectedVersion !== num(registry.version)) {
      return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year, unitId, registryId }) };
    }
    if (kind === "annual" && reviewKind(registry.kind) !== "annual") throw new Error("Годовое задание берёт годовой реестр, а не внеплановый состав");
    if (kind === "unscheduled" && reviewKind(registry.kind) !== "unscheduled") throw new Error("Внеплановое задание не записывается в годовой реестр");
    const rows = await tx`
      select id, entity_kind as "entityKind", entity_id as "entityId", parent_process_id as "parentProcessId",
             work_unit as "workUnit", inclusion, stored_name as "storedName", stored_code as "storedCode",
             stored_owner as "storedOwner", stored_path as "storedPath", perimeter_parent as "perimeterParent"
      from assess_rows where registry_id = ${registryId} and inclusion = 'active'
    `;
    const objects = rows.filter((row) => isAssessmentObject({ entityKind: kindOf(row.entityKind), workUnit: truthy(row.workUnit) }));
    const chosen = scopeKind === "process"
      ? rows.filter((row) => text(row.parentProcessId) === processId || (kindOf(row.entityKind) === "process" && text(row.entityId) === processId))
      : rows;
    const chosenUnits = chosen.filter((row) => isAssessmentObject({ entityKind: kindOf(row.entityKind), workUnit: truthy(row.workUnit) }));
    const gap = issueGaps({ kind, reason, executorId, dueOn, startedOn: today, itemCount: chosenUnits.length, executorCanWork });
    if (gap) throw new Error(gap);
    const ids = chosenUnits.map((row) => text(row.entityId));
    const overlapRows = await overlappingTasks(tx, year, ids);
    const decision = parallelDecision({ sameRequest: false, overlaps: overlapRows.length, confirm: Boolean(input.confirmParallel) });
    if (decision === "confirm") {
      return {
        ok: false,
        needsConfirm: true,
        message: "По выбранным объектам в этом году уже есть незакрытая работа. Новое задание не объединит результаты. Подтвердите запуск.",
        existing: overlapRows,
        place: await readPlace(tx, who, { year, unitId, registryId }),
      };
    }
    const executor = (await tx`select name, email from "user" where id = ${executorId} limit 1`)[0];
    const campaignId = kind === "annual" ? await ensureCampaign(tx, year, who.actor) : "";
    const taskId = await nextId(tx, "SAT");
    const coverage = coverageOf(chosenUnits.length, objects.length, scopeKind);
    await tx`
      insert into assess_tasks (
        id, accounting_year, review_kind, campaign_id, registry_id, scope_kind, unit_id, process_id, coverage,
        reason, note, initiator_id, initiator_label, executor_id, executor_label, started_on, due_on, status,
        client_request_id, version, origin
      ) values (
        ${taskId}, ${year}, ${kind}, ${campaignId || null}, ${registryId}, ${scopeKind}, ${unitId}, ${scopeKind === "process" ? processId : ""}, ${coverage},
        ${reason}, ${clip(input.note, 2000)}, ${who.actor.id}, ${who.actor.label}, ${executorId}, ${text(executor?.name || executor?.email || "Исполнитель")},
        ${today}::date, ${dueOn}::date, 'issued', ${requestId}, 1, 'user'
      )
    `;
    const first = await reserveIds(tx, "SWR", chosen.length);
    const rowIds = chosen.map((row) => text(row.id));
    await tx`
      insert into assess_work_rows (
        id, task_id, entity_kind, entity_id, parent_process_id, work_unit, inclusion, work_state,
        stored_name, stored_code, stored_owner, stored_path, perimeter_parent
      )
      select 'SWR-' || (${first}::bigint + row_number() over (order by r.id)), ${taskId}, r.entity_kind, r.entity_id,
             r.parent_process_id, (r.entity_kind = 'subprocess' or r.work_unit), 'active', 'not_started', r.stored_name, r.stored_code, r.stored_owner, r.stored_path,
             coalesce(r.perimeter_parent, s.parent_sub_id, '')
      from assess_rows r left join subprocesses s on r.entity_kind = 'subprocess' and s.id = r.entity_id
      where r.id in (select jsonb_array_elements_text(${JSON.stringify(rowIds)}::jsonb))
    `;
    await history(tx, registryId, "", "issue-task", reason, who.actor, { taskId, year, kind, executorId, dueOn, coverage });
    return { ok: true, place: await readPlace(tx, who, { year, unitId, taskId, registryId }) };
  });
}

async function overlappingTasks(sql: Sql, year: number, ids: string[]): Promise<ExistingTaskHint[]> {
  if (!ids.length) return [];
  const rows = await sql`
    select distinct t.id, t.review_kind as kind, t.status, t.due_on as "dueOn", t.reason, w.entity_id as "entityId"
    from assess_tasks t
    join assess_work_rows w on w.task_id = t.id
    where t.accounting_year = ${year} and t.status <> 'cancelled' and w.inclusion = 'active' and w.work_unit
  `;
  const seen = new Set<string>();
  const hints: ExistingTaskHint[] = [];
  for (const row of rows) {
    if (!ids.includes(text(row.entityId)) || seen.has(text(row.id))) continue;
    seen.add(text(row.id));
    hints.push({ id: text(row.id), kind: reviewKind(row.kind), status: text(row.status) as TaskStatus, dueOn: day(row.dueOn), reason: text(row.reason) });
  }
  return hints;
}

function truthy(value: unknown) {
  return value === true || value === "t" || value === "true" || text(value) === "true";
}

async function lockTask(sql: Sql, taskId: string) {
  const task = (await sql`select * from assess_tasks where id = ${taskId} for update`)[0];
  if (!task) throw new Error("Задание не найдено");
  return task;
}

function assertOpen(task: Record<string, unknown>) {
  const status = text(task.status);
  if (status === "completed" || status === "cancelled") throw new Error("Завершённое или отменённое задание только для чтения. Новый пересмотр создаёт новую работу.");
}

export async function saveWorkDraft(userId: string, input: { rowId?: string; conclusion?: string; comment?: string; rowVersion?: number; year?: number }): Promise<CycleMutation> {
  return mutateRow(userId, input, "save");
}
export async function startWorkRow(userId: string, input: { rowId?: string; rowVersion?: number; year?: number }): Promise<CycleMutation> {
  return mutateRow(userId, input, "start");
}

async function mutateRow(userId: string, input: { rowId?: string; conclusion?: string; comment?: string; rowVersion?: number; year?: number }, action: "save" | "start"): Promise<CycleMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const expected = Number(input.rowVersion ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = (await tx`select * from assess_work_rows where id = ${rowId} for update`)[0];
    if (!row) throw new Error("Строка задания не найдена");
    const task = await lockTask(tx, text(row.task_id));
    await assertWorker(who, task);
    assertOpen(task);
    if (!truthy(row.work_unit)) throw new Error("Это группирующая строка процесса. Оценивается вложенная единица, а не родитель автоматически.");
    if (text(row.inclusion) === "excluded") throw new Error("Строка исключена из задания");
    if (text(row.work_state) === "completed") throw new Error("Завершённый результат не переписывается. Новый пересмотр создаёт новую работу.");
    if (action === "start" && text(row.work_state) === "in_progress") {
      return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
    }
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
    if (action === "save") {
      const conclusion = clip(input.conclusion, 4000);
      const comment = clip(input.comment, 4000);
      const draft = (await tx`select id, status from assess_results where work_row_id = ${rowId} and is_current limit 1`)[0];
      if (draft && text(draft.status) === "draft") {
        await tx`update assess_results set conclusion = ${conclusion}, comment = ${comment}, saved_at = now(), author_id = ${who.actor.id}, author_label = ${who.actor.label} where id = ${text(draft.id)}`;
      } else {
        const registryRow = await registryRowId(tx, text(task.registry_id), kindOf(row.entity_kind), text(row.entity_id));
        if (!registryRow) throw new Error("Строка состава не найдена");
        if (draft) await tx`update assess_results set is_current = false where id = ${text(draft.id)}`;
        const id = await nextId(tx, "SRES");
        await tx`
          insert into assess_results (id, row_id, work_row_id, version, status, is_current, conclusion, comment, author_id, author_label, saved_at)
          values (${id}, ${registryRow}, ${rowId}, 1, 'draft', true, ${conclusion}, ${comment}, ${who.actor.id}, ${who.actor.label}, now())
        `;
      }
    }
    await tx`update assess_work_rows set work_state = 'in_progress', version = version + 1, updated_at = now() where id = ${rowId}`;
    if (text(task.status) === "issued" || text(task.status) === "draft") {
      await tx`update assess_tasks set status = 'in_progress', version = version + 1, updated_at = now() where id = ${text(task.id)}`;
    }
    await history(tx, text(task.registry_id), rowId, action === "save" ? "save-work" : "start-work", "", who.actor, { taskId: text(task.id) });
    return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
  });
}

async function registryRowId(sql: Sql, registryId: string, kind: "process" | "subprocess", entityId: string) {
  const row = (await sql`
    select id from assess_rows where registry_id = ${registryId} and entity_kind = ${kind} and entity_id = ${entityId} limit 1
  `)[0];
  return text(row?.id);
}

async function assertWorker(who: Who, task: Record<string, unknown>) {
  if (who.organize) return;
  if (text(task.executor_id) !== who.actor.id) throw new Error("Эту строку ведёт назначенный исполнитель");
}

export async function completeWorkRow(userId: string, input: { rowId?: string; rowVersion?: number }): Promise<CycleMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const expected = Number(input.rowVersion ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = (await tx`select * from assess_work_rows where id = ${rowId} for update`)[0];
    if (!row) throw new Error("Строка задания не найдена");
    const task = await lockTask(tx, text(row.task_id));
    await assertWorker(who, task);
    assertOpen(task);
    if (text(row.work_state) === "completed") return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
    const draft = (await tx`select * from assess_results where work_row_id = ${rowId} and is_current limit 1`)[0];
    if (!draft || text(draft.status) !== "draft" || !`${text(draft.conclusion)}\n${text(draft.comment)}`.trim()) {
      throw new Error("Сначала сохраните вывод или комментарий. Завершение не записывает несохранённый текст");
    }
    const kind = kindOf(row.entity_kind);
    const source = await sourceOf(tx, kind, text(row.entity_id));
    if (!source || source.archived) throw new Error("Источник в архиве или недоступен. Завершение не фиксирует скрытый периметр");
    const covered = await workPerimeter(tx, row);
    const snapshot = await richSnapshot(tx, kind, text(row.entity_id), text(row.parent_process_id), source, covered);
    const stored = {
      ...snapshot,
      risks: withoutDetach(snapshot.risks),
      controls: withoutDetach(snapshot.controls),
      systems: withoutDetach(snapshot.systems),
      kris: withoutDetach(snapshot.kris),
      outsource: withoutDetach(snapshot.outsource),
    };
    await tx`
      update assess_results set status = 'completed', snapshot = ${JSON.stringify(stored)}::jsonb, completed_at = now(),
        author_id = ${who.actor.id}, author_label = ${who.actor.label}
      where id = ${text(draft.id)}
    `;
    await tx`update assess_work_rows set work_state = 'completed', version = version + 1, updated_at = now() where id = ${rowId}`;
    if (assessedOnEffect("complete", kind) === "shift-process") {
      const prior = (await tx`select assessed_on as "assessedOn", prev_assessed_on as "prevAssessedOn" from processes where id = ${text(row.entity_id)} and archived_at is null`)[0];
      if (prior) {
        const shifted = shiftAssessed(text(prior.assessedOn), text(prior.prevAssessedOn), mskToday());
        await tx`
          update processes set assessed_on = ${shifted.assessedOn}, prev_assessed_on = ${shifted.prevAssessedOn}, updated_by = ${who.actor.id}
          where id = ${text(row.entity_id)}
        `;
      }
    }
    const siblings = await tx`select inclusion, work_state as "workState", work_unit as "workUnit" from assess_work_rows where task_id = ${text(task.id)}`;
    const decision = completeTaskDecision(siblings.map((item) => ({
      inclusion: text(item.inclusion) === "excluded" ? "excluded" as const : "active" as const,
      workState: (text(item.workState) || "not_started") as WorkState,
      workUnit: truthy(item.workUnit),
    })));
    if (decision === "complete") {
      await tx`update assess_tasks set status = 'completed', version = version + 1, updated_at = now() where id = ${text(task.id)}`;
    }
    await history(tx, text(task.registry_id), rowId, "complete-work", "", who.actor, { taskId: text(task.id), assessedOn: ASSESSED_ON_RULE, taskClosed: decision === "complete" });
    return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
  });
}

async function workPerimeter(sql: Sql, row: Record<string, unknown>) {
  if (row.perimeter_parent == null) return undefined; // Legacy work used the live branch.
  const rows = row.task_id
    ? await sql`select entity_id, perimeter_parent, work_unit, inclusion from assess_work_rows
        where task_id = ${text(row.task_id)} and parent_process_id = ${text(row.parent_process_id)} and entity_kind = 'subprocess'`
    : await sql`select entity_id, perimeter_parent, work_unit, inclusion from assess_rows
        where registry_id = ${text(row.registry_id)} and parent_process_id = ${text(row.parent_process_id)} and entity_kind = 'subprocess'`;
  const root = text(row.entity_kind) === "process" ? "" : text(row.entity_id);
  return coveredSubprocesses(root, rows.map((item) => ({
    id: text(item.entity_id), parentId: text(item.perimeter_parent),
    excluded: item.inclusion === "excluded", workUnit: truthy(item.work_unit),
  })));
}

async function richSnapshot(sql: Sql, kind: "process" | "subprocess", entityId: string, parentProcessId: string, source: { name: string; code: string; owner: string; description: string }, covered?: string[]) {
  const processId = kind === "process" ? entityId : parentProcessId;
  const scope = JSON.stringify(covered ?? [entityId]);
  const entireLegacyProcess = !covered && kind === "process";
  const risks = await sql`
    select r.id, r.name, r.level_before as "levelBefore", r.level_after as "levelAfter", r.owner, r.status,
      coalesce(array_agg(distinct l.id), '{}'::int[]) as detach,
      count(distinct l.id)::int as "detachCount"
    from risk_links l join risks r on r.id = l.risk_id and r.archived_at is null
    where l.process_id = ${processId} and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
    group by r.id, r.name, r.level_before, r.level_after, r.owner, r.status
    order by r.name
  `;
  const controls = await sql`
    select distinct c.id, c.name, c.control_type as "controlType", c.frequency, c.executor, c.owner,
      coalesce((
        select jsonb_agg(jsonb_build_object('linkId', cl.id, 'riskId', r.id, 'riskName', r.name))
        from risk_links l
        join risks r on r.id = l.risk_id and r.archived_at is null
        join control_links cl on cl.risk_id = r.id and cl.control_id = c.id
        where l.process_id = ${processId} and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
      ), '[]'::jsonb) as "riskDetach",
      coalesce((
        select jsonb_agg(cpl.id)
        from control_process_links cpl
        where cpl.control_id = c.id and cpl.process_id = ${processId}
          and (${entireLegacyProcess} or coalesce(cpl.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
      ), '[]'::jsonb) as "processDetach",
      coalesce((
        select count(*)::int from control_process_links cpl
        where cpl.control_id = c.id and cpl.process_id = ${processId}
          and (${entireLegacyProcess} or coalesce(cpl.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
      ), 0) as "directCount",
      coalesce((
        select count(distinct cl.id)::int
        from risk_links l
        join control_links cl on cl.risk_id = l.risk_id and cl.control_id = c.id
        where l.process_id = ${processId}
          and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
          and not exists (
            select 1 from risk_links other
            where other.risk_id = l.risk_id
              and not (
                other.process_id = ${processId}
                and (${entireLegacyProcess} or coalesce(other.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
              )
          )
      ), 0) as "ownCount",
      coalesce((
        select count(distinct cl.id)::int
        from risk_links l
        join control_links cl on cl.risk_id = l.risk_id and cl.control_id = c.id
        where l.process_id = ${processId}
          and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
          and exists (
            select 1 from risk_links other
            where other.risk_id = l.risk_id
              and not (
                other.process_id = ${processId}
                and (${entireLegacyProcess} or coalesce(other.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
              )
          )
      ), 0) as "sharedCount"
    from controls c
    where c.archived_at is null and (
      c.id in (
        select cl.control_id
        from risk_links l
        join risks r on r.id = l.risk_id and r.archived_at is null
        join control_links cl on cl.risk_id = r.id
        where l.process_id = ${processId} and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
      )
      or c.id in (
        select cpl.control_id
        from control_process_links cpl
        where cpl.process_id = ${processId} and (${entireLegacyProcess} or coalesce(cpl.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
      )
    )
    order by c.name
  `;
  const kris = await sql`
    select k.id, k.name,
      coalesce(jsonb_agg(distinct jsonb_build_object('linkId', kl.id, 'riskId', r.id, 'riskName', r.name)), '[]'::jsonb) as detach,
      count(distinct kl.id) filter (where not exists (
        select 1 from risk_links other
        where other.risk_id = r.id
          and not (
            other.process_id = ${processId}
            and (${entireLegacyProcess} or coalesce(other.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
          )
      ))::int as "ownCount",
      count(distinct kl.id) filter (where exists (
        select 1 from risk_links other
        where other.risk_id = r.id
          and not (
            other.process_id = ${processId}
            and (${entireLegacyProcess} or coalesce(other.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
          )
      ))::int as "sharedCount"
    from risk_links l join risks r on r.id = l.risk_id and r.archived_at is null
    join kri_links kl on kl.risk_id = r.id
    join kris k on k.id = kl.kri_id and k.archived_at is null
    where l.process_id = ${processId} and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
    group by k.id, k.name
    order by k.name
  `;
  const systems = await sql`
    select i.id, i.name, coalesce(array_agg(distinct l.id), '{}'::int[]) as detach,
      count(distinct l.id)::int as "detachCount"
    from it_links l join it_systems i on i.id = l.it_id and i.archived_at is null
    where l.process_id = ${processId} and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
    group by i.id, i.name
    order by i.name
  `;
  const outsource = await sql`
    select o.id, o.name, coalesce(array_agg(distinct l.id), '{}'::int[]) as detach,
      count(distinct l.id)::int as "detachCount"
    from os_links l join outsource o on o.id = l.os_id and o.archived_at is null
    where l.process_id = ${processId} and (${entireLegacyProcess} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
    group by o.id, o.name
    order by o.name
  `;
  const subprocesses = await sql`
    select id, name, owner from subprocesses where parent_id = ${processId} and archived_at is null
    and (${entireLegacyProcess} or (id <> ${entityId} and id in (select jsonb_array_elements_text(${scope}::jsonb))))
    order by name
  `;
  return {
    capturedAt: new Date().toISOString(),
    process: { id: entityId, name: source.name, code: source.code, owner: source.owner, description: source.description },
    risks: risks.map((row) => ({ id: text(row.id), name: text(row.name), levelBefore: text(row.levelBefore), levelAfter: text(row.levelAfter), owner: text(row.owner), status: text(row.status), detach: linkIds(row.detach), detachCount: num(row.detachCount) })),
    controls: controls.map((row) => ({ id: text(row.id), name: text(row.name), controlType: text(row.controlType), frequency: text(row.frequency), executor: text(row.executor), owner: text(row.owner), riskDetach: linkRows(row.riskDetach), processDetach: linkIds(row.processDetach), directCount: num(row.directCount), ownCount: num(row.ownCount), sharedCount: num(row.sharedCount) })),
    subprocesses: subprocesses.map((row) => ({ id: text(row.id), name: text(row.name), owner: text(row.owner) })),
    systems: systems.map((row) => ({ id: text(row.id), name: text(row.name), detach: linkIds(row.detach), detachCount: num(row.detachCount) })),
    kris: kris.map((row) => ({ id: text(row.id), name: text(row.name), detach: linkRows(row.detach), ownCount: num(row.ownCount), sharedCount: num(row.sharedCount) })),
    outsource: outsource.map((row) => ({ id: text(row.id), name: text(row.name), detach: linkIds(row.detach), detachCount: num(row.detachCount) })),
  };
}

export async function excludeWorkRow(userId: string, input: { rowId?: string; reason?: string; rowVersion?: number }): Promise<CycleMutation> {
  const who = await whoOf(userId);
  editor(who);
  const rowId = clip(input.rowId, 40);
  const reason = clip(input.reason, 2000);
  const expected = Number(input.rowVersion ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const row = (await tx`select * from assess_work_rows where id = ${rowId} for update`)[0];
    if (!row) throw new Error("Строка задания не найдена");
    const task = await lockTask(tx, text(row.task_id));
    await assertWorker(who, task);
    assertOpen(task);
    if (num(row.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
    if (text(row.work_state) !== "not_started" && !reason) throw new Error("Для начатой или завершённой строки укажите основание исключения");
    await tx`
      update assess_work_rows set inclusion = 'excluded', exclude_reason = ${reason}, version = version + 1, updated_at = now()
      where id = ${rowId}
    `;
    await history(tx, text(task.registry_id), rowId, "exclude-work", reason, who.actor, { taskId: text(task.id) });
    return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId: text(task.id) }) };
  });
}

export async function changeTaskDue(userId: string, input: { taskId?: string; dueOn?: string; reason?: string; version?: number }): Promise<CycleMutation> {
  const who = await whoOf(userId);
  if (!who.organize && !who.canEdit) throw new Error("Для вашей роли это действие закрыто");
  const taskId = clip(input.taskId, 40);
  const dueOn = clip(input.dueOn, 40);
  const reason = clip(input.reason, 2000);
  const expected = Number(input.version ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    if (!who.organize && text(task.executor_id) !== who.actor.id && text(task.initiator_id) !== who.actor.id) throw new Error("Срок меняет инициатор, исполнитель или сотрудник СУР");
    assertOpen(task);
    if (num(task.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId }) };
    const plan = dueChangePlan(num(task.accounting_year), dueOn, day(task.started_on), reason);
    if (!plan.ok) throw new Error(plan.message);
    await tx`update assess_tasks set due_on = ${dueOn}::date, version = version + 1, updated_at = now() where id = ${taskId}`;
    await history(tx, text(task.registry_id), "", "change-due", reason, who.actor, { taskId, dueOn, year: plan.year });
    return { ok: true, place: await readPlace(tx, who, { year: plan.year, unitId: text(task.unit_id), taskId }) };
  });
}

export async function cancelTask(userId: string, input: { taskId?: string; reason?: string; version?: number }): Promise<CycleMutation> {
  const who = await whoOf(userId);
  editor(who);
  const taskId = clip(input.taskId, 40);
  const reason = clip(input.reason, 2000);
  if (!reason) throw new Error("Укажите основание отмены");
  const expected = Number(input.version ?? -1);
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const task = await lockTask(tx, taskId);
    if (!who.organize && text(task.initiator_id) !== who.actor.id) throw new Error("Отменить задание может инициатор или сотрудник СУР");
    if (text(task.status) === "cancelled") return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId }) };
    if (text(task.status) === "completed") throw new Error("Завершённое задание не отменяется. Создайте новый пересмотр.");
    if (num(task.version) !== expected) return { ok: false, conflict: true, message: CONFLICT, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId }) };
    await tx`update assess_tasks set status = 'cancelled', version = version + 1, updated_at = now() where id = ${taskId}`;
    await history(tx, text(task.registry_id), "", "cancel-task", reason, who.actor, { taskId });
    return { ok: true, place: await readPlace(tx, who, { year: num(task.accounting_year), unitId: text(task.unit_id), taskId }) };
  });
}

export async function openFollowUp(userId: string, input: {
  taskId?: string;
  reviewKind?: string;
  reason?: string;
  executorId?: string;
  dueOn?: string;
  clientRequestId?: string;
}): Promise<CycleMutation> {
  const who = await whoOf(userId);
  if (!canIssueTask({ organize: who.organize, act: who.canEdit })) throw new Error("Назначить повторный пересмотр может сотрудник СУРиВК или администратор");
  const taskId = clip(input.taskId, 40);
  const reason = clip(input.reason, 2000);
  const requestId = clip(input.clientRequestId, 80);
  const dueOn = clip(input.dueOn, 40);
  const kind = reviewKind(input.reviewKind ?? "unscheduled");
  if (!reason || !requestId || !dueOn) throw new Error("Для нового пересмотра нужны основание, срок и повтор запроса");
  const sql = await getSql();
  const [source] = await sql`select executor_id, unit_id from assess_tasks where id = ${taskId}`;
  if (!source) throw new Error("Задание не найдено");
  const executorId = clip(input.executorId, 80) || text(source.executor_id);
  const executorCanWork = await userCanWork(executorId, text(source.unit_id));
  return sql.transaction(async (tx) => {
    const prior = await lockTask(tx, taskId);
    if (text(prior.status) !== "completed") throw new Error("Новая работа после завершения открывается только у завершённого задания");
    const same = (await tx`select id from assess_tasks where initiator_id = ${who.actor.id} and client_request_id = ${requestId}`)[0];
    if (same) return { ok: true, place: await readPlace(tx, who, { year: num(prior.accounting_year), unitId: text(prior.unit_id), taskId: text(same.id) }) };
    if (!executorCanWork) throw new Error("Исполнитель не может работать с этим периметром. Новый пересмотр права не расширяет.");
    const today = mskToday();
    if (dueOn < today) throw new Error("Срок не может быть раньше даты запуска.");
    const executor = (await tx`select name, email from "user" where id = ${executorId}`)[0];
    const next = await nextId(tx, "SAT");
    const year = yearAfterDue(num(prior.accounting_year), dueOn);
    await tx`
      insert into assess_tasks (
        id, accounting_year, review_kind, campaign_id, registry_id, scope_kind, unit_id, process_id, coverage,
        reason, initiator_id, initiator_label, executor_id, executor_label, started_on, due_on, status,
        prior_task_id, client_request_id, version, origin
      ) values (
        ${next}, ${year}, ${kind}, ${kind === "annual" ? text(prior.campaign_id) || null : null}, ${text(prior.registry_id)}, ${text(prior.scope_kind)},
        ${text(prior.unit_id)}, ${text(prior.process_id)}, ${text(prior.coverage)}, ${reason}, ${who.actor.id}, ${who.actor.label},
        ${executorId}, ${text(executor?.name || executor?.email)}, ${today}::date, ${dueOn}::date, 'issued', ${taskId}, ${requestId}, 1, 'user'
      )
    `;
    const count = num((await tx`select count(*) as n from assess_work_rows where task_id = ${taskId}`)[0]?.n);
    const first = await reserveIds(tx, "SWR", count);
    await tx`
      insert into assess_work_rows (
        id, task_id, entity_kind, entity_id, parent_process_id, work_unit, inclusion, work_state,
        stored_name, stored_code, stored_owner, stored_path, perimeter_parent
      )
      select 'SWR-' || (${first}::bigint + row_number() over (order by id)), ${next}, entity_kind, entity_id,
             parent_process_id, (work_unit or (entity_kind = 'subprocess' and inclusion = 'active')), inclusion, 'not_started', stored_name, stored_code, stored_owner, stored_path, perimeter_parent
      from assess_work_rows where task_id = ${taskId}
    `;
    await history(tx, text(prior.registry_id), "", "follow-up", reason, who.actor, { prior: taskId, taskId: next });
    return { ok: true, place: await readPlace(tx, who, { year, unitId: text(prior.unit_id), taskId: next }) };
  });
}

export async function loadWorkDetail(userId: string, rowIdInput: string, composition = false): Promise<WorkDetail> {
  const who = await whoOf(userId);
  const rowId = clip(rowIdInput, 40);
  const sql = await getSql();
  const row = (composition ? await sql`
    select r.*, t.accounting_year as year, t.unit_id as "unitId"
    from assess_rows r join assess_registries t on t.id = r.registry_id
    where r.id = ${rowId}
  ` : await sql`
    select r.*, t.accounting_year as year, t.unit_id as "unitId", t.executor_id as "executorId", t.initiator_id as "initiatorId", t.review_kind as kind
    from assess_work_rows r join assess_tasks t on t.id = r.task_id
    where r.id = ${rowId}
  `)[0];
  if (!row) throw new Error("Строка задания не найдена");
  const members = await memberUnits(sql, who.actor.id);
  const allowed = who.organize || text(row.executorId) === who.actor.id || text(row.initiatorId) === who.actor.id || members.some((item) => item.id === text(row.unitId));
  if (!allowed) throw new Error("Задание вам не доступно");
  const kind = kindOf(row.entity_kind);
  const source = await sourceOf(sql, kind, text(row.entity_id));
  const sourceState = !source ? "missing" as const : source.archived ? "archived" as const : "active" as const;
  const live = source && !source.archived ? await richSnapshot(sql, kind, text(row.entity_id), text(row.parent_process_id), source, await workPerimeter(sql, row)) : null;
  const separate = new Set((await sql`
    select entity_id as id from assess_work_rows
    where task_id = ${text(row.task_id)} and entity_kind = 'subprocess' and work_unit and inclusion = 'active'
  `).map((item) => text(item.id)));
  const result = (await sql`
    select status, conclusion, comment, completed_at as "completedAt", author_label as "authorLabel", snapshot
    from assess_results where work_row_id = ${rowId} and is_current limit 1
  `)[0];
  const snapshot = result?.snapshot && typeof result.snapshot === "object" ? result.snapshot as {
    process?: { description?: string };
    risks?: { id: string; name: string; levelBefore: string; levelAfter: string }[];
    controls?: { id: string; name: string }[];
    subprocesses?: { id: string; name: string }[];
    systems?: { id: string; name: string }[];
    outsource?: { id: string; name: string }[];
    kris?: { id: string; name: string }[];
  } : null;
  const completed = text(result?.status) === "completed" && Boolean(snapshot);
  const historyRows = await sql`
    select kind, reason, actor_label as "actorLabel", created_at as "createdAt"
    from assess_history where row_id = ${rowId} or (kind in ('issue-task', 'change-due', 'cancel-task', 'follow-up') and payload->>'taskId' = ${text(row.task_id)})
    order by created_at desc limit 30
  `;
  const others = await sql`
    select distinct t.id, t.review_kind as kind, t.status, t.due_on as "dueOn"
    from assess_tasks t join assess_work_rows w on w.task_id = t.id
    where t.accounting_year = ${num(row.year)} and w.entity_id = ${text(row.entity_id)} and t.id <> ${text(row.task_id)} and t.status <> 'cancelled'
  `;
  return {
    rowId,
    version: num(row.version),
    visibility: {
      risks: Boolean(who.isAdmin || who.allows["view.risks"]),
      controls: Boolean(who.isAdmin || who.allows["view.controls"]),
      assets: Boolean(who.isAdmin || who.allows["view.assets"]),
    },
    description: sourceState === "active" ? text(source?.description) : text(snapshot?.process?.description),
    sourceState,
    coverage: truthy(row.work_unit)
      ? "Это единица работы задания. Завершение другого задания или родителя её не закрывает."
      : "Строка группирует подпроцессы и сама единицей оценки не является.",
    subprocesses: (completed ? snapshot?.subprocesses ?? [] : live?.subprocesses ?? []).map((item) => ({ ...item, separate: separate.has(item.id) })),
    risks: (!who.isAdmin && !who.allows["view.risks"] ? [] : completed ? snapshot?.risks ?? [] : live?.risks ?? []).map((item) => ({ id: item.id, name: item.name, levelBefore: item.levelBefore, levelAfter: item.levelAfter, linkIds: linkIds("detach" in item ? item.detach : []), canUnlink: !completed && num("detachCount" in item ? item.detachCount : 0) > 0, shared: false })),
    controls: (!who.isAdmin && !who.allows["view.controls"] ? [] : completed ? snapshot?.controls ?? [] : live?.controls ?? []).map((item) => {
      const own = num("ownCount" in item ? item.ownCount : 0);
      const direct = num("directCount" in item ? item.directCount : 0);
      const sharedCount = num("sharedCount" in item ? item.sharedCount : 0);
      return { id: item.id, name: item.name, riskLinks: linkRows("riskDetach" in item ? item.riskDetach : []), processLinkIds: linkIds("processDetach" in item ? item.processDetach : []), canUnlink: !completed && own + direct > 0, shared: !completed && sharedCount > 0 && own + direct === 0 };
    }),
    systems: (!who.isAdmin && !who.allows["view.assets"] ? [] : completed ? snapshot?.systems ?? [] : live?.systems ?? []).map((item) => ({ id: item.id, name: item.name, linkIds: linkIds("detach" in item ? item.detach : []), canUnlink: !completed && num("detachCount" in item ? item.detachCount : 0) > 0, shared: false })),
    kris: (!who.isAdmin && !who.allows["view.kri"] ? [] : completed ? snapshot?.kris ?? [] : live?.kris ?? []).map((item) => {
      const own = num("ownCount" in item ? item.ownCount : 0);
      const sharedCount = num("sharedCount" in item ? item.sharedCount : 0);
      return { id: item.id, name: item.name, links: linkRows("detach" in item ? item.detach : []), canUnlink: !completed && own > 0, shared: !completed && sharedCount > 0 && own === 0 };
    }),
    outsource: (!who.isAdmin && !who.allows["view.assets"] ? [] : completed ? snapshot?.outsource ?? [] : live?.outsource ?? []).map((item) => ({ id: item.id, name: item.name, linkIds: linkIds("detach" in item ? item.detach : []), canUnlink: !completed && num("detachCount" in item ? item.detachCount : 0) > 0, shared: false })),
    result: result ? { status: text(result.status), conclusion: text(result.conclusion), comment: text(result.comment), completedAt: result.completedAt ? text(result.completedAt) : "", authorLabel: text(result.authorLabel) } : null,
    history: historyRows.map((item) => ({ kind: text(item.kind), reason: text(item.reason), actorLabel: text(item.actorLabel), createdAt: text(item.createdAt) })),
    levelChanges: !who.isAdmin && !who.allows["view.risks"] ? [] : levelDrift(snapshot?.risks ?? null, live?.risks ?? null),
    otherTasks: others.map((item) => ({ id: text(item.id), kind: reviewKind(item.kind), status: text(item.status) as TaskStatus, dueOn: day(item.dueOn) })),
    currentHidden: Boolean(snapshot) && !live,
  };
}

const SHARED_LINK = "Связь идёт через риск, который используется и в других объектах. Здесь её снять нельзя. Карточка не удаляется.";

export async function detachWorkLink(userId: string, input: { rowId?: string; composition?: boolean; kind?: string; objectId?: string }): Promise<{ removed: number; keptShared: boolean }> {
  const who = await whoOf(userId);
  editor(who);
  if (!who.isAdmin && !who.allows["act.edit"]) throw new Error("Для вашей роли это действие закрыто");
  const rowId = clip(input.rowId, 40);
  const objectId = clip(input.objectId, 40);
  const kind = text(input.kind);
  if (!rowId || !objectId) throw new Error("Не указана связь");
  if (kind !== "risk" && kind !== "control" && kind !== "kri" && kind !== "it" && kind !== "os") throw new Error("Такую связь отсюда не снимают");
  const sql = await getSql();
  const composition = Boolean(input.composition);
  const row = (composition ? await sql`
    select r.*, null::text as status, null::text as executor_id
    from assess_rows r where r.id = ${rowId}
  ` : await sql`
    select r.*, t.status, t.executor_id
    from assess_work_rows r join assess_tasks t on t.id = r.task_id
    where r.id = ${rowId}
  `)[0];
  if (!row) throw new Error("Строка задания не найдена");
  if (!composition) {
    assertOpen(row);
    await assertWorker(who, row);
  }
  if (text(row.inclusion) === "excluded" || text(row.work_state) === "completed") throw new Error("Завершённая или исключённая строка только для чтения");
  const entityKind = kindOf(row.entity_kind);
  const source = await sourceOf(sql, entityKind, text(row.entity_id));
  if (!source || source.archived) throw new Error("Источник в архиве или недоступен");
  const covered = await workPerimeter(sql, row);
  const processId = entityKind === "process" ? text(row.entity_id) : text(row.parent_process_id);
  const scope = JSON.stringify(covered ?? [text(row.entity_id)]);
  const entire = !covered && entityKind === "process";
  const registry = await import("./store");
  let removed = 0;
  let keptShared = false;
  if (kind === "risk") {
    const links = entire
      ? await sql`select id from risk_links where risk_id = ${objectId} and process_id = ${processId}`
      : await sql`select id from risk_links where risk_id = ${objectId} and process_id = ${processId} and coalesce(subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb))`;
    for (const link of links) {
      await registry.unlinkRiskProcess(userId, num(link.id));
      removed += 1;
    }
  } else if (kind === "it" || kind === "os") {
    const links = kind === "it"
      ? entire
        ? await sql`select id from it_links where it_id = ${objectId} and process_id = ${processId}`
        : await sql`select id from it_links where it_id = ${objectId} and process_id = ${processId} and coalesce(subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb))`
      : entire
        ? await sql`select id from os_links where os_id = ${objectId} and process_id = ${processId}`
        : await sql`select id from os_links where os_id = ${objectId} and process_id = ${processId} and coalesce(subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb))`;
    for (const link of links) {
      await registry.unlinkAsset(userId, kind, num(link.id));
      removed += 1;
    }
  } else if (kind === "control") {
    const direct = entire
      ? await sql`select id from control_process_links where control_id = ${objectId} and process_id = ${processId}`
      : await sql`select id from control_process_links where control_id = ${objectId} and process_id = ${processId} and coalesce(subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb))`;
    for (const link of direct) {
      await registry.unlinkControlProcess(userId, num(link.id));
      removed += 1;
    }
    const via = await sql`
      select distinct cl.id,
        exists (
          select 1 from risk_links other
          where other.risk_id = l.risk_id
            and not (
              other.process_id = ${processId}
              and (${entire} or coalesce(other.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
            )
        ) as shared
      from risk_links l
      join control_links cl on cl.risk_id = l.risk_id and cl.control_id = ${objectId}
      where l.process_id = ${processId}
        and (${entire} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
    `;
    for (const link of via) {
      if (truthy(link.shared)) {
        keptShared = true;
        continue;
      }
      await registry.unlinkControl(userId, num(link.id));
      removed += 1;
    }
  } else {
    const via = await sql`
      select distinct kl.id,
        exists (
          select 1 from risk_links other
          where other.risk_id = l.risk_id
            and not (
              other.process_id = ${processId}
              and (${entire} or coalesce(other.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
            )
        ) as shared
      from risk_links l
      join kri_links kl on kl.risk_id = l.risk_id and kl.kri_id = ${objectId}
      where l.process_id = ${processId}
        and (${entire} or coalesce(l.subprocess_id, '') in (select jsonb_array_elements_text(${scope}::jsonb)))
    `;
    for (const link of via) {
      if (truthy(link.shared)) {
        keptShared = true;
        continue;
      }
      await registry.unlinkKri(userId, num(link.id));
      removed += 1;
    }
  }
  if (!removed && keptShared) throw new Error(SHARED_LINK);
  if (!removed) throw new Error("Связь с этим объектом уже снята");
  return { removed, keptShared };
}

export async function loadExecutors(userId: string, input: { unitId?: string; registryId?: string; processId?: string }): Promise<{ options: ExecutorOption[]; ownerHint: string }> {
  const who = await whoOf(userId);
  if (!canIssueTask({ organize: who.organize, act: who.canEdit })) throw new Error("Выдавать задание может сотрудник СУРиВК или администратор");
  const unitId = clip(input.unitId, 40);
  const registryId = clip(input.registryId, 40);
  const processId = clip(input.processId, 40);
  const sql = await getSql();
  if (!(await sql`select id from assess_registries where id = ${registryId} and unit_id = ${unitId}`)[0]) {
    throw new Error("Сначала сохраните состав реестра");
  }
  const canSeeProcess = Boolean(who.isAdmin || who.allows["view.processes"]);
  const [owner] = processId ? await sql`
    select case when ${canSeeProcess} then p.owner_employee_id end as "employeeId" from processes p
    where p.id = ${processId} and p.archived_at is null and exists (
      select 1 from assess_rows r where r.registry_id = ${registryId} and r.inclusion = 'active'
        and ((r.entity_kind = 'process' and r.entity_id = p.id) or r.parent_process_id = p.id)
    )
  ` : [];
  if (processId && !owner) throw new Error("Процесс вне доступного состава");
  const people = await sql`
    select distinct u.id, u.name, u.email
    from "user" u
    join employees e on e.email <> '' and lower(e.email) = lower(u.email)
    where e.active and u."emailVerified" and e.unit_id = ${unitId}
    union
    select u.id, u.name, u.email
    from app_roles r
    join "user" u on u.id = r.user_id
    where r.role in ('sur', 'sur_head')
    order by name, id
  `;
  const options: ExecutorOption[] = [];
  for (const person of people.slice(0, 80)) {
    if (!(await userCanWork(text(person.id), unitId))) continue;
    options.push({ id: text(person.id), label: text(person.name || person.email), hint: "" });
  }
  if (who.canEdit && !options.some((item) => item.id === who.actor.id) && await userCanWork(who.actor.id, unitId)) {
    options.unshift({ id: who.actor.id, label: who.actor.label, hint: "Вы" });
  }
  let ownerHint = "Владелец процесса не предложен: нет однозначной учётной записи.";
  if (processId && canSeeProcess) {
    const employeeId = text(owner?.employeeId);
    if (!employeeId) ownerHint = "У процесса нет сотрудника-владельца. Совпадение имени не используется.";
    else {
      const emails = await sql`select email from employees where id = ${employeeId} and active and email <> ''`;
      const matches = [];
      for (const email of emails) {
        const users = await sql`select id from "user" where "emailVerified" and lower(email) = lower(${text(email.email)})`;
        for (const user of users) {
          matches.push({ userId: text(user.id), canWork: await userCanWork(text(user.id), unitId) });
        }
      }
      const assigned = ownerAssignment(matches);
      if (!assigned.ok) ownerHint = assigned.message;
      else {
        ownerHint = "Владелец сопоставлен одной учётной записи и может быть выбран исполнителем. Владелец процесса при этом не меняется.";
        const option = options.find((item) => item.id === assigned.userId);
        if (option) option.hint = "Владелец процесса";
        else {
          const [user] = await sql`select name, email from "user" where id = ${assigned.userId}`;
          if (user) options.unshift({ id: assigned.userId, label: text(user.name || user.email), hint: "Владелец процесса" });
        }
      }
    }
  }
  return { options, ownerHint };
}
