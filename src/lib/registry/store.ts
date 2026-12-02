// @ts-nocheck
import type { ProcessRow, RiskRow } from "./types";
import { groupByOwner } from "./performance";
import { normalizePage, pageResult } from "./pagination";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHash } from "node:crypto";
import { REFERENCE_GROUPS, canEditReference, type ReferenceInput, type ReferenceRow } from "./reference";
import { planReferences } from "./reference-plan";
import { getSql, type Sql } from "@/lib/db";
import { registryDemoEnabled, registryDemoUserId } from "@/lib/env.server";
import { appetiteAccess, incidentEventAccess, canAccessAuditPlan, continuityAccess, defaultGrantRows, GRANT_KEYS, isAppRole, isAuditPlanAbility, isRoleGrantConfigurable, levelRank, roleTitle } from "@/lib/registry/access";
import { summarizeWorkplace } from "@/lib/registry/workplace-analytics";
import { normalizeDraft } from "@/lib/registry/draft";
import { acceptanceGaps, classifyFileLink, materialAcceptanceChange } from "@/lib/registry/route";
import { effectiveAfter, gradeOf } from "@/lib/registry/effect";
import { markRouteMaterial, queueAcceptanceSignal } from "@/lib/registry/route.server";
import { DICT_LABELS, SHEETS, gridsToCsv, kindFromLabel, parseCsvWorkbook, cell as sheetCell, columnValue, mergeField, templateGrids } from "@/lib/registry/workbook";
import { parseTreatments } from "@/lib/registry/treatment";
import { asRecord, incidentDue, knownObjectKind, mergeTemplateValues, promoteItIdentity, shiftAssessed, syncIncidentCard } from "@/lib/registry/template-profile";
import { filterAssess } from "@/lib/registry/assess-scope";
import { linkUnitMembers } from "@/lib/registry/unit-member";
import { assertAuditMayStart, noteAuditChange, noteAuditRemoved, recordRecommendationEvents } from "@/lib/registry/audit/programs";
import { auditAllowedScope, planThematicAudit } from "@/lib/registry/audit/thematic";
import { addBaseControl, saveTestDesign, testPlanGaps } from "@/lib/registry/audit/tests";
import { storeAuditScores } from "@/lib/registry/audit/score";
import { auditByRequest, requestKeyOf } from "@/lib/registry/audit/idempotency";
import { setTechLink } from "@/lib/registry/on/tech-data";
import { exchangeError } from "./exchange-error";

function clip(value, max) {
	if (typeof value !== "string") return "";
	return value.trim().slice(0, max);
}
function keep(value, current, max) {
	if (typeof value !== "string") return current;
	return value.trim().slice(0, max);
}
function like(q) {
	return `%${q.replace(/[\\%_]/g, "")}%`;
}
const registryTransactionSql = new AsyncLocalStorage<Sql>();

async function withRegistryTransaction<T>(work: (sql: Sql) => Promise<T>): Promise<T> {
	const root = await getSql();
	// Nested store calls, including access checks, must use the same connection.
	return root.transaction((sql) => registryTransactionSql.run(sql, () => work(sql)));
}

export { withRegistryTransaction as withRegistryImportTransaction };

async function sqlClient() {
	return registryTransactionSql.getStore() ?? getSql();
}

const linkedCardViews = new Map([
	["process", "view.processes"], ["subprocess", "view.processes"], ["risk", "view.risks"],
	["control", "view.controls"], ["kri", "view.kri"], ["it", "view.assets"], ["os", "view.assets"],
]);

async function requireLinkedCardViews(userId, kinds) {
	const views = new Set(kinds.map(kind => linkedCardViews.get(kind)).filter(Boolean));
	if (!views.size) return;
	const access = await fetchEffectiveAccess(userId);
	if (!access.assigned || (!access.isAdmin && [...views].some(view => !access.allows[view]))) {
		throw exchangeError(403, "Для вашей роли связанная карточка недоступна");
	}
}
async function nextId(sql, prefix) {
	return `${prefix}-${(await sql`
    insert into id_seq (prefix, n) values (${prefix}, 1)
    on conflict (prefix) do update set n = id_seq.n + 1
    returning n
  `)[0]?.n ?? 1}`;
}
async function actorOf(sql, userId, ability = "act.edit", auditPlan = false) {
	if (ability !== "none") {
		const access = await fetchEffectiveAccess(userId);
		const allowed = auditPlan && isAuditPlanAbility(ability)
			? canAccessAuditPlan(access, ability) : access.isAdmin || access.allows[ability];
		if (!allowed) throw new Error("Для вашей роли это действие закрыто");
	}
	const rows = await sql`
    select name, email from "user" where id = ${userId} limit 1
  `;
	return {
		id: userId,
		label: rows[0]?.name || rows[0]?.email || "Коллега"
	};
}
async function decide(sql, actor, entity, entityId, kind, summary) {
	await sql`
    insert into decision_log (entity, entity_id, kind, summary, actor_id, actor_label)
    values (${entity}, ${entityId}, ${kind}, ${summary}, ${actor.id}, ${actor.label})
  `;
}
var ARCHIVE_TABLE = {
	process: "processes",
	subprocess: "subprocesses",
	risk: "risks",
	control: "controls",
	kri: "kris",
	it: "it_systems",
	os: "outsource",
	transfer: "transfers",
	ai: "ai_uses",
	incident: "incidents",
	plan: "audit_plans"
};
async function rowName(sql, kind, id) {
	const table = ARCHIVE_TABLE[kind];
	return (await sql.query(kind === "transfer" ? `select contract as name from transfers where id = $1` : `select name from ${table} where id = $1`, [id]))[0]?.name || "";
}
async function archiveEntity(userId, kind, id) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	if ((!access.isAdmin && !access.allows["act.archive"]) || (kind === "plan" && !canAccessAuditPlan(access, "act.plan"))) {
		throw new Error("Для вашей роли архив закрыт");
	}
	const actor = await actorOf(sql, userId, "none");
  const archive = async db => {
    let name;
    if (kind === "incident") {
      const [row] = await db`
        select i.name, (i.card_kind = 'on_event' or exists (
          select 1 from incident_on_events e where e.incident_id = i.id
        )) as "onEvent" from incidents i where i.id = ${id} for update of i
      `;
      if (row?.onEvent && !incidentEventAccess(access).manage) {
        throw new Error("Для вашей роли архивирование события ОН недоступно");
      }
      name = row?.name;
    } else {
      name = await rowName(db, kind, id);
    }
    if (!name && kind !== "transfer") throw new Error("Запись не найдена");
    const table = ARCHIVE_TABLE[kind];
    if (kind === "plan") await noteAuditRemoved(db, actor, id, name);
    await db.query(`update ${table} set archived_at = now(), archived_by = $2 where id = $1`, [id, actor.id]);
    const summary = `В архиве: ${name || id}`;
    await audit(db, actor, kind, id, "archive", summary);
    await decide(db, actor, kind, id, "archive", summary);
  };
  if (kind === "incident" && !registryTransactionSql.getStore()) return sql.transaction(archive);
  return archive(sql);
}
async function purgeEntity(userId, kind, id) {
	const sql = await sqlClient();
	if (!(await fetchAccess(userId)).isAdmin) throw new Error("Удалять записи может только администратор. Остальные убирают их в архив.");
	const actor = await actorOf(sql, userId, "none");
  const purge = async db => {
    let name;
    if (kind === "incident") {
      const { lockEventWrites } = await import("@/lib/registry/on/events-data");
      await lockEventWrites(db);
      const [row] = await db`select name from incidents where id = ${id} for update`;
      name = row?.name;
      if (name) await db`delete from incident_links where incident_id = ${id}`;
    } else {
      name = await rowName(db, kind, id);
    }
    if (!name && kind !== "transfer") throw new Error("Запись не найдена");
    if (kind === "subprocess") {
      await db`delete from it_links where subprocess_id = ${id}`;
      await db`delete from os_links where subprocess_id = ${id}`;
      await db`delete from risk_links where subprocess_id = ${id}`;
    }
    await db.query(`delete from ${ARCHIVE_TABLE[kind]} where id = $1`, [id]);
    await audit(db, actor, kind, id, "delete", `Удалено: ${name || id}`);
  };
  if (kind === "incident" && !registryTransactionSql.getStore()) return sql.transaction(purge);
  return purge(sql);
}
async function audit(sql, actor, entity, entityId, action, summary) {
	await sql`
    insert into audit_events (entity, entity_id, action, summary, actor_id, actor_label)
    values (${entity}, ${entityId}, ${action}, ${summary}, ${actor.id}, ${actor.label})
  `;
}
async function ensureDict(sql, kind, value) {
	const v = value.trim();
	if (!v) return;
	await sql`
    insert into dictionaries (kind, value) values (${kind}, ${v})
    on conflict (kind, value) do nothing
  `;
}
async function canonicalDict(sql, kind, value, previous) {
	const text = String(value || "").trim();
	if (!text || text === String(previous || "").trim()) return text;
	const row = (await sql`select canonical from dict_aliases where kind = ${kind} and lower(alias) = lower(${text})`)[0];
	return row?.canonical || text;
}
async function countOf(sql, table) {
	return (await sql.query(`select count(*)::int as n from ${table}`))[0]?.n ?? 0;
}
function num(value) {
	return typeof value === "number" ? value : Number(value ?? 0);
}
function hasWideOverviewScope(access) {
	return access.isAdmin || ["sur", "sur_head", "auditor", "eio"].includes(access.role);
}
function visibleJournalEntities(access) {
	const entities = [];
	const sections = [
		["view.processes", "process", "subprocess"], ["view.risks", "risk"], ["view.controls", "control"],
		["view.kri", "kri"], ["view.assets", "it", "os", "ai"], ["view.transfers", "transfer"],
		["view.incidents", "incident"], ["view.assess", "assessment"], ["view.exchange", "import"],
		["view.universe", "recommendation"], ["view.bcp", "bcp", "continuity"],
		["view.appetite", "appetite"], ["view.framework", "framework"],
	];
	for (const [grant, ...kinds] of sections) {
		if (access.allows[grant]) entities.push(...kinds);
	}
	if (canAccessAuditPlan(access, "view.plan")) entities.push("plan", "program");
	if (access.role !== "owner" && access.allows["view.on_report"]) entities.push("on", "report_pack");
	return entities;
}

function canReadLinkHistory(access) {
	// Earlier events contain free-form text without a reference to the linked section.
	return access?.isAdmin || ["view.processes", "view.risks", "view.controls", "view.kri", "view.assets"]
		.every(key => access?.allows[key]);
}
async function overviewScope(sql, userId, access, processTree) {
	if (hasWideOverviewScope(access)) {
		return { allowed: null, scopeLabel: "Весь реестр" };
	}
	const org = await sql`select employee, unit from org_links`;
	const keys = [access.label, access.email].map((item) => item.trim().toLowerCase()).filter(Boolean);
	let myUnits = [...new Set(org.filter((row) => keys.includes(String(row.employee).trim().toLowerCase())).map((row) => row.unit))];
	if (!myUnits.length && userId) {
		const assessed = await sql`
      select unit from assessments
      where created_by = ${userId} and unit <> ''
      order by created_at desc
      limit 1
    `;
		if (assessed[0]?.unit) myUnits = [assessed[0].unit];
	}
	if (!myUnits.length) {
		myUnits = [...new Set(processTree
			.filter((row) => row.createdBy === userId || keys.includes(String(row.owner).trim().toLowerCase()))
			.flatMap((row) => String(row.units || "").split(", ").map((item) => item.trim()).filter(Boolean)))];
	}
	if (myUnits.length) {
		const allowed = new Set(processTree.filter((row) => myUnits.some((unit) => row.units.split(", ").includes(unit))).map((row) => row.id));
		return { allowed, scopeLabel: myUnits.join(", ") };
	}
	const allowed = new Set(processTree.filter((row) => row.createdBy === userId || keys.includes(String(row.owner).trim().toLowerCase())).map((row) => row.id));
	return { allowed, scopeLabel: "Ваши процессы" };
}

export async function fetchWorkplaceAnalytics(userId) {
	const access = await fetchAccess(userId);
	if (!access.isAdmin && (!access.allows["view.home"] || !access.allows["view.risks"])) return null;
	const sql = await sqlClient();
	const processes = hasWideOverviewScope(access) ? [] : await sql`
		select p.id, p.owner, p.created_by as "createdBy",
		       coalesce((select string_agg(u.unit_name, ', ' order by u.unit_name) from process_units u where u.process_id = p.id), '') as units
		from processes p where p.archived_at is null
	`;
	const { allowed, scopeLabel } = await overviewScope(sql, userId, access, processes);
	const processIds = [...(allowed ?? [])];
	const risks = await sql`
		select r.id, r.level_before as "levelBefore", r.level_after as "levelAfter"
		from risks r
		where r.archived_at is null and (
			${allowed === null} or exists (
				select 1 from risk_links l where l.risk_id = r.id and l.process_id = any(${processIds}::text[])
			)
		)
	`;
	const controlLinks = access.isAdmin || access.allows["view.controls"] ? await sql`
		select c.id, l.risk_id as "riskId", c.sur_result as "surResult", c.audit_result as "auditResult"
		from control_links l join controls c on c.id = l.control_id
		where c.archived_at is null and l.risk_id = any(${risks.map((risk) => risk.id)}::text[])
	` : null;
	return { scopeLabel, ...summarizeWorkplace(risks, controlLinks) };
}

async function fetchOverview(userId) {
	const sql = await sqlClient();
	const [processes, risks, controls, kris] = await Promise.all([
		countOf(sql, "processes"),
		countOf(sql, "risks"),
		countOf(sql, "controls"),
		countOf(sql, "kris")
	]);
	const highRows = await sql`
    select count(*)::int as n from risks
    where level_after = 'Высокий' and status <> 'Закрыт'
  `;
	const orphanRows = await sql`
    select
      (select count(*)::int from risks r where not exists (select 1 from risk_links l where l.risk_id = r.id))
      + (select count(*)::int from controls c where not exists (select 1 from control_links l where l.control_id = c.id))
      + (select count(*)::int from kris k where not exists (select 1 from kri_links l where l.kri_id = k.id))
      + (select count(*)::int from it_systems i where not exists (select 1 from it_links l where l.it_id = i.id))
      + (select count(*)::int from outsource o where not exists (select 1 from os_links l where l.os_id = o.id))
      + (select count(*)::int from processes p where not exists (select 1 from process_units u where u.process_id = p.id))
      as n
  `;
	const before = await sql`
    select level_before as level, count(*)::int as n from risks group by level_before
  `;
	const after = await sql`
    select level_after as level, count(*)::int as n from risks group by level_after
  `;
	const known = [
		"Высокий",
		"Средний",
		"Низкий",
		"Не оценено"
	];
	const extra = [...before, ...after].map((r) => r.level).filter((l) => l && !known.includes(l));
	const byLevel = [...known, ...new Set(extra)].map((level) => ({
		level,
		before: num(before.find((r) => r.level === level)?.n),
		after: num(after.find((r) => r.level === level)?.n)
	}));
	const recentProcesses = await sql`
    select p.id, p.name, p.author_label as "authorLabel",
           coalesce((select string_agg(u.unit_name, ', ' order by u.unit_name) from process_units u where u.process_id = p.id), '') as units,
           p.updated_at::text as "updatedAt"
    from processes p
    order by p.updated_at desc
    limit 6
  `;
	const openRisks = await sql`
    select id, name, level_after as "levelAfter", status, owner
    from risks
    where status <> 'Закрыт' and archived_at is null
    order by case level_after when 'Высокий' then 0 when 'Средний' then 1 else 2 end, updated_at desc
    limit 6
  `;
	const access = await fetchAccess(userId);
	const auditRows = await sql`
    select id, action, summary, actor_label as "actorLabel", created_at::text as "createdAt"
    from audit_events
    where ${access.isAdmin} or (
      entity = any(${visibleJournalEntities(access)}::text[])
      and (${Boolean(access.allows["view.transfers"])} or action <> 'transfer')
      and (${canReadLinkHistory(access)} or action not in ('link', 'unlink'))
      and action not in ('accept', 'sign')
    )
    order by id desc
    limit 8
  `;
	const subprocesses = await sql`
    select id, parent_id as "parentId", parent_sub_id as "parentSubId", name, owner
    from subprocesses where archived_at is null order by name
  `;
	const processTree = await sql`
    select p.id, p.name, p.owner, p.created_by as "createdBy",
           coalesce((select string_agg(u.unit_name, ', ' order by u.unit_name) from process_units u where u.process_id = p.id), '') as units,
           (select count(*)::int from risk_links l where l.process_id = p.id) as risks,
           (select count(*)::int from it_links l where l.process_id = p.id) as systems
    from processes p
    where p.archived_at is null
    order by p.name
  `;
	const { allowed, scopeLabel } = await overviewScope(sql, userId, access, processTree);
	let scopedTree = processTree;
	let scopedRecent = recentProcesses;
	let scopedOpen = openRisks;
	let scopedAudit = auditRows;
	let processCount = processes;
	let riskCount = risks;
	let controlCount = controls;
	let kriCount = kris;
	let high = num(highRows[0]?.n);
	let orphanCount = num(orphanRows[0]?.n);
	let levels = byLevel;
	if (allowed) {
		const links = await sql`select process_id as "processId", risk_id as "riskId" from risk_links`;
		const riskIds = new Set(links.filter((row) => allowed.has(row.processId)).map((row) => row.riskId));
		const riskRows = await sql`
      select id, name, level_before as "levelBefore", level_after as "levelAfter", status, owner
      from risks where archived_at is null
    `;
		const scopedRisks = riskRows.filter((row) => riskIds.has(row.id));
		scopedTree = processTree.filter((row) => allowed.has(row.id));
		scopedRecent = recentProcesses.filter((row) => allowed.has(row.id));
		scopedOpen = scopedRisks.filter((row) => row.status !== "Закрыт").slice(0, 6).map((row) => ({
			id: row.id, name: row.name, levelAfter: row.levelAfter, status: row.status, owner: row.owner
		}));
		scopedAudit = [];
		processCount = scopedTree.length;
		riskCount = scopedRisks.length;
		const controlRows = riskIds.size
			? await sql`select count(distinct control_id)::int as n from control_links where risk_id = any(${[...riskIds]})`
			: [{ n: 0 }];
		controlCount = num(controlRows[0]?.n);
		const kriRows = riskIds.size
			? await sql`select count(distinct kri_id)::int as n from kri_links where risk_id = any(${[...riskIds]})`
			: [{ n: 0 }];
		kriCount = num(kriRows[0]?.n);
		high = scopedRisks.filter((row) => row.levelAfter === "Высокий" && row.status !== "Закрыт").length;
		orphanCount = scopedRisks.filter((row) => !links.some((link) => link.riskId === row.id)).length
			+ scopedTree.filter((row) => !row.units).length;
		const known = ["Высокий", "Средний", "Низкий", "Не оценено"];
		levels = known.map((level) => ({
			level,
			before: scopedRisks.filter((row) => row.levelBefore === level).length,
			after: scopedRisks.filter((row) => row.levelAfter === level).length
		}));
	}
	return {
		processes: processCount,
		risks: riskCount,
		controls: controlCount,
		kris: kriCount,
		highResidual: high,
		orphans: orphanCount,
		byLevel: levels,
		recentProcesses: scopedRecent,
		processTree: scopedTree,
		subprocesses: allowed ? subprocesses.filter((row) => allowed.has(row.parentId)) : subprocesses,
		openRisks: scopedOpen,
		audit: scopedAudit,
		empty: processCount === 0 && riskCount === 0,
		scopeLabel
	};
}
async function fetchCatalogs(fields?: string[]) {
	const sql = await sqlClient();
	const wanted = new Set(fields ?? ["dictionaries", "org", "processes", "subprocesses", "controls", "kris", "it", "os", "risks", "employees", "counterparties", "contracts", "aliases", "aliasUse"]);
	const [dictionaries, org, processes, subprocesses, controls, kris, it, os, risks, employees, counterparties, contracts, aliases, aliasUse] = await Promise.all([
		wanted.has("dictionaries") ? sql`select kind, value from dictionaries where ref_active order by kind, value` : Promise.resolve([]),
		wanted.has("org") ? sql`select employee, unit from org_links order by employee` : Promise.resolve([]),
		wanted.has("processes") ? sql`select id, name from processes where archived_at is null order by name` : Promise.resolve([]),
		wanted.has("subprocesses") ? sql`
      select id, parent_id as "parentId", parent_sub_id as "parentSubId", name, owner, coalesce(tech_process_code, '') as code from subprocesses where archived_at is null order by name
    ` : Promise.resolve([]),
		wanted.has("controls") ? sql`select id, name, description, control_type as "controlType", frequency, executor from controls where archived_at is null order by name` : Promise.resolve([]),
		wanted.has("kris") ? sql`select id, name, metric, kri_type as "kriType", frequency, owner, indicators from kris where archived_at is null order by name` : Promise.resolve([]),
		wanted.has("it") ? sql`select id, name, description, owner, is_pd as "isPd", is_tp as "isTp", comment from it_systems where archived_at is null order by name` : Promise.resolve([]),
		wanted.has("os") ? sql`select id, name, description, owner, is_pd as "isPd", is_tp as "isTp", comment from outsource where archived_at is null order by name` : Promise.resolve([]),
		wanted.has("risks") ? sql`select id, name, description, owner, risk_type as "riskType", treatment, level_before as "levelBefore", level_after as "levelAfter", status, causes, consequences, comment from risks where archived_at is null order by name` : Promise.resolve([]),
		wanted.has("employees") ? sql`select id, name, unit, active from employees order by active desc, name, unit` : Promise.resolve([]),
		wanted.has("counterparties") ? sql`select id, name, inn, active from counterparties order by active desc, name` : Promise.resolve([]),
		wanted.has("contracts") ? sql`select id, counterparty_id as "counterpartyId", number, kind, starts_on as "startsOn", ends_on as "endsOn" from contracts order by number` : Promise.resolve([]),
		wanted.has("aliases") ? sql`select kind, alias, canonical from dict_aliases order by kind, alias` : Promise.resolve([]),
		wanted.has("aliasUse") ? sql`
      select 'control' as entity, frequency as value, count(*)::int as n from controls
      where archived_at is null and frequency in (select alias from dict_aliases where kind = 'frequency') group by frequency
      union all
      select 'kri', frequency, count(*)::int from kris
      where archived_at is null and frequency in (select alias from dict_aliases where kind = 'frequency') group by frequency
    ` : Promise.resolve([])
	]);
	return {
		dictionaries,
		org,
		processes,
		subprocesses,
		controls,
		kris,
		it,
		os,
		risks,
		employees,
		counterparties,
		contracts,
		aliases,
		aliasUse
	};
}
async function fetchProcesses(userId, filter, page = undefined) {
	const sql = await sqlClient();
	const q = clip(filter.q, 120);
	const mine = filter.mine ? userId : "";
	return sql`
    select p.id, p.name, p.description, p.owner, p.direction, p.is_pd as "isPd", p.is_tp as "isTp",
           p.comment,
           coalesce((select string_agg(u.unit_name, ', ' order by u.unit_name) from process_units u where u.process_id = p.id), '') as units,
           (select count(*)::int from subprocesses s where s.parent_id = p.id) as "subCount",
           (select count(*)::int from risk_links l where l.process_id = p.id) as "riskCount",
           (select count(distinct cl.control_id)::int from risk_links rl join control_links cl on cl.risk_id = rl.risk_id where rl.process_id = p.id) as "controlCount",
           (select count(*)::int from it_links il where il.process_id = p.id) as "systemCount",
           p.assessed_on as "assessedOn", p.prev_assessed_on as "prevAssessedOn",
           p.author_label as "authorLabel", p.created_by as "createdBy", p.updated_at::text as "updatedAt",
           coalesce((
             select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name) order by s.name)
             from subprocesses s
             where s.parent_id = p.id and s.archived_at is null and ${q} <> ''
               and (s.name ilike ${like(q)} or s.id ilike ${like(q)})
           ), '[]'::jsonb) as "matchedSubs"
    from processes p
    where (${q} = '' or p.name ilike ${like(q)} or p.owner ilike ${like(q)} or p.id ilike ${like(q)} or p.author_label ilike ${like(q)}
      or exists (
        select 1 from subprocesses s
        where s.parent_id = p.id and s.archived_at is null and (s.name ilike ${like(q)} or s.id ilike ${like(q)})
      ))
      and (${filter.direction} = '' or p.direction = ${filter.direction})
      and (${filter.unit} = '' or exists (select 1 from process_units u where u.process_id = p.id and u.unit_name = ${filter.unit}))
      and (${mine} = '' or p.created_by = ${mine})
      and p.archived_at is null
    order by p.updated_at desc, p.name, p.id
    limit ${page ? page.size + 1 : null} offset ${page?.offset ?? 0}
  `;
}
async function fetchProcess(id, userId) {
	const sql = await sqlClient();
	const process = (await sql`
    select id, name, description, owner, owner_employee_id as "ownerEmployeeId", direction, is_pd as "isPd", is_tp as "isTp", comment,
           author_label as "authorLabel", created_by as "createdBy", updated_at::text as "updatedAt",
           assessed_on as "assessedOn", prev_assessed_on as "prevAssessedOn",
           primary_unit as "primaryUnit"
    from processes where id = ${id}
  `)[0];
	if (!process) return null;
	const access = await fetchEffectiveAccess(userId);
	const assetsVisible = access.isAdmin || access.allows["view.assets"];
	const risksVisible = access.isAdmin || access.allows["view.risks"];
	const [units, subprocesses, it, os, risks, ai] = await Promise.all([
		sql`select unit_name from process_units where process_id = ${id} order by unit_name`,
		sql`
      select id, parent_id as "parentId", parent_sub_id as "parentSubId", name, description, owner, owner_employee_id as "ownerEmployeeId", is_pd as "isPd", is_tp as "isTp",
             comment, author_label as "authorLabel", coalesce(tech_process_code, '') as code
      from subprocesses where parent_id = ${id} and archived_at is null order by name
    `,
		assetsVisible ? sql`
      select l.id as "linkId", i.id, i.name, i.description, i.owner, i.is_pd as "isPd", i.is_tp as "isTp",
             i.comment, l.subprocess_id as "subprocessId",
             coalesce(s.name, '') as "subprocessName", l.created_by as "createdBy"
      from it_links l
      join it_systems i on i.id = l.it_id
      left join subprocesses s on s.id = l.subprocess_id
      where l.process_id = ${id} and i.archived_at is null
      order by i.name
    ` : [],
		assetsVisible ? sql`
      select l.id as "linkId", o.id, o.name, o.description, o.owner, o.is_pd as "isPd", o.is_tp as "isTp",
             o.comment, l.subprocess_id as "subprocessId",
             coalesce(s.name, '') as "subprocessName", l.created_by as "createdBy"
      from os_links l
      join outsource o on o.id = l.os_id
      left join subprocesses s on s.id = l.subprocess_id
      where l.process_id = ${id} and o.archived_at is null
      order by o.name
    ` : [],
		risksVisible ? sql`
      select r.id, r.name, r.description, r.owner, r.risk_type as "riskType", r.treatment,
             r.level_before as "levelBefore", r.level_after as "levelAfter", r.status,
             l.id as "linkId", l.subprocess_id as "subprocessId", coalesce(s.name, '') as "subprocessName",
             l.created_by as "createdBy"
      from risk_links l
      join risks r on r.id = l.risk_id
      left join subprocesses s on s.id = l.subprocess_id
      where l.process_id = ${id} and r.archived_at is null
      order by r.name
    ` : [],
		assetsVisible ? sql`
      select id, name, goal from ai_uses where process_id = ${id} and archived_at is null order by name
    ` : []
	]);
	return {
		...process,
		units: units.map((u) => u.unit_name),
		subprocesses,
		it,
		os,
		risks,
		ai
	};
}
async function writeUnits(sql, processId, units) {
	await sql`delete from process_units where process_id = ${processId}`;
	const unique = [...new Set(units.map((u) => u.trim()).filter(Boolean))];
	for (const unit of unique) {
		await sql`insert into process_units (unit_name, process_id) values (${unit}, ${processId})`;
		await ensureDict(sql, "unit", unit);
	}
}
async function assignedEmployee(sql, rawId, rawName, previousId) {
	const id = clip(rawId ?? "", 40);
	const name = clip(rawName, 200);
	if (!id) return { id: null, name };
	const row = (await sql`select id, name, active from employees where id = ${id}`)[0];
	if (!row) throw new Error("Выберите сотрудника из справочника");
	if (!row.active && row.id !== previousId) throw new Error("Этот сотрудник больше не назначается");
	return { id: row.id, name: row.name };
}
async function saveEmployee(userId, input) {
	if (process.env.EMPLOYEE_SOURCE && process.env.EMPLOYEE_DIRECTORY_MODE === "centralized") throw new Error("В централизованном режиме сотрудников создаёт источник");
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const name = clip(input.name, 200);
	const unit = clip(input.unit, 200);
	if (!name) throw new Error("Укажите имя сотрудника");
	const existing = (await sql`select id from employees where lower(name) = lower(${name}) and lower(unit) = lower(${unit})`)[0];
	if (existing) throw new Error("Такой сотрудник уже есть. Выберите его в списке, а не создавайте повторно.");
	const id = await nextId(sql, "EMP");
	await sql`insert into employees (id, name, unit, active) values (${id}, ${name}, ${unit}, true)`;
	return { id, name, unit, active: true };
}
async function setEmployeeActive(userId, input) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const id = clip(input.id, 40);
	const active = input.active !== false;
	const row = (await sql`update employees set local_block = ${!active} where id = ${id} returning id`)[0];
	if (!row) throw new Error("Сотрудник не найден");
	return { id: row.id, active };
}
async function saveCounterparty(userId, input) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	if (!access.isAdmin && !access.allows["act.edit"] && !access.allows["act.accept"]) throw new Error("Для вашей роли это действие закрыто");
	const name = clip(input.name, 300);
	const inn = clip(input.inn, 40);
	if (!name) throw new Error("Укажите контрагента");
	const key = name.toLowerCase();
	const existing = (await sql`select id from counterparties where name_key = ${key} and inn = ${inn}`)[0];
	if (existing) throw new Error("Такой контрагент уже есть. Выберите его в списке, а не создавайте повторно.");
	const id = await nextId(sql, "CP");
	await sql`insert into counterparties (id, name, inn, name_key, active) values (${id}, ${name}, ${inn}, ${key}, true)`;
	return { id, name, inn, active: true };
}
async function saveContract(userId, input) {
	const sql = await sqlClient();
	await actorOf(sql, userId, "act.accept");
	const counterpartyId = clip(input.counterpartyId, 40);
	const number = clip(input.number, 200);
	const kind = clip(input.kind, 80);
	const startsOn = clip(input.startsOn, 40);
	const endsOn = clip(input.endsOn, 40);
	const terms = clip(input.terms, 4e3);
	if (!counterpartyId || !number) throw new Error("Укажите контрагента и номер договора");
	if (!(await sql`select id from counterparties where id = ${counterpartyId} and active`)[0]) throw new Error("Контрагент не найден");
	const key = number.toLowerCase();
	const existing = (await sql`select id, number from contracts where counterparty_id = ${counterpartyId} and number_key = ${key}`)[0];
	if (existing) throw new Error("Такой договор у этого контрагента уже есть. Выберите его в списке.");
	const id = await nextId(sql, "CTR");
	await sql`insert into contracts (id, counterparty_id, number, number_key, kind, starts_on, ends_on, terms) values (${id}, ${counterpartyId}, ${number}, ${key}, ${kind}, ${startsOn}, ${endsOn}, ${terms})`;
	return { id, counterpartyId, number, kind, startsOn, endsOn };
}
async function saveProcess(userId, input, bound = undefined) {
	const sql = bound ?? await sqlClient();
	const actor = await actorOf(sql, userId);
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите название процесса");
	const description = clip(input.description, 4e3);
	const ownerText = clip(input.owner, 200);
	const direction = clip(input.direction, 200);
	const isPd = clip(input.isPd, 40) || "Нет";
	const isTp = clip(input.isTp, 200) || "Не связан";
	const comment = clip(input.comment, 4e3);
	await ensureDict(sql, "direction", direction);
	await ensureDict(sql, "pd", isPd);
	await ensureDict(sql, "tp", isTp);
	let id = clip(input.id, 40);
	const prior = id
		? (await sql`select assessed_on as "assessedOn", prev_assessed_on as "prevAssessedOn", primary_unit as "primaryUnit", owner_employee_id as "ownerEmployeeId" from processes where id = ${id}`)[0]
		: null;
	let owner = ownerText;
	let ownerEmployeeId = prior?.ownerEmployeeId || null;
	if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
		const person = await assignedEmployee(sql, input.ownerEmployeeId, ownerText, prior?.ownerEmployeeId || "");
		owner = person.name;
		ownerEmployeeId = person.id;
	}
	await ensureDict(sql, "employee", owner);
	const markAssessed = input.markAssessed === true;
	const assessed = markAssessed
		? shiftAssessed(prior?.assessedOn || "", prior?.prevAssessedOn || "", new Date().toISOString().slice(0, 10))
		: { assessedOn: prior?.assessedOn || "", prevAssessedOn: prior?.prevAssessedOn || "" };
	const primaryUnit = Object.prototype.hasOwnProperty.call(input, "primaryUnit")
		? clip(input.primaryUnit ?? "", 200)
		: prior?.primaryUnit || "";
	const unitList = Array.isArray(input.units)
		? [...new Set(input.units.map((unit) => clip(unit, 200)).filter(Boolean))]
		: null;
	if (primaryUnit && unitList && !unitList.includes(primaryUnit)) {
		throw new Error("Основное ответственное подразделение выбирается среди участвующих");
	}
	if (!id) {
		id = await nextId(sql, "PR");
		await sql`
      insert into processes (id, name, description, owner, owner_employee_id, direction, is_pd, is_tp, comment, assessed_on, prev_assessed_on, primary_unit, author_label, created_by, updated_by)
      values (${id}, ${name}, ${description}, ${owner}, ${ownerEmployeeId}, ${direction}, ${isPd}, ${isTp}, ${comment}, ${assessed.assessedOn}, ${assessed.prevAssessedOn}, ${primaryUnit}, ${actor.label}, ${actor.id}, ${actor.id})
    `;
		await audit(sql, actor, "process", id, "create", `Создан процесс «${name}»`);
	} else if (!(await sql`
      update processes set name = ${name}, description = ${description}, owner = ${owner}, owner_employee_id = ${ownerEmployeeId}, direction = ${direction},
        is_pd = ${isPd}, is_tp = ${isTp}, comment = ${comment}, primary_unit = ${primaryUnit},
        assessed_on = ${assessed.assessedOn}, prev_assessed_on = ${assessed.prevAssessedOn},
        updated_by = ${actor.id}, updated_at = now()
      where id = ${id} returning id
    `)[0]) {
		await sql`
        insert into processes (id, name, description, owner, owner_employee_id, direction, is_pd, is_tp, comment, assessed_on, prev_assessed_on, primary_unit, author_label, created_by, updated_by)
        values (${id}, ${name}, ${description}, ${owner}, ${ownerEmployeeId}, ${direction}, ${isPd}, ${isTp}, ${comment}, ${assessed.assessedOn}, ${assessed.prevAssessedOn}, ${primaryUnit}, ${actor.label}, ${actor.id}, ${actor.id})
      `;
		await audit(sql, actor, "process", id, "create", `Создан процесс «${name}»`);
	} else await audit(sql, actor, "process", id, "update", `Обновлён процесс «${name}»`);
	if (Array.isArray(input.units)) await writeUnits(sql, id, input.units);
	await syncProcessUnitLinks(sql, id, actor.id);
	return { id };
}
async function saveProcessCard(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const saved = await saveProcess(userId, input?.process ?? {}, sql);
		const expertRequestIds = await applyProcessLinkDraft(sql, userId, saved.id, input?.links);
		if (input?.tech && (Object.prototype.hasOwnProperty.call(input.tech, "code") || Object.prototype.hasOwnProperty.call(input.tech, "incidentOwnerId"))) {
			const actor = await actorOf(sql, userId);
			const code = input.tech.code ? clip(String(input.tech.code), 48) : null;
			const owner = Object.prototype.hasOwnProperty.call(input.tech, "incidentOwnerId")
				? (input.tech.incidentOwnerId ? clip(String(input.tech.incidentOwnerId), 80) : null)
				: undefined;
			await setTechLink(sql, actor, { kind: "process", id: saved.id }, code, owner);
		}
		return { id: saved.id, expertRequestIds };
	});
}
async function applyProcessLinkDraft(sql, userId, processId, links) {
	const actor = await actorOf(sql, userId);
	const remove = Array.isArray(links?.remove) ? links.remove.slice(0, 80) : [];
	const add = Array.isArray(links?.add) ? links.add.slice(0, 80) : [];
	const create = Array.isArray(links?.create) ? links.create.slice(0, 40) : [];
	await requireLinkedCardViews(userId, [...remove, ...add, ...create].map(item => item?.kind));
	const expertRequestIds = [];
	for (const item of remove) {
		const linkId = Number(item?.linkId);
		if (!Number.isInteger(linkId) || linkId < 1) continue;
		if (item.kind === "risk") {
			const rows = await sql`delete from risk_links where id = ${linkId} and process_id = ${processId} returning risk_id`;
			if (rows[0]) await audit(sql, actor, "risk", rows[0].risk_id, "unlink", "Снята связь риска с процессом");
		} else if (item.kind === "it") {
			const rows = await sql`delete from it_links where id = ${linkId} and process_id = ${processId} returning id`;
			if (rows[0]) await audit(sql, actor, "process", processId, "unlink", "Снята связь ИТ-системы");
		} else if (item.kind === "os") {
			const rows = await sql`delete from os_links where id = ${linkId} and process_id = ${processId} returning id`;
			if (rows[0]) await audit(sql, actor, "process", processId, "unlink", "Снята связь аутсорса");
		}
	}
	async function bind(kind, id, subprocessId) {
		const sub = clip(subprocessId, 40);
		if (sub && !(await sql`select id from subprocesses where id = ${sub} and parent_id = ${processId} and archived_at is null`)[0]) {
			throw new Error("Подпроцесс не относится к выбранному процессу");
		}
		if (kind === "risk") {
			if (!(await sql`select id from risks where id = ${id} and archived_at is null`)[0]) throw new Error("Риск не найден");
			await sql`
        insert into risk_links (risk_id, process_id, subprocess_id, created_by)
        values (${id}, ${processId}, ${sub}, ${actor.id})
        on conflict (risk_id, process_id, subprocess_id) do nothing
      `;
			await audit(sql, actor, "risk", id, "link", "Риск связан с процессом");
			return;
		}
		if (kind === "it") {
			if (!(await sql`select id from it_systems where id = ${id} and archived_at is null`)[0]) throw new Error("ИТ-система не найдена");
			const already = (await sql`select id from it_links where it_id = ${id} and process_id = ${processId} and subprocess_id = ${sub}`)[0];
			await sql`
        insert into it_links (it_id, process_id, subprocess_id, created_by)
        values (${id}, ${processId}, ${sub}, ${actor.id})
        on conflict (it_id, process_id, subprocess_id) do nothing
      `;
			if (!already) {
				const requestId = await queueItLinkReview(sql, actor, processId, id);
				if (requestId) expertRequestIds.push(requestId);
			}
			await audit(sql, actor, "process", processId, "link", "К процессу привязан ресурс");
			return;
		}
		if (kind === "os") {
			if (!(await sql`select id from outsource where id = ${id} and archived_at is null`)[0]) throw new Error("Аутсорс не найден");
			await sql`
        insert into os_links (os_id, process_id, subprocess_id, created_by)
        values (${id}, ${processId}, ${sub}, ${actor.id})
        on conflict (os_id, process_id, subprocess_id) do nothing
      `;
			await audit(sql, actor, "process", processId, "link", "К процессу привязан ресурс");
		}
	}
	for (const item of add) {
		const id = clip(item?.id, 40);
		if (!id || !["risk", "it", "os"].includes(item?.kind)) continue;
		await bind(item.kind, id, item.subprocessId || "");
	}
	for (const item of create) {
		const name = clip(item?.name, 300);
		if (!name || !["risk", "it", "os"].includes(item?.kind)) continue;
		let id = "";
		if (item.kind === "risk") {
			const risk = item.risk && typeof item.risk === "object" ? item.risk : {};
			id = (await saveRisk(userId, {
				...risk,
				id: clip(risk.id, 40),
				name: clip(risk.name, 300) || name,
				status: risk.status || "Черновик",
				levelBefore: risk.levelBefore || "Не оценено",
				levelAfter: risk.levelAfter || "Не оценено",
			}, sql)).id;
			if (item.links) await applyRiskLinkDraft(sql, userId, id, item.links);
		} else if (item.asset && typeof item.asset === "object") {
			id = (await saveAsset(userId, { ...item.asset, id: clip(item.asset.id, 40), kind: item.kind, name: clip(item.asset.name, 300) || name }, sql)).id;
		} else {
			id = (await saveAsset(userId, {
				id: "",
				kind: item.kind,
				name,
				description: "",
				owner: "",
				isPd: "Нет",
				isTp: "Не связан",
				comment: "",
			}, sql)).id;
		}
		await bind(item.kind, id, item.subprocessId || "");
	}
	if (remove.length || add.length || create.length) {
		const riskRows = await sql`select risk_id as id from risk_links where process_id = ${processId}`;
		const stamp = `${remove.length}:${add.map((item) => item?.id || "").join(",")}:${create.map((item) => item?.name || "").join(",")}`;
		await queueAcceptanceSignal(sql, actor, {
			reason: "dependency",
			sourceKey: `links:${processId}:${stamp}`.slice(0, 200),
			riskIds: riskRows.map((row) => row.id),
		});
	}
	return expertRequestIds;
}
async function deleteProcess(userId, id) {
	await purgeEntity(userId, "process", id);
}
async function saveSubprocess(userId, input, bound = undefined) {
	const sql = bound ?? await sqlClient();
	const actor = await actorOf(sql, userId);
	const parentId = clip(input.parentId, 40);
	const name = clip(input.name, 300);
	if (!parentId || !name) throw new Error("Укажите процесс и название подпроцесса");
	const description = clip(input.description, 4e3);
	const ownerText = clip(input.owner, 200);
	const isPd = clip(input.isPd, 40) || "Нет";
	const isTp = clip(input.isTp, 200) || "Не связан";
	const comment = clip(input.comment, 4e3);
	await ensureDict(sql, "employee", ownerText);
	let id = clip(input.id, 40);
	let parentSubId = input.parentSubId === void 0 ? "" : clip(input.parentSubId, 40);
	if (input.parentSubId === void 0 && id) parentSubId = (await sql`select parent_sub_id as "parentSubId" from subprocesses where id = ${id}`)[0]?.parentSubId ?? "";
	if (parentSubId) {
		const seen = /* @__PURE__ */ new Set();
		let cursor = parentSubId;
		while (cursor) {
			if (cursor === id) throw new Error("Подпроцесс не может быть внутри себя");
			if (seen.has(cursor)) break;
			seen.add(cursor);
			const parent = await sql`
        select id, parent_id as "parentId", parent_sub_id as "parentSubId"
        from subprocesses where id = ${cursor} and archived_at is null
      `;
			if (!parent[0] || parent[0].parentId !== parentId) throw new Error("Верхний подпроцесс не относится к этому процессу");
			cursor = parent[0].parentSubId;
		}
	}
	let owner = ownerText;
	let ownerEmployeeId = null;
	if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
		const previous = id ? (await sql`select owner_employee_id as id from subprocesses where id = ${id}`)[0]?.id || "" : "";
		const person = await assignedEmployee(sql, input.ownerEmployeeId, ownerText, previous);
		owner = person.name;
		ownerEmployeeId = person.id;
	} else if (id) ownerEmployeeId = (await sql`select owner_employee_id as id from subprocesses where id = ${id}`)[0]?.id || null;
	if (!id) {
		id = await nextId(sql, "SPR");
		await sql`
      insert into subprocesses (id, parent_id, parent_sub_id, name, description, owner, owner_employee_id, is_pd, is_tp, comment, author_label, created_by, updated_by)
      values (${id}, ${parentId}, ${parentSubId}, ${name}, ${description}, ${owner}, ${ownerEmployeeId}, ${isPd}, ${isTp}, ${comment}, ${actor.label}, ${actor.id}, ${actor.id})
    `;
		await audit(sql, actor, "subprocess", id, "create", `Создан подпроцесс «${name}»`);
	} else if (!(await sql`
      update subprocesses set name = ${name}, description = ${description}, owner = ${owner}, owner_employee_id = ${ownerEmployeeId},
        is_pd = ${isPd}, is_tp = ${isTp}, comment = ${comment}, parent_sub_id = ${parentSubId},
        updated_by = ${actor.id}, updated_at = now()
      where id = ${id} and parent_id = ${parentId} returning id
    `)[0]) {
		if ((await sql`select id from subprocesses where id = ${id}`)[0]) throw new Error("Подпроцесс не найден");
		await sql`
        insert into subprocesses (id, parent_id, parent_sub_id, name, description, owner, owner_employee_id, is_pd, is_tp, comment, author_label, created_by, updated_by)
        values (${id}, ${parentId}, ${parentSubId}, ${name}, ${description}, ${owner}, ${ownerEmployeeId}, ${isPd}, ${isTp}, ${comment}, ${actor.label}, ${actor.id}, ${actor.id})
      `;
		await audit(sql, actor, "subprocess", id, "create", `Создан подпроцесс «${name}»`);
	} else await audit(sql, actor, "subprocess", id, "update", `Обновлён подпроцесс «${name}»`);
	return { id };
}
async function deleteSubprocess(userId, id) {
	await purgeEntity(userId, "subprocess", id);
}
async function fetchRisks(userId, filter, page = undefined) {
	const sql = await sqlClient();
	const q = clip(filter.q, 120);
	const mine = filter.mine ? userId : "";
	const level = clip(filter.levelAfter, 40);
	const riskType = clip(filter.riskType, 80);
	const status = clip(filter.status, 40);
	return sql`
    select r.id, r.name, r.description, r.owner, r.level_before as "levelBefore", r.level_after as "levelAfter",
           r.comment, r.risk_type as "riskType", r.status, r.treatment,
           coalesce((
             select string_agg(distinct coalesce(nullif(s.name, ''), p.name), ', ' order by coalesce(nullif(s.name, ''), p.name))
             from risk_links l
             join processes p on p.id = l.process_id
             left join subprocesses s on s.id = nullif(l.subprocess_id, '')
             where l.risk_id = r.id
           ), '') as processes,
           coalesce((
             select jsonb_agg(jsonb_build_object(
               'processId', l.process_id,
               'subprocessId', coalesce(l.subprocess_id, ''),
               'name', case when s.name is null or s.name = '' then p.name else p.name || ' › ' || s.name end
             ) order by p.name, s.name)
             from risk_links l
             join processes p on p.id = l.process_id
             left join subprocesses s on s.id = nullif(l.subprocess_id, '')
             where l.risk_id = r.id
           ), '[]'::jsonb) as "processLinks",
           (select count(*)::int from control_links c where c.risk_id = r.id) as "controlCount",
           (select count(*)::int from kri_links k where k.risk_id = r.id) as "kriCount",
           r.level_assessed_on as "levelAssessedOn", r.level_prev_assessed_on as "levelPrevAssessedOn",
           r.author_label as "authorLabel", r.created_by as "createdBy", r.updated_at::text as "updatedAt"
    from risks r
    where (${q} = '' or r.name ilike ${like(q)} or r.owner ilike ${like(q)} or r.id ilike ${like(q)} or r.risk_type ilike ${like(q)})
      and (${level} = '' or r.level_after = ${level})
      and (${riskType} = '' or r.risk_type = ${riskType} or strpos(r.risk_type, ${riskType}) > 0)
      and (${status} = '' or r.status = ${status})
      and (${mine} = '' or r.created_by = ${mine})
      and r.archived_at is null
    order by case r.level_after when 'Высокий' then 0 when 'Средний' then 1 else 2 end, r.updated_at desc, r.id
    limit ${page ? page.size + 1 : null} offset ${page?.offset ?? 0}
  `;
}
async function fetchRisk(id, userId = "") {
	const sql = await sqlClient();
	const risk = (await sql`
    select id, name, description, owner, owner_employee_id as "ownerEmployeeId", level_before as "levelBefore", level_after as "levelAfter",
           comment, risk_type as "riskType", status, unit, scope, causes,
           event_text as "eventText", consequences, source, basis, next_review as "nextReview",
           treatment, level_assessed_on as "levelAssessedOn", level_prev_assessed_on as "levelPrevAssessedOn",
           author_label as "authorLabel", created_by as "createdBy", updated_at::text as "updatedAt"
    from risks where id = ${id}
  `)[0];
	if (!risk) return null;
	const acceptance = userId ? await acceptanceScope(sql, userId) : null;
	const employeeIds = acceptance?.employeeIds ?? [];
	const access = acceptance?.access;
	const canSee = key => Boolean(access?.isAdmin || access?.allows[key]);
	const processesVisible = canSee("view.processes");
	const controlsVisible = canSee("view.controls");
	const indicatorsVisible = canSee("view.kri");
	const systemsVisible = controlsVisible && canSee("view.assets");
	const transfersVisible = canSee("view.transfers");
	const canReadAcceptance = Boolean(acceptance && acceptance.access.assigned && (
		acceptance.wide || risk.createdBy === userId || employeeIds.includes(risk.ownerEmployeeId)
	));
	const [processes, controls, kris, auditRows, transfers, acceptanceRows, acts, countsRow] = await Promise.all([
		processesVisible ? sql`
      select l.id as "linkId", l.process_id as "processId", l.subprocess_id as "subprocessId",
             case when s.name is null or s.name = '' then p.name else p.name || ' › ' || s.name end as label
      from risk_links l
      join processes p on p.id = l.process_id
      left join subprocesses s on s.id = l.subprocess_id
      where l.risk_id = ${id}
      order by label
    ` : [],
		controlsVisible ? sql`
      select l.id as "linkId", c.id, c.name, c.description, c.control_type as "controlType",
             c.frequency, c.executor, c.sur_result as "surResult", c.audit_result as "auditResult",
             c.sur_assessed_on as "surAssessedOn", c.sur_prev_assessed_on as "surPrevAssessedOn",
             c.audit_assessed_on as "auditAssessedOn", c.audit_prev_assessed_on as "auditPrevAssessedOn",
             coalesce((
               select string_agg(i.name, ', ' order by i.name)
               from control_it_links il join it_systems i on i.id = il.it_id
               where ${systemsVisible} and il.control_id = c.id
             ), '') as systems
      from control_links l
      join controls c on c.id = l.control_id
      where l.risk_id = ${id}
      order by c.name
    ` : [],
		indicatorsVisible ? sql`
      select l.id as "linkId", k.id, k.name, k.metric, k.kri_type as "kriType", k.frequency, k.owner
      from kri_links l
      join kris k on k.id = l.kri_id
      where l.risk_id = ${id}
      order by k.name
    ` : [],
		sql`
      select id, action, summary, actor_label as "actorLabel", created_at::text as "createdAt"
      from audit_events
      where entity = 'risk' and entity_id = ${id}
        and (${canReadAcceptance} or action not in ('accept', 'sign'))
        and (${transfersVisible} or action <> 'transfer')
        and (${canReadLinkHistory(access)} or action not in ('link', 'unlink'))
      order by id desc
      limit 12
    `,
		transfersVisible ? sql`
      select t.id, t.risk_id as "riskId", r.name as "riskName", t.kind, t.counterparty, t.counterparty_id as "counterpartyId", t.contract, t.contract_id as "contractId",
             t.description, t.author_label as "authorLabel", t.created_by as "createdBy", t.updated_at::text as "updatedAt"
      from transfers t join risks r on r.id = t.risk_id
      where t.risk_id = ${id}
      order by t.updated_at desc
    ` : [],
		canReadAcceptance ? sql`
      select id, risk_id as "riskId", compiled_on as "compiledOn", identified_on as "identifiedOn",
             initiator, owner, category, affected, source, existing_controls as "existingControls",
             probability, impact, justification, review_on as "reviewOn", rejected,
             author_label as "authorLabel", updated_at::text as "updatedAt"
      from acceptances where risk_id = ${id}
    ` : [],
		canReadAcceptance ? sql`
      select id, role, person, action, actor_label as "actorLabel", created_at::text as "createdAt"
      from acceptance_acts where risk_id = ${id} order by id desc
    ` : [],
		sql`
      select
        (select count(*)::int from risk_links where ${processesVisible} and risk_id = ${id}) as "processTotal",
        (select count(*)::int from risk_links where ${processesVisible} and risk_id = ${id} and created_by = ${userId}) as "processMine",
        (select count(*)::int from control_links where ${controlsVisible} and risk_id = ${id}) as "controlTotal",
        (select count(*)::int from control_links where ${controlsVisible} and risk_id = ${id} and created_by = ${userId}) as "controlMine",
        (select count(*)::int from kri_links where ${indicatorsVisible} and risk_id = ${id}) as "kriTotal",
        (select count(*)::int from kri_links where ${indicatorsVisible} and risk_id = ${id} and created_by = ${userId}) as "kriMine",
        (select count(*)::int from control_it_links il join control_links cl on cl.control_id = il.control_id where ${systemsVisible} and cl.risk_id = ${id}) as "systemTotal",
        (select count(*)::int from control_it_links il join control_links cl on cl.control_id = il.control_id where ${systemsVisible} and cl.risk_id = ${id} and il.created_by = ${userId}) as "systemMine",
        (select count(*)::int from transfers where ${transfersVisible} and risk_id = ${id}) as "transferTotal",
        (select count(*)::int from transfers where ${transfersVisible} and risk_id = ${id} and created_by = ${userId}) as "transferMine"
    `
	]);
	const acceptanceRow = acceptanceRows[0];
	let rejected = [];
	if (acceptanceRow) try {
		const parsed = JSON.parse(acceptanceRow.rejected);
		if (Array.isArray(parsed)) rejected = parsed.filter((item) => item && typeof item === "object").slice(0, 30).map((item) => ({
			option: typeof item.option === "string" ? item.option : "",
			reason: typeof item.reason === "string" ? item.reason : ""
		}));
	} catch {
		rejected = [];
	}
	const count = countsRow[0];
	const history = await sql`
      select id, assessed_on as "assessedOn", residual, justification, author_label as "authorLabel",
             created_at::text as "createdAt"
      from reassessments where risk_id = ${id} order by created_at desc limit 2
    `;
	const latest = history[0];
	const previous = history[1];
	const reviews = latest && controlsVisible ? await sql`
        select control_id as "controlId", result, comment from control_reviews where reassessment_id = ${latest.id}
      ` : [];
	const eventScope = incidentEventAccess(access);
	const incidentRows = canSee("view.incidents") ? await sql`
    select i.id, i.name, i.status, i.happened_on as "happenedOn"
    from incidents i where i.risk_id = ${id} and i.archived_at is null and (
      i.card_kind <> 'on_event' or ${eventScope.view} or (${eventScope.own} and exists
        (select 1 from incident_on_events e where e.incident_id = i.id and e.created_by = ${userId}))
    )
    order by updated_at desc
  ` : [];
	const documents = await sql`
    select d.id, d.number, d.title, d.origin, d.registration_status as status,
           d.decided_on as "decidedOn", d.registered_on as "registeredOn", d.review_on as "reviewOn",
           d.file_url as "fileUrl", d.version
    from acceptance_document_risks l
    join acceptance_documents d on d.id = l.document_id
    where l.risk_id = ${id}
      and ${Boolean(acceptance?.access.assigned)} and (
        ${canReadAcceptance} or d.created_by = ${userId}
        or d.owner_employee_id = any(${employeeIds}::text[])
        or d.reviewer_employee_id = any(${employeeIds}::text[])
      )
    order by d.updated_at desc
  `;
	return {
		risk,
		processes,
		controls,
		kris,
		audit: auditRows,
		transfers,
		canViewAcceptance: canReadAcceptance,
		acceptance: acceptanceRow ? {
			id: acceptanceRow.id,
			riskId: acceptanceRow.riskId,
			compiledOn: acceptanceRow.compiledOn,
			identifiedOn: acceptanceRow.identifiedOn,
			initiator: acceptanceRow.initiator,
			owner: acceptanceRow.owner,
			category: acceptanceRow.category,
			affected: acceptanceRow.affected,
			source: acceptanceRow.source,
			existingControls: acceptanceRow.existingControls,
			probability: Number(acceptanceRow.probability) || 0,
			impact: Number(acceptanceRow.impact) || 0,
			justification: acceptanceRow.justification,
			reviewOn: acceptanceRow.reviewOn,
			rejected,
			authorLabel: acceptanceRow.authorLabel,
			updatedAt: acceptanceRow.updatedAt
		} : null,
		acts,
		counts: {
			processes: {
				total: num(count?.processTotal),
				mine: num(count?.processMine)
			},
			controls: {
				total: num(count?.controlTotal),
				mine: num(count?.controlMine)
			},
			kris: {
				total: num(count?.kriTotal),
				mine: num(count?.kriMine)
			},
			systems: {
				total: num(count?.systemTotal),
				mine: num(count?.systemMine)
			},
			transfers: {
				total: num(count?.transferTotal),
				mine: num(count?.transferMine)
			}
		},
		reassessment: latest ? {
			...latest,
			reviews,
			previous: previous ? { assessedOn: previous.assessedOn, residual: previous.residual, authorLabel: previous.authorLabel } : null
		} : null,
		incidents: incidentRows,
		documents
	};
}
async function saveRisk(userId, input, bound = undefined) {
	const sql = bound ?? await sqlClient();
	const actor = await actorOf(sql, userId);
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите название риска");
	let id = clip(input.id, 40);
	const current = id ? (await sql`
          select description, owner, owner_employee_id as "ownerEmployeeId", created_by as "createdBy",
                 level_before as "levelBefore", level_after as "levelAfter",
                 comment, risk_type as "riskType", status, unit, scope, causes,
                 event_text as "eventText", consequences, source, basis, next_review as "nextReview",
                 treatment, level_assessed_on as "levelAssessedOn", level_prev_assessed_on as "levelPrevAssessedOn"
          from risks where id = ${id}
        `)[0] : void 0;
	const description = keep(input.description, current?.description ?? "", 4e3);
	const ownerText = keep(input.owner, current?.owner ?? "", 200);
	let owner = ownerText;
	let ownerEmployeeId = current?.ownerEmployeeId || null;
	if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
		const person = await assignedEmployee(sql, input.ownerEmployeeId, ownerText, current?.ownerEmployeeId || "");
		if (current && current.createdBy !== userId && person.id !== (current.ownerEmployeeId || null)) {
			if (!acceptanceWide(await fetchEffectiveAccess(userId))) {
				throw new Error("Для вашей роли смена владельца чужого риска недоступна");
			}
		}
		owner = person.name;
		ownerEmployeeId = person.id;
	}
	const unevaluated = (value) => {
		const text = String(value || "").trim().toLowerCase();
		return !text || text === "не оценено" || text === "не оценен" || text === "не оценён";
	};
	const levelBefore = keep(input.levelBefore, current?.levelBefore ?? "", 40) || "Не оценено";
	let levelAfter = keep(input.levelAfter, current?.levelAfter ?? "", 40) || "Не оценено";
	const comment = keep(input.comment, current?.comment ?? "", 4e3);
	const riskType = keep(input.riskType, current?.riskType ?? "", 500);
	const status = keep(input.status, current?.status ?? "", 40) || "Черновик";
	const unit = keep(input.unit, current?.unit ?? "", 200);
	const scope = keep(input.scope, current?.scope ?? "", 4e3);
	const causes = keep(input.causes, current?.causes ?? "", 4e3);
	const eventText = keep(input.eventText, current?.eventText ?? "", 4e3);
	const consequences = keep(input.consequences, current?.consequences ?? "", 4e3);
	const source = keep(input.source, current?.source ?? "", 500);
	const basis = keep(input.basis, current?.basis ?? "", 500);
	const nextReview = keep(input.nextReview, current?.nextReview ?? "", 40);
	const treatment = typeof input.treatment === "string" ? (input.treatment.trim() ? parseTreatments(input.treatment).join(",") || (current?.treatment ?? "") : "") : current?.treatment ?? "";
	if (id && !unevaluated(levelBefore)) {
		const marks = await sql`
      select coalesce(nullif(c.audit_result, ''), c.sur_result) as mark
      from control_links l
      join controls c on c.id = l.control_id
      where l.risk_id = ${id} and c.archived_at is null
    `;
		levelAfter = effectiveAfter(levelBefore, unevaluated(levelAfter) ? levelBefore : levelAfter, marks.map((row) => row.mark || "")).level;
	}
	if (unevaluated(levelBefore) && unevaluated(levelAfter)) levelAfter = "Не оценено";
	const levelsChanged = !unevaluated(levelBefore) && (!current || (current.levelBefore || "") !== levelBefore || (current.levelAfter || "") !== levelAfter);
	const levelDates = levelsChanged
		? shiftAssessed(current?.levelAssessedOn || "", current?.levelPrevAssessedOn || "", new Date().toISOString().slice(0, 10))
		: { assessedOn: current?.levelAssessedOn || "", prevAssessedOn: current?.levelPrevAssessedOn || "" };
	await ensureDict(sql, "employee", owner);
	if (!unevaluated(levelBefore)) await ensureDict(sql, "level", levelBefore);
	if (!unevaluated(levelAfter)) await ensureDict(sql, "level", levelAfter);
	await ensureRiskTypes(sql, riskType);
	await ensureDict(sql, "status", status);
	await ensureDict(sql, "unit", unit);
	const becomingAccepted = status.trim().toLowerCase() === "принят" && String(current?.status || "").trim().toLowerCase() !== "принят";
	if (becomingAccepted) await assertAcceptedRisk(sql, id);
	if (!current) {
		if (!id) id = await nextId(sql, "RS");
		await sql`
      insert into risks (
        id, name, description, owner, owner_employee_id, level_before, level_after, comment, risk_type, status,
        unit, scope, causes, event_text, consequences, source, basis, next_review, treatment,
        level_assessed_on, level_prev_assessed_on,
        author_label, created_by, updated_by
      )
      values (
        ${id}, ${name}, ${description}, ${owner}, ${ownerEmployeeId}, ${levelBefore}, ${levelAfter}, ${comment}, ${riskType}, ${status},
        ${unit}, ${scope}, ${causes}, ${eventText}, ${consequences}, ${source}, ${basis}, ${nextReview}, ${treatment},
        ${levelDates.assessedOn}, ${levelDates.prevAssessedOn},
        ${actor.label}, ${actor.id}, ${actor.id}
      )
    `;
		await audit(sql, actor, "risk", id, "create", `Создан риск «${name}»`);
	} else {
		if (!(await sql`
      update risks set name = ${name}, description = ${description}, owner = ${owner}, owner_employee_id = ${ownerEmployeeId}, level_before = ${levelBefore},
        level_after = ${levelAfter}, comment = ${comment}, risk_type = ${riskType}, status = ${status},
        unit = ${unit}, scope = ${scope}, causes = ${causes}, event_text = ${eventText}, consequences = ${consequences},
        source = ${source}, basis = ${basis}, next_review = ${nextReview}, treatment = ${treatment},
        level_assessed_on = ${levelDates.assessedOn}, level_prev_assessed_on = ${levelDates.prevAssessedOn},
        updated_by = ${actor.id}, updated_at = now()
      where id = ${id} returning id
    `)[0]) throw new Error("Риск не найден");
		await audit(sql, actor, "risk", id, "update", `Обновлена карточка «${name}»`);
	}
	if (levelsChanged) {
		await queueAcceptanceSignal(sql, actor, { reason: "level", sourceKey: `level:${id}:${levelBefore}:${levelAfter}`, riskIds: [id] });
	}
	return { id, levelAfter };
}
async function saveRiskCard(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const risk = input?.risk ?? {};
		const id = clip(risk.id, 40);
		if (id) {
			const row = (await sql`select updated_at::text as "updatedAt" from risks where id = ${id} for update`)[0];
			if (!row) throw new Error("Риск не найден");
			const expected = typeof input.expectedUpdatedAt === "string" ? input.expectedUpdatedAt : "";
			if (expected && row.updatedAt !== expected) {
				throw new Error("Карточку уже изменили. Обновите её и перенесите правки: чужая запись не затёрта.");
			}
		}
		const saved = await saveRisk(userId, risk, sql);
		await applyRiskLinkDraft(sql, userId, saved.id, input?.links);
		return saved;
	});
}
function anchorKey(value) {
	return typeof value === "string" && /^[A-Za-z0-9_-]{8,80}$/.test(value) ? value : "";
}
async function rememberAnchor(sql, actor, entity, entityId, requestKey) {
	if (!requestKey) return;
	const exists = (await sql`
    select id from decision_log
    where actor_id = ${actor.id} and kind = 'anchor' and summary = ${requestKey}
    limit 1
  `)[0];
	if (!exists) {
		await sql`
      insert into decision_log (entity, entity_id, kind, summary, actor_id, actor_label)
      values (${entity}, ${entityId}, 'anchor', ${requestKey}, ${actor.id}, ${actor.label})
    `;
	}
}
async function anchoredId(sql, actor, entity, requestKey) {
	if (!requestKey) return "";
	return (await sql`
    select entity_id as id from decision_log
    where actor_id = ${actor.id} and kind = 'anchor' and entity = ${entity} and summary = ${requestKey}
    order by id desc limit 1
  `)[0]?.id || "";
}
async function assertStamp(sql, table, id, expected) {
	if (!id) return;
	const row = (await sql.query(`select updated_at::text as "updatedAt" from ${table} where id = $1 for update`, [id]))[0];
	if (!row) throw new Error("Запись не найдена");
	if (typeof expected === "string" && expected && row.updatedAt !== expected) {
		throw new Error("Карточку уже изменили. Обновите её и перенесите правки: чужая запись не затёрта.");
	}
}
async function bindAnchor(sql, actor, entity, entityId, anchor) {
	const kind = anchor?.kind;
	if (entity === "risk" && kind === "process") {
		const processId = clip(anchor.processId, 40);
		const subprocessId = clip(anchor.subprocessId, 40);
		if (!processId || !(await sql`select id from processes where id = ${processId} and archived_at is null`)[0]) throw new Error("Процесс не найден");
		if (subprocessId && !(await sql`select id from subprocesses where id = ${subprocessId} and parent_id = ${processId} and archived_at is null`)[0]) {
			throw new Error("Подпроцесс не относится к выбранному процессу");
		}
		await sql`
      insert into risk_links (risk_id, process_id, subprocess_id, created_by)
      values (${entityId}, ${processId}, ${subprocessId}, ${actor.id})
      on conflict (risk_id, process_id, subprocess_id) do nothing
    `;
		await audit(sql, actor, "risk", entityId, "link", "Риск связан с процессом");
		return;
	}
	if (entity === "risk" && kind === "control") {
		const controlId = clip(anchor.controlId, 40);
		if (!controlId || !(await sql`select id from controls where id = ${controlId} and archived_at is null`)[0]) throw new Error("Контроль не найден");
		await sql`
      insert into control_links (control_id, risk_id, created_by) values (${controlId}, ${entityId}, ${actor.id})
      on conflict (control_id, risk_id) do nothing
    `;
		await audit(sql, actor, "risk", entityId, "link", "Риск связан с контролем");
		return;
	}
	if (entity === "risk" && kind === "kri") {
		const kriId = clip(anchor.kriId, 40);
		if (!kriId || !(await sql`select id from kris where id = ${kriId} and archived_at is null`)[0]) throw new Error("Индикатор не найден");
		await sql`
      insert into kri_links (kri_id, risk_id, created_by) values (${kriId}, ${entityId}, ${actor.id})
      on conflict (kri_id, risk_id) do nothing
    `;
		await audit(sql, actor, "risk", entityId, "link", "Риск связан с индикатором");
		return;
	}
	if (entity === "control" && kind === "risk") {
		const riskId = clip(anchor.riskId, 40);
		if (!riskId || !(await sql`select id from risks where id = ${riskId} and archived_at is null`)[0]) throw new Error("Риск не найден");
		await sql`
      insert into control_links (control_id, risk_id, created_by) values (${entityId}, ${riskId}, ${actor.id})
      on conflict (control_id, risk_id) do nothing
    `;
		await audit(sql, actor, "control", entityId, "link", "Контроль связан с риском");
		return;
	}
	if (entity === "control" && kind === "it") {
		const itId = clip(anchor.itId, 40);
		if (!itId || !(await sql`select id from it_systems where id = ${itId} and archived_at is null`)[0]) throw new Error("ИТ-система не найдена");
		await sql`
      insert into control_it_links (control_id, it_id, created_by) values (${entityId}, ${itId}, ${actor.id})
      on conflict (control_id, it_id) do nothing
    `;
		await audit(sql, actor, "control", entityId, "link", "Контроль связан с ИТ-системой");
		return;
	}
	if (entity === "process" && kind === "risk") {
		const riskId = clip(anchor.riskId, 40);
		const subprocessId = clip(anchor.subprocessId, 40);
		if (!riskId || !(await sql`select id from risks where id = ${riskId} and archived_at is null`)[0]) throw new Error("Риск не найден");
		if (subprocessId && !(await sql`select id from subprocesses where id = ${subprocessId} and parent_id = ${entityId} and archived_at is null`)[0]) {
			throw new Error("Подпроцесс не относится к выбранному процессу");
		}
		await sql`
      insert into risk_links (risk_id, process_id, subprocess_id, created_by)
      values (${riskId}, ${entityId}, ${subprocessId}, ${actor.id})
      on conflict (risk_id, process_id, subprocess_id) do nothing
    `;
		await audit(sql, actor, "process", entityId, "link", "Процесс связан с риском");
		return;
	}
	if (entity === "process" && (kind === "it" || kind === "os")) {
		const assetId = clip(anchor.assetId, 40);
		if (!assetId) throw new Error("Ресурс не найден");
		const table = kind === "it" ? "it_systems" : "outsource";
		if (!(await sql.query(`select id from ${table} where id = $1 and archived_at is null`, [assetId]))[0]) throw new Error("Ресурс не найден");
		const linkTable = kind === "it" ? "it_links" : "os_links";
		const column = kind === "it" ? "it_id" : "os_id";
		await sql.query(
			`insert into ${linkTable} (${column}, process_id, subprocess_id, created_by) values ($1,$2,'',$3) on conflict (${column}, process_id, subprocess_id) do nothing`,
			[assetId, entityId, actor.id],
		);
		if (kind === "it") await queueItLinkReview(sql, actor, entityId, assetId);
		await audit(sql, actor, "process", entityId, "link", "Процесс связан с ресурсом");
		return;
	}
	if ((entity === "it" || entity === "os") && kind === "process") {
		const processId = clip(anchor.processId, 40);
		if (!processId || !(await sql`select id from processes where id = ${processId} and archived_at is null`)[0]) throw new Error("Процесс не найден");
		const linkTable = entity === "it" ? "it_links" : "os_links";
		const column = entity === "it" ? "it_id" : "os_id";
		await sql.query(
			`insert into ${linkTable} (${column}, process_id, subprocess_id, created_by) values ($1,$2,'',$3) on conflict (${column}, process_id, subprocess_id) do nothing`,
			[entityId, processId, actor.id],
		);
		if (entity === "it") await queueItLinkReview(sql, actor, processId, entityId);
		await audit(sql, actor, "process", processId, "link", "К процессу привязан ресурс");
		return;
	}
	if (entity === "it" && kind === "control") {
		const controlId = clip(anchor.controlId, 40);
		if (!controlId || !(await sql`select id from controls where id = ${controlId} and archived_at is null`)[0]) throw new Error("Контроль не найден");
		await sql`
      insert into control_it_links (control_id, it_id, created_by) values (${controlId}, ${entityId}, ${actor.id})
      on conflict (control_id, it_id) do nothing
    `;
		await audit(sql, actor, "control", controlId, "link", "ИТ-система связана с контролем");
		return;
	}
	if (entity === "kri" && kind === "risk") {
		const riskId = clip(anchor.riskId, 40);
		if (!riskId || !(await sql`select id from risks where id = ${riskId} and archived_at is null`)[0]) throw new Error("Риск не найден");
		await sql`
      insert into kri_links (kri_id, risk_id, created_by) values (${entityId}, ${riskId}, ${actor.id})
      on conflict (kri_id, risk_id) do nothing
    `;
		await audit(sql, actor, "kri", entityId, "link", "Индикатор связан с риском");
		return;
	}
	throw new Error("Связь не указана");
}
async function saveAnchoredCard(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const actor = await actorOf(sql, userId, "act.edit");
		const kind = input?.kind;
		const requestKey = anchorKey(input?.requestKey);
		const anchor = input?.anchor ?? {};
		await requireLinkedCardViews(userId, [kind, anchor.kind]);
		let entity = kind;
		let savedId = "";
		let name = "";
		if (kind === "risk") {
			const risk = { ...(input.risk ?? {}) };
			if (!clip(risk.id, 40)) risk.id = await anchoredId(sql, actor, "risk", requestKey);
			await assertStamp(sql, "risks", clip(risk.id, 40), input?.expectedUpdatedAt);
			const hadId = Boolean(clip(input?.risk?.id, 40));
			const saved = await saveRisk(userId, risk, sql);
			savedId = saved.id;
			name = clip(risk.name, 300);
			if (!hadId) await rememberAnchor(sql, actor, "risk", savedId, requestKey);
			await bindAnchor(sql, actor, "risk", savedId, anchor);
			if (input?.links) await applyRiskLinkDraft(sql, userId, savedId, input.links);
		} else if (kind === "control") {
			const control = { ...(input.control ?? {}) };
			if (!clip(control.id, 40)) control.id = await anchoredId(sql, actor, "control", requestKey);
			await assertStamp(sql, "controls", clip(control.id, 40), input?.expectedUpdatedAt);
			const hadId = Boolean(clip(input?.control?.id, 40));
			const saved = await saveControl(userId, control, sql);
			savedId = saved.id;
			name = clip(control.name, 300);
			if (!hadId) await rememberAnchor(sql, actor, "control", savedId, requestKey);
			await bindAnchor(sql, actor, "control", savedId, anchor);
			if (input?.links) await applyControlLinkDraft(sql, userId, savedId, input.links);
		} else if (kind === "process") {
			const process = { ...(input.process ?? {}), units: Array.isArray(input?.process?.units) ? input.process.units : [] };
			if (!clip(process.id, 40)) process.id = await anchoredId(sql, actor, "process", requestKey);
			await assertStamp(sql, "processes", clip(process.id, 40), input?.expectedUpdatedAt);
			const hadId = Boolean(clip(input?.process?.id, 40));
			const saved = await saveProcess(userId, process, sql);
			savedId = saved.id;
			name = clip(process.name, 300);
			if (!hadId) await rememberAnchor(sql, actor, "process", savedId, requestKey);
			await bindAnchor(sql, actor, "process", savedId, anchor);
			if (input?.links) await applyProcessLinkDraft(sql, userId, savedId, input.links);
		} else if (kind === "kri") {
			const kri = { ...(input.kri ?? {}) };
			if (!clip(kri.id, 40)) kri.id = await anchoredId(sql, actor, "kri", requestKey);
			await assertStamp(sql, "kris", clip(kri.id, 40), input?.expectedUpdatedAt);
			const hadId = Boolean(clip(input?.kri?.id, 40));
			const saved = await saveKri(userId, kri, sql);
			savedId = saved.id;
			name = clip(kri.name, 300);
			if (!hadId) await rememberAnchor(sql, actor, "kri", savedId, requestKey);
			await bindAnchor(sql, actor, "kri", savedId, anchor);
		} else if (kind === "it" || kind === "os") {
			entity = kind;
			const asset = { ...(input.asset ?? {}), kind };
			if (!clip(asset.id, 40)) asset.id = await anchoredId(sql, actor, kind, requestKey);
			const table = kind === "it" ? "it_systems" : "outsource";
			await assertStamp(sql, table, clip(asset.id, 40), input?.expectedUpdatedAt);
			const hadId = Boolean(clip(input?.asset?.id, 40));
			const saved = await saveAsset(userId, asset, sql);
			savedId = saved.id;
			name = clip(asset.name, 300);
			if (!hadId) await rememberAnchor(sql, actor, kind, savedId, requestKey);
			await bindAnchor(sql, actor, kind, savedId, anchor);
		} else throw new Error("Неизвестный вид связанной карточки");
		const table = { risk: "risks", control: "controls", process: "processes", kri: "kris", it: "it_systems", os: "outsource" }[entity];
		const fresh = table ? (await sql.query(`select name, updated_at::text as "updatedAt" from ${table} where id = $1`, [savedId]))[0] : null;
		return { id: savedId, name: fresh?.name || name, updatedAt: fresh?.updatedAt || "" };
	});
}
async function applyControlLinkDraft(sql, userId, controlId, links) {
	const actor = await actorOf(sql, userId);
	const removeRisks = Array.isArray(links?.removeRisks) ? links.removeRisks : [];
	const addRisks = Array.isArray(links?.addRisks) ? links.addRisks : [];
	const removeSystems = Array.isArray(links?.removeSystems) ? links.removeSystems : [];
	const addSystems = Array.isArray(links?.addSystems) ? links.addSystems : [];
	const createRisks = Array.isArray(links?.createRisks) ? links.createRisks : [];
	const createSystems = Array.isArray(links?.createSystems) ? links.createSystems : [];
	const linkedKinds = [];
	if (removeRisks.length || addRisks.length || createRisks.length) linkedKinds.push("risk");
	if (removeSystems.length || addSystems.length || createSystems.length) linkedKinds.push("it");
	await requireLinkedCardViews(userId, linkedKinds);
	for (const item of removeRisks) {
		const linkId = Number(item?.linkId);
		if (!Number.isInteger(linkId) || linkId < 1) continue;
		await sql`delete from control_links where id = ${linkId} and control_id = ${controlId}`;
	}
	for (const item of removeSystems) {
		const itId = clip(item?.id, 40);
		if (itId) await sql`delete from control_it_links where control_id = ${controlId} and it_id = ${itId}`;
	}
	for (const item of addRisks) {
		const riskId = clip(item?.id, 40);
		if (!riskId || !(await sql`select id from risks where id = ${riskId} and archived_at is null`)[0]) throw new Error("Риск не найден");
		await sql`
      insert into control_links (control_id, risk_id, created_by) values (${controlId}, ${riskId}, ${actor.id})
      on conflict (control_id, risk_id) do nothing
    `;
	}
	for (const item of addSystems) {
		const itId = clip(item?.id, 40);
		if (!itId || !(await sql`select id from it_systems where id = ${itId} and archived_at is null`)[0]) throw new Error("ИТ-система не найдена");
		await sql`
      insert into control_it_links (control_id, it_id, created_by) values (${controlId}, ${itId}, ${actor.id})
      on conflict (control_id, it_id) do nothing
    `;
	}
	for (const item of createRisks) {
		const risk = item?.risk && typeof item.risk === "object" ? item.risk : {};
		const name = clip(risk.name || item?.name, 300);
		if (!name) throw new Error("Укажите название риска");
		const saved = await saveRisk(userId, { ...risk, id: "", name }, sql);
		await sql`
      insert into control_links (control_id, risk_id, created_by) values (${controlId}, ${saved.id}, ${actor.id})
      on conflict (control_id, risk_id) do nothing
    `;
	}
	for (const item of createSystems) {
		const asset = item?.asset && typeof item.asset === "object" ? item.asset : {};
		const name = clip(asset.name || item?.name, 300);
		if (!name) throw new Error("Укажите название системы");
		const saved = await saveAsset(userId, { ...asset, id: "", kind: "it", name }, sql);
		await sql`
      insert into control_it_links (control_id, it_id, created_by) values (${controlId}, ${saved.id}, ${actor.id})
      on conflict (control_id, it_id) do nothing
    `;
	}
}
async function saveControlCard(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const control = input?.control ?? input ?? {};
		const id = clip(control.id, 40);
		await assertStamp(sql, "controls", id, input?.expectedUpdatedAt);
		const saved = await saveControl(userId, control, sql);
		if (input?.links) await applyControlLinkDraft(sql, userId, saved.id, input.links);
		const fresh = (await sql`select name, updated_at::text as "updatedAt" from controls where id = ${saved.id}`)[0];
		return { id: saved.id, name: fresh?.name || clip(control.name, 300), updatedAt: fresh?.updatedAt || "" };
	});
}
async function saveKriCard(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const addRisks = Array.isArray(input?.addRisks) ? input.addRisks : [];
		const createRisks = Array.isArray(input?.createRisks) ? input.createRisks : [];
		if (addRisks.length || createRisks.length) await requireLinkedCardViews(userId, ["risk"]);
		const kri = input?.kri ?? {};
		await assertStamp(sql, "kris", clip(kri.id, 40), input?.expectedUpdatedAt);
		const saved = await saveKri(userId, kri, sql);
		const actor = await actorOf(sql, userId);
		for (const riskId of addRisks) {
			const id = clip(riskId, 40);
			if (!id || !(await sql`select id from risks where id = ${id} and archived_at is null`)[0]) throw new Error("Риск не найден");
			await sql`
        insert into kri_links (kri_id, risk_id, created_by) values (${saved.id}, ${id}, ${actor.id})
        on conflict (kri_id, risk_id) do nothing
      `;
		}
		for (const item of createRisks) {
			const risk = item?.risk && typeof item.risk === "object" ? item.risk : {};
			const name = clip(risk.name || item?.name, 300);
			if (!name) throw new Error("Укажите название риска");
			const row = await saveRisk(userId, { ...risk, id: "", name }, sql);
			await sql`
        insert into kri_links (kri_id, risk_id, created_by) values (${saved.id}, ${row.id}, ${actor.id})
        on conflict (kri_id, risk_id) do nothing
      `;
		}
		const fresh = (await sql`select name, updated_at::text as "updatedAt" from kris where id = ${saved.id}`)[0];
		return { id: saved.id, name: fresh?.name || clip(kri.name, 300), updatedAt: fresh?.updatedAt || "" };
	});
}
async function saveAssetCard(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const asset = { ...(input?.asset ?? {}) };
		const kind = asset.kind === "os" ? "os" : "it";
		const table = kind === "it" ? "it_systems" : "outsource";
		const creates = Array.isArray(input?.creates) ? input.creates : [];
		await requireLinkedCardViews(userId, creates.map(item => item?.kind)
			.filter(entity => entity === "process" || (entity === "control" && kind === "it")));
		await assertStamp(sql, table, clip(asset.id, 40), input?.expectedUpdatedAt);
		const saved = await saveAsset(userId, { ...asset, kind }, sql);
		const actor = await actorOf(sql, userId);
		for (const item of creates) {
			if (item?.kind === "process") {
				const process = item.process && typeof item.process === "object" ? item.process : {};
				const name = clip(process.name || item.name, 300);
				if (!name) throw new Error("Укажите название процесса");
				const row = await saveProcess(userId, {
					...process,
					id: "",
					name,
					units: Array.isArray(process.units) ? process.units : [],
				}, sql);
				const linkTable = kind === "it" ? "it_links" : "os_links";
				const column = kind === "it" ? "it_id" : "os_id";
				await sql.query(
					`insert into ${linkTable} (${column}, process_id, subprocess_id, created_by) values ($1,$2,'',$3) on conflict (${column}, process_id, subprocess_id) do nothing`,
					[saved.id, row.id, actor.id],
				);
				if (kind === "it") await queueItLinkReview(sql, actor, row.id, saved.id);
			} else if (item?.kind === "control" && kind === "it") {
				const control = item.control && typeof item.control === "object" ? item.control : {};
				const name = clip(control.name || item.name, 300);
				if (!name) throw new Error("Укажите название контроля");
				const row = await saveControl(userId, { ...control, id: "", name }, sql);
				await sql`
          insert into control_it_links (control_id, it_id, created_by) values (${row.id}, ${saved.id}, ${actor.id})
          on conflict (control_id, it_id) do nothing
        `;
			}
		}
		const fresh = (await sql.query(`select name, updated_at::text as "updatedAt" from ${table} where id = $1`, [saved.id]))[0];
		return { id: saved.id, name: fresh?.name || clip(asset.name, 300), updatedAt: fresh?.updatedAt || "" };
	});
}
async function applyRiskLinkDraft(sql, userId, riskId, links) {
	const actor = await actorOf(sql, userId);
	const remove = Array.isArray(links?.remove) ? links.remove.slice(0, 40) : [];
	const add = Array.isArray(links?.add) ? links.add.slice(0, 40) : [];
	const create = Array.isArray(links?.create) ? links.create.slice(0, 20) : [];
	await requireLinkedCardViews(userId, [...remove, ...add, ...create].map(item => item?.kind));
	for (const item of remove) {
		const linkId = Number(item?.linkId);
		if (!Number.isInteger(linkId) || linkId < 1) continue;
		if (item.kind === "process") {
			const rows = await sql`delete from risk_links where id = ${linkId} and risk_id = ${riskId} returning id`;
			if (rows[0]) await audit(sql, actor, "risk", riskId, "unlink", "Снята связь риска с процессом");
		} else if (item.kind === "control") {
			const rows = await sql`delete from control_links where id = ${linkId} and risk_id = ${riskId} returning id`;
			if (rows[0]) await audit(sql, actor, "risk", riskId, "unlink", "Снята связь с контролем");
		} else if (item.kind === "kri") {
			const rows = await sql`delete from kri_links where id = ${linkId} and risk_id = ${riskId} returning id`;
			if (rows[0]) await audit(sql, actor, "risk", riskId, "unlink", "Снята связь с индикатором");
		}
	}
	for (const item of add) {
		if (item?.kind === "process") {
			const processId = clip(item.processId, 40);
			const subprocessId = clip(item.subprocessId, 40);
			if (!processId) throw new Error("Выберите процесс");
			if (!(await sql`select id from processes where id = ${processId} and archived_at is null`)[0]) throw new Error("Процесс не найден");
			if (subprocessId && !(await sql`select id from subprocesses where id = ${subprocessId} and parent_id = ${processId} and archived_at is null`)[0]) {
				throw new Error("Подпроцесс не относится к выбранному процессу");
			}
			await sql`
        insert into risk_links (risk_id, process_id, subprocess_id, created_by)
        values (${riskId}, ${processId}, ${subprocessId}, ${actor.id})
        on conflict (risk_id, process_id, subprocess_id) do nothing
      `;
			await audit(sql, actor, "risk", riskId, "link", "Риск связан с процессом");
		} else if (item?.kind === "control") {
			const controlId = clip(item.controlId, 40);
			if (!controlId || !(await sql`select id from controls where id = ${controlId} and archived_at is null`)[0]) throw new Error("Контроль не найден");
			await sql`
        insert into control_links (control_id, risk_id, created_by) values (${controlId}, ${riskId}, ${actor.id})
        on conflict (control_id, risk_id) do nothing
      `;
			await audit(sql, actor, "risk", riskId, "link", "К риску привязан контроль");
		} else if (item?.kind === "kri") {
			const kriId = clip(item.kriId, 40);
			if (!kriId || !(await sql`select id from kris where id = ${kriId} and archived_at is null`)[0]) throw new Error("Индикатор не найден");
			await sql`
        insert into kri_links (kri_id, risk_id, created_by) values (${kriId}, ${riskId}, ${actor.id})
        on conflict (kri_id, risk_id) do nothing
      `;
			await audit(sql, actor, "risk", riskId, "link", "К риску привязан индикатор");
		}
	}
	const order = { process: 0, subprocess: 1, control: 2, kri: 3 };
	const creating = [...create].sort((a, b) => (order[a?.kind] ?? 9) - (order[b?.kind] ?? 9));
	for (const item of creating) {
		const name = clip(item?.name, 300);
		if (!name) throw new Error("Укажите название связанного объекта");
		if (item.kind === "process") {
			const full = item.process && typeof item.process === "object" ? item.process : null;
			const saved = await saveProcess(userId, full ? {
				...full,
				id: clip(full.id, 40),
				name,
				units: Array.isArray(full.units) ? full.units : [],
			} : { id: "", name, description: "", owner: "", direction: "", isPd: "Нет", isTp: "Не связан", comment: "", units: [] }, sql);
			await sql`
        insert into risk_links (risk_id, process_id, subprocess_id, created_by)
        values (${riskId}, ${saved.id}, '', ${actor.id})
        on conflict (risk_id, process_id, subprocess_id) do nothing
      `;
			await audit(sql, actor, "risk", riskId, "link", `Создан и связан процесс «${name}»`);
		} else if (item.kind === "subprocess") {
			const parentId = clip(item.parentId, 40);
			if (!parentId || !(await sql`select id from processes where id = ${parentId} and archived_at is null`)[0]) {
				throw new Error("Сначала свяжите процесс, внутри него создастся подпроцесс");
			}
			const saved = await saveSubprocess(userId, { id: "", parentId, name, description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "" }, sql);
			await sql`
        insert into risk_links (risk_id, process_id, subprocess_id, created_by)
        values (${riskId}, ${parentId}, ${saved.id}, ${actor.id})
        on conflict (risk_id, process_id, subprocess_id) do nothing
      `;
			await audit(sql, actor, "risk", riskId, "link", `Создан и связан подпроцесс «${name}»`);
		} else if (item.kind === "control") {
			const full = item.control && typeof item.control === "object" ? item.control : null;
			let controlId = clip(full?.id, 40);
			if (!controlId && !full) {
				controlId = (await sql`select id from controls where archived_at is null and lower(name) = lower(${name}) limit 1`)[0]?.id || "";
			}
			if (!controlId) {
				const saved = await saveControl(userId, {
					...(full ?? {}),
					id: "",
					name,
					description: clip(full?.description ?? item.description, 4e3),
					frequency: clip(full?.frequency ?? item.frequency, 80),
					executor: clip(full?.executor ?? item.executor, 200),
					source: clip(full?.source, 300),
					comment: clip(full?.comment, 4e3),
				}, sql);
				controlId = saved.id;
			} else if (full) {
				await saveControl(userId, { ...full, id: controlId, name }, sql);
			}
			await sql`
        insert into control_links (control_id, risk_id, created_by) values (${controlId}, ${riskId}, ${actor.id})
        on conflict (control_id, risk_id) do nothing
      `;
			if (item.links) await applyControlLinkDraft(sql, userId, controlId, item.links);
			await audit(sql, actor, "risk", riskId, "link", "К риску привязан контроль");
		} else if (item.kind === "kri") {
			const full = item.kri && typeof item.kri === "object" ? item.kri : null;
			let kriId = clip(full?.id, 40);
			if (!kriId && !full) {
				kriId = (await sql`select id from kris where archived_at is null and lower(name) = lower(${name}) limit 1`)[0]?.id || "";
			}
			if (!kriId) {
				const saved = await saveKri(userId, {
					...(full ?? {}),
					id: "",
					name,
					metric: clip(full?.metric, 200),
					frequency: clip(full?.frequency, 80),
					owner: clip(full?.owner, 200),
					source: clip(full?.source, 300),
					indicators: clip(full?.indicators, 500),
					comment: clip(full?.comment, 4e3),
					kriType: clip(full?.kriType, 80),
				}, sql);
				kriId = saved.id;
			}
			await sql`
        insert into kri_links (kri_id, risk_id, created_by) values (${kriId}, ${riskId}, ${actor.id})
        on conflict (kri_id, risk_id) do nothing
      `;
			await audit(sql, actor, "risk", riskId, "link", "К риску привязан индикатор");
		}
	}
}
async function assertAcceptedRisk(sql, id) {
	if (!id) throw new Error("Статус «Принят» доступен после сохранения карточки и формы принятия риска с обоснованием.");
	const row = (await sql`select justification from acceptances where risk_id = ${id}`)[0];
	if (!row || !String(row.justification || "").trim()) {
		throw new Error("Статус «Принят» ставится только после формы принятия риска с обоснованием. Откройте карточку риска.");
	}
}
async function setRiskStatus(userId, id, status) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const next = clip(status, 40);
	if (!next) throw new Error("Укажите статус");
	if (next.trim().toLowerCase() === "принят") await assertAcceptedRisk(sql, id);
	await ensureDict(sql, "status", next);
	const rows = await sql`
    update risks set status = ${next}, updated_by = ${actor.id}, updated_at = now()
    where id = ${id} returning name
  `;
	if (!rows[0]) throw new Error("Риск не найден");
	await audit(sql, actor, "risk", id, "status", `Статус «${rows[0].name}»: ${next}`);
}
async function deleteRisk(userId, id) {
	await purgeEntity(userId, "risk", id);
}
async function linkRiskProcess(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const riskId = clip(input.riskId, 40);
	const processId = clip(input.processId, 40);
	const subprocessId = clip(input.subprocessId, 40);
	if (!riskId || !processId) throw new Error("Выберите риск и процесс");
	if (subprocessId) {
		if (!(await sql`
      select id from subprocesses where id = ${subprocessId} and parent_id = ${processId}
    `)[0]) throw new Error("Подпроцесс не относится к выбранному процессу");
	}
	await sql`
    insert into risk_links (risk_id, process_id, subprocess_id, created_by)
    values (${riskId}, ${processId}, ${subprocessId}, ${actor.id})
    on conflict (risk_id, process_id, subprocess_id) do nothing
  `;
	await audit(sql, actor, "risk", riskId, "link", "Риск связан с процессом");
}
async function unlinkRiskProcess(userId, linkId) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const rows = await sql`delete from risk_links where id = ${linkId} returning risk_id`;
	if (rows[0]) await audit(sql, actor, "risk", rows[0].risk_id, "unlink", "Снята связь риска с процессом");
}
async function linkControlProcess(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const controlId = clip(input.controlId, 40);
	const processId = clip(input.processId, 40);
	const subprocessId = clip(input.subprocessId, 40);
	if (!controlId || !processId) throw new Error("Выберите контроль и процесс");
	if (!(await sql`select id from controls where id = ${controlId} and archived_at is null`)[0]) throw new Error("Контроль не найден");
	if (!(await sql`select id from processes where id = ${processId} and archived_at is null`)[0]) throw new Error("Процесс не найден");
	if (subprocessId && !(await sql`
      select id from subprocesses where id = ${subprocessId} and parent_id = ${processId} and archived_at is null
    `)[0]) throw new Error("Подпроцесс не относится к выбранному процессу");
	await sql`
    insert into control_process_links (control_id, process_id, subprocess_id, created_by)
    values (${controlId}, ${processId}, ${subprocessId}, ${actor.id})
    on conflict (control_id, process_id, subprocess_id) do nothing
  `;
	await audit(sql, actor, "control", controlId, "link", "Контроль связан с процессом");
}
async function unlinkControlProcess(userId, linkId) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const rows = await sql`delete from control_process_links where id = ${linkId} returning control_id`;
	if (rows[0]) await audit(sql, actor, "control", rows[0].control_id, "unlink", "Снята прямая связь контроля с процессом");
}
async function ensureControl(sql, actor, input) {
	const existing = clip(input.id, 40);
	if (existing) return existing;
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите контроль");
	const found = await sql`select id from controls where lower(name) = lower(${name}) limit 1`;
	if (found[0]) return found[0].id;
	const id = await nextId(sql, "CTRL");
	const description = clip(input.description, 4e3);
	const controlType = clip(input.controlType, 80);
	await sql`
    insert into controls (id, name, description, frequency, executor, source, comment, control_type, author_label, created_by, updated_by)
    values (${id}, ${name}, ${description}, ${clip(input.frequency, 80)}, ${clip(input.executor, 200)}, ${clip(input.source, 300)}, ${clip(input.comment, 4e3)}, ${controlType}, ${actor.label}, ${actor.id}, ${actor.id})
  `;
	if (controlType) await ensureDict(sql, "control_type", controlType);
	return id;
}
async function linkControlToRisk(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const riskId = clip(input.riskId, 40);
	if (!riskId) throw new Error("Риск не указан");
	await sql`
    insert into control_links (control_id, risk_id, created_by) values (${await ensureControl(sql, actor, {
		...input,
		id: input.controlId
	})}, ${riskId}, ${actor.id})
    on conflict (control_id, risk_id) do nothing
  `;
	await audit(sql, actor, "risk", riskId, "link", "К риску привязан контроль");
}
async function unlinkControl(userId, linkId) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const rows = await sql`delete from control_links where id = ${linkId} returning risk_id`;
	if (rows[0]) await audit(sql, actor, "risk", rows[0].risk_id, "unlink", "Снята связь с контролем");
}
async function linkControlSystem(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const controlId = clip(input.controlId, 40);
	if (!controlId) throw new Error("Сначала сохраните контроль");
	let itId = clip(input.itId, 40);
	const itName = clip(input.itName, 200);
	if (!itId && itName) {
		itId = (await sql`select id from it_systems where lower(name) = lower(${itName}) limit 1`)[0]?.id ?? "";
		if (!itId) {
			itId = await nextId(sql, "IT");
			await sql`
        insert into it_systems (id, name, description, owner, is_pd, is_tp, comment, author_label, created_by, updated_by)
        values (${itId}, ${itName}, '', '', 'Нет', 'Не связан', '', ${actor.label}, ${actor.id}, ${actor.id})
      `;
		}
	}
	if (!itId) throw new Error("Выберите ИТ-систему");
	await sql`
    insert into control_it_links (control_id, it_id, created_by) values (${controlId}, ${itId}, ${actor.id})
    on conflict (control_id, it_id) do nothing
  `;
	await audit(sql, actor, "control", controlId, "link", "Контроль связан с ИТ-системой");
}
async function unlinkControlSystem(userId, controlId, itId) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	await sql`delete from control_it_links where control_id = ${clip(controlId, 40)} and it_id = ${clip(itId, 40)}`;
	await audit(sql, actor, "control", controlId, "unlink", "Снята связь контроля с ИТ-системой");
}
async function ensureKri(sql, actor, input) {
	const existing = clip(input.id, 40);
	if (existing) return existing;
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите индикатор");
	const found = await sql`select id from kris where lower(name) = lower(${name}) limit 1`;
	if (found[0]) return found[0].id;
	const id = await nextId(sql, "KRI");
	await sql`
    insert into kris (id, name, metric, frequency, owner, source, indicators, comment, kri_type, author_label, created_by, updated_by)
    values (${id}, ${name}, ${clip(input.metric, 200)}, ${clip(input.frequency, 80)}, ${clip(input.owner, 200)}, ${clip(input.source, 300)}, ${clip(input.indicators, 500)}, ${clip(input.comment, 4e3)}, ${clip(input.kriType, 80)}, ${actor.label}, ${actor.id}, ${actor.id})
  `;
	return id;
}
async function linkKriToRisk(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const riskId = clip(input.riskId, 40);
	if (!riskId) throw new Error("Риск не указан");
	const canEditThresholds = appetiteAccess(await fetchEffectiveAccess(userId)).edit;
	await sql`
    insert into kri_links (kri_id, risk_id, created_by) values (${await ensureKri(sql, actor, {
		...input,
    indicators: canEditThresholds ? input.indicators : "",
		id: input.kriId
	})}, ${riskId}, ${actor.id})
    on conflict (kri_id, risk_id) do nothing
  `;
	await audit(sql, actor, "risk", riskId, "link", "К риску привязан индикатор");
}
async function unlinkKri(userId, linkId) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const rows = await sql`delete from kri_links where id = ${linkId} returning risk_id`;
	if (rows[0]) await audit(sql, actor, "risk", rows[0].risk_id, "unlink", "Снята связь с индикатором");
}
function parseRejected(value) {
	if (!Array.isArray(value)) return [];
	return value.slice(0, 30).map((item) => {
		const row = item;
		return {
			option: clip(row?.option, 500),
			reason: clip(row?.reason, 500)
		};
	}).filter((item) => item.option || item.reason);
}
async function listTransfers() {
	return (await sqlClient())`
    select t.id, t.risk_id as "riskId", r.name as "riskName", t.kind, t.counterparty, t.counterparty_id as "counterpartyId", t.contract, t.contract_id as "contractId",
           t.description, t.due_on as "dueOn", t.pyrus_task_id as "pyrusTaskId",
           t.author_label as "authorLabel", t.created_by as "createdBy", t.updated_at::text as "updatedAt"
    from transfers t join risks r on r.id = t.risk_id
    where t.archived_at is null
    order by t.updated_at desc
  `;
}
async function saveTransfer(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.accept");
	const riskId = clip(input.riskId, 40);
	const description = clip(input.description, 4e3);
	const kind = clip(input.kind, 40) || "Страхование";
	if (!riskId) throw new Error("Сначала сохраните риск");
	if (!(await sql`select id from risks where id = ${riskId}`)[0]) throw new Error("Риск не найден");
	let id = clip(input.id, 40);
	const current = id ? (await sql`select counterparty_id as "counterpartyId", contract_id as "contractId", counterparty, contract from transfers where id = ${id}`)[0] : null;
	let counterpartyId = current?.counterpartyId || null;
	let counterparty = clip(input.counterparty, 300) || current?.counterparty || "";
	if (Object.prototype.hasOwnProperty.call(input, "counterpartyId")) {
		const raw = clip(input.counterpartyId, 40);
		if (!raw) counterpartyId = null;
		else {
			const row = (await sql`select id, name, active from counterparties where id = ${raw}`)[0];
			if (!row) throw new Error("Выберите контрагента из справочника");
			if (!row.active && row.id !== (current?.counterpartyId || "")) throw new Error("Этот контрагент больше не используется");
			counterpartyId = row.id;
			counterparty = row.name;
		}
	}
	let contractId = current?.contractId || null;
	let contract = clip(input.contract, 300) || current?.contract || "";
	if (Object.prototype.hasOwnProperty.call(input, "contractId")) {
		const raw = clip(input.contractId, 40);
		if (!raw) contractId = null;
		else {
			const row = (await sql`select id, number, counterparty_id as "counterpartyId" from contracts where id = ${raw}`)[0];
			if (!row) throw new Error("Выберите договор из справочника");
			if (counterpartyId && row.counterpartyId !== counterpartyId) throw new Error("Договор относится к другому контрагенту");
			contractId = row.id;
			contract = row.number;
			if (!counterpartyId) counterpartyId = row.counterpartyId;
		}
	}
	if (!counterparty || !contract || !description) throw new Error("Для передачи риска нужны контрагент, договор и описание");
	const dueOn = input.dueOn === undefined ? null : clip(input.dueOn, 40);
	const pyrusTaskId = input.pyrusTaskId === undefined ? null : clip(input.pyrusTaskId, 200);
	if (!id) id = await nextId(sql, "TR");
	await sql`
    insert into transfers (id, risk_id, kind, counterparty, counterparty_id, contract, contract_id, description, due_on, pyrus_task_id, author_label, created_by, updated_by)
    values (${id}, ${riskId}, ${kind}, ${counterparty}, ${counterpartyId}, ${contract}, ${contractId}, ${description}, ${dueOn ?? ""}, ${pyrusTaskId ?? ""}, ${actor.label}, ${actor.id}, ${actor.id})
    on conflict (id) do update set kind = ${kind}, counterparty = ${counterparty}, counterparty_id = ${counterpartyId}, contract = ${contract}, contract_id = ${contractId},
      description = ${description}, updated_by = ${actor.id}, updated_at = now(),
      due_on = case when ${dueOn === null} then transfers.due_on else ${dueOn ?? ""} end,
      pyrus_task_id = case when ${pyrusTaskId === null} then transfers.pyrus_task_id else ${pyrusTaskId ?? ""} end
  `;
	await audit(sql, actor, "risk", riskId, "transfer", `Передача риска: ${counterparty}, ${contract}`);
	await decide(sql, actor, "risk", riskId, "transfer", `Передача риска: ${counterparty}, договор ${contract}`);
	return { id };
}
async function deleteTransfer(userId, id) {
	await archiveEntity(userId, "transfer", id);
}
function acceptanceWide(access) {
	return access.isAdmin || ["sur", "sur_head", "auditor", "eio"].includes(access.role);
}

export async function acceptanceScope(sql: Sql, userId: string) {
	const access = await fetchEffectiveAccess(userId);
	const employees = await sql<{ id: string }>`
    select e.id from employees e
    join "user" u on lower(e.email) = lower(u.email)
    where u.id = ${userId} and u."emailVerified" and e.active and e.email <> ''
    order by e.id limit 2
  `;
	return { access, wide: acceptanceWide(access), employeeIds: employees.length === 1 ? [employees[0].id] : [] };
}

export async function requireAcceptanceRisks(sql: Sql, userId: string, scope: Awaited<ReturnType<typeof acceptanceScope>>, ids: string[]) {
	if (!ids.length) return;
	const rows = await sql`
    select id from risks
    where id = any(${ids}::text[]) and archived_at is null
      and (${scope.wide} or created_by = ${userId} or owner_employee_id = any(${scope.employeeIds}::text[]))
    order by id
    for no key update
  `;
	if (rows.length !== ids.length) throw new Error("Риск не найден или недоступен");
}

export async function requireAcceptanceDocument(sql: Sql, userId: string, scope: Awaited<ReturnType<typeof acceptanceScope>>, id: string, reviewerMayAct = false) {
	const [document] = await sql<{ id: string; reviewOn: string; reviewerId: string }>`
    select id, review_on as "reviewOn", coalesce(reviewer_employee_id, '') as "reviewerId"
    from acceptance_documents
    where id = ${id}
      and (
        ${scope.wide} or created_by = ${userId} or owner_employee_id = any(${scope.employeeIds}::text[])
        or (${reviewerMayAct} and reviewer_employee_id = any(${scope.employeeIds}::text[]))
      )
    for update
  `;
	if (!document) throw new Error("Документ не найден или недоступен");
	return document;
}

async function listAcceptanceDocuments(userId) {
	const sql = await sqlClient();
	const { access, wide, employeeIds } = await acceptanceScope(sql, userId);
	if (!wide && !access.allows["view.risks"] && !access.allows["act.accept"]) throw new Error("Реестр принятия рисков для вашей роли недоступен");
	return sql`
    select a.id, a.risk_id as "riskId", r.name as "riskName", a.compiled_on as "compiledOn",
           a.review_on as "reviewOn", a.owner, a.initiator, a.justification, a.author_label as "authorLabel"
    from acceptances a
    join risks r on r.id = a.risk_id
    where r.archived_at is null and (
      ${wide}
      or r.created_by = ${userId}
      or r.owner_employee_id = any(${employeeIds}::text[])
    )
    order by a.review_on, r.name
  `;
}
function acceptanceFileUrl(raw) {
	return classifyFileLink(raw).value;
}
async function listAcceptanceRegistry(userId) {
	const forms = await listAcceptanceDocuments(userId);
	const sql = await sqlClient();
	const { wide, employeeIds } = await acceptanceScope(sql, userId);
	const [templates, documents] = await Promise.all([
		sql`
      select id, title, version, purpose, introduced_on as "introducedOn", status, owner_label as "ownerLabel"
      from acceptance_templates order by version, title
    `,
		sql`
      select d.id, d.number, d.version, d.title, d.origin, d.template_id as "templateId",
             coalesce(t.title, '') as "templateTitle",
             case when d.template_version_frozen > 0 then d.template_version_frozen else coalesce(t.version, 0) end as "templateVersion",
             d.file_url as "fileUrl", d.link_kind as "linkKind", d.link_check as "linkCheck", d.link_check_note as "linkCheckNote",
             d.decided_on as "decidedOn", d.registered_on as "registeredOn",
             d.valid_from as "validFrom", d.valid_to as "validTo", d.indefinite,
             d.review_on as "reviewOn", d.reviewer, d.conditions, d.justification,
             d.registration_status as "registrationStatus", d.external_state as "externalState",
             d.owner_employee_id as "ownerEmployeeId", d.reviewer_employee_id as "reviewerEmployeeId",
             d.source_form_id as "sourceFormId", coalesce(d.supersedes_id, '') as "supersedesId",
             d.author_label as "authorLabel",
             coalesce((select array_agg(l.risk_id order by l.risk_id) from acceptance_document_risks l where l.document_id = d.id), array[]::text[]) as "riskIds",
             coalesce((
               select string_agg(r.id || ' · ' || r.name, '; ' order by r.name)
               from acceptance_document_risks l join risks r on r.id = l.risk_id
               where l.document_id = d.id
             ), '') as risks
      from acceptance_documents d
      left join acceptance_templates t on t.id = d.template_id
      where ${wide} or d.created_by = ${userId}
        or d.owner_employee_id = any(${employeeIds}::text[])
        or d.reviewer_employee_id = any(${employeeIds}::text[])
        or exists (
        select 1 from acceptance_document_risks l
        join risks r on r.id = l.risk_id
        where l.document_id = d.id and r.archived_at is null and (
          r.created_by = ${userId}
          or r.owner_employee_id = any(${employeeIds}::text[])
        )
      )
      order by d.updated_at desc
    `,
	]);
	const ids = documents.map((row) => row.id);
	const reviews = ids.length ? await sql`
    select id, document_id as "documentId", due_on as "dueOn", status, result, decision_ref as "decisionRef",
           assignee_employee_id as "assigneeEmployeeId", reason, source_key as "sourceKey"
    from acceptance_review_tasks where document_id = any(${ids}::text[]) order by created_at desc
  ` : [];
	const [direct, signers, terms, derived] = ids.length ? await Promise.all([
		sql`select document_id as "documentId", kind, target_id as "targetId" from acceptance_document_links where document_id = any(${ids}::text[])`,
		sql`select id, document_id as "documentId", name, authority, employee_id as "employeeId" from acceptance_signers where document_id = any(${ids}::text[]) order by name`,
		sql`select document_id as "documentId", risk_id as "riskId", conditions, accepted_level as "level" from acceptance_document_risks where document_id = any(${ids}::text[])`,
		sql`
      select l.document_id as "documentId", rl.process_id as "targetId", p.name
      from acceptance_document_risks l
      join risk_links rl on rl.risk_id = l.risk_id
      join processes p on p.id = rl.process_id and p.archived_at is null
      where l.document_id = any(${ids}::text[])
    `,
	]) : [[], [], [], []];
	const enriched = documents.map((row) => {
		const own = direct.filter((item) => item.documentId === row.id);
		const via = derived.filter((item) => item.documentId === row.id && !own.some((link) => link.kind === "process" && link.targetId === item.targetId));
		const seen = new Set();
		const derivedLinks = via.filter((item) => {
			if (seen.has(item.targetId)) return false;
			seen.add(item.targetId);
			return true;
		}).map((item) => ({ kind: "process", targetId: item.targetId, label: item.name }));
		return {
			...row,
			directLinks: own.map((item) => ({ kind: item.kind, targetId: item.targetId, label: item.targetId })),
			derivedLinks,
			signers: signers.filter((item) => item.documentId === row.id),
			riskTerms: terms.filter((item) => item.documentId === row.id),
			gaps: acceptanceGaps({ ...row, terms: terms.filter((item) => item.documentId === row.id) }),
		};
	});
	return { forms, templates, documents: enriched, reviews };
}
async function saveAcceptanceDocument(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const actor = await actorOf(sql, userId, "act.accept");
		const scope = await acceptanceScope(sql, userId);
		const title = clip(input.title, 300);
		if (!title) throw new Error("Укажите название документа");
		const origin = input.origin === "system" ? "system" : "external";
		const number = clip(input.number, 80);
		const file = classifyFileLink(input.fileUrl);
		const decidedOn = clip(input.decidedOn, 40);
		const reviewOn = clip(input.reviewOn, 40);
		const reviewerText = clip(input.reviewer, 200);
		const conditions = clip(input.conditions, 4000);
		const justification = clip(input.justification, 4000);
		const validFrom = clip(input.validFrom, 40);
		const validTo = clip(input.validTo, 40);
		const indefinite = input.indefinite === true;
		const version = Math.min(99, Math.max(1, Math.round(Number(input.version) || 1)));
		const register = input.register === true;
		const riskIds = [...new Set((Array.isArray(input.riskIds) ? input.riskIds : []).map((id) => clip(id, 40)).filter(Boolean))].slice(0, 30);
		let id = clip(input.id, 40);
		if (id) await requireAcceptanceDocument(sql, userId, scope, id);
		const prior = id ? (await sql`
    select file_url as "fileUrl", link_check as "linkCheck", registered_on as "registeredOn",
           registration_status as "registrationStatus", title, number, conditions, decided_on as "decidedOn",
           valid_from as "validFrom", valid_to as "validTo", indefinite, template_id as "templateId",
           template_version_frozen as "templateVersionFrozen", origin, version, reviewer_employee_id as "reviewerEmployeeId",
           owner_employee_id as "ownerEmployeeId", external_state as "externalState"
    from acceptance_documents where id = ${id}
  `)[0] : null;
		if (id && !prior) throw new Error("Документ не найден");
		if (prior?.externalState === "superseded") throw new Error("Используйте действующую версию документа");
		let reviewer = reviewerText;
		let reviewerEmployeeId = prior?.reviewerEmployeeId || null;
		if (Object.prototype.hasOwnProperty.call(input, "reviewerEmployeeId")) {
			const person = await assignedEmployee(sql, input.reviewerEmployeeId, reviewerText, prior?.reviewerEmployeeId || "");
			reviewer = person.name || reviewerText;
			reviewerEmployeeId = person.id;
		}
		let ownerEmployeeId = prior?.ownerEmployeeId || null;
		if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
			const person = await assignedEmployee(sql, input.ownerEmployeeId, "", prior?.ownerEmployeeId || "");
			ownerEmployeeId = person.id;
		}
		const nextMaterial = { title, number, conditions, decidedOn, validFrom, validTo, indefinite: indefinite ? "true" : "false" };
		const prevMaterial = prior ? {
			title: prior.title, number: prior.number, conditions: prior.conditions, decidedOn: prior.decidedOn,
			validFrom: prior.validFrom, validTo: prior.validTo, indefinite: prior.indefinite ? "true" : "false",
		} : null;
		const changedMatter = prevMaterial ? materialAcceptanceChange(prevMaterial, nextMaterial) : [];
		const supersede = input.newVersion === true && prior?.registrationStatus === "registered";
		const externalState = ["", "active", "expired", "cancelled"].includes(input.externalState)
			? input.externalState
			: supersede ? "" : prior?.externalState ?? "";
		const requestedTerms = Array.isArray(input.riskTerms) ? input.riskTerms : null;
		const previousTerms = id ? await sql`select risk_id as "riskId", conditions, accepted_level as level from acceptance_document_risks where document_id = ${id}` : [];
		const previousByRisk = new Map(previousTerms.map((term) => [term.riskId, term]));
		const terms = riskIds.map((riskId) => {
			const term = requestedTerms?.find((item) => clip(item?.riskId, 40) === riskId);
			const kept = previousByRisk.get(riskId);
			return {
				riskId,
				conditions: term ? clip(term.conditions, 4000) : requestedTerms ? "" : kept?.conditions ?? conditions,
				level: term ? clip(term.level, 40) : kept?.level ?? "",
			};
		});
		if (prior?.registrationStatus === "registered" && !supersede) {
			if (origin !== prior.origin) changedMatter.push("источник");
			if (terms.length !== previousTerms.length || terms.some(({ riskId }) => !previousByRisk.has(riskId))) {
				changedMatter.push("состав рисков");
			} else if (terms.some((term) => {
				const previous = previousByRisk.get(term.riskId);
				return term.conditions !== previous.conditions || term.level !== previous.level;
			})) {
				changedMatter.push("условия и уровни по рискам");
			}
		}
		if (prior?.registrationStatus === "registered" && changedMatter.length && !supersede) {
			throw new Error(`Уже зарегистрированный документ не правится в части: ${changedMatter.join(", ")}. Создайте новую версию.`);
		}
		await requireAcceptanceRisks(sql, userId, scope, riskIds);
		const registerNow = register || (prior?.registrationStatus === "registered" && !supersede);
		const gaps = acceptanceGaps({
			title, number, decidedOn, origin, fileUrl: file.value, riskIds, reviewerEmployeeId: reviewerEmployeeId || "",
			reviewOn, conditions, indefinite, validTo, terms,
		});
		if (registerNow && gaps.length) throw new Error(`Для регистрации не хватает: ${gaps.join(", ")}`);
		if (registerNow && riskIds.length) {
			const clash = await sql`
      select d.id, d.number from acceptance_documents d
      join acceptance_document_risks l on l.document_id = d.id
      where l.risk_id = any(${riskIds}::text[]) and d.id <> ${id}
        and d.registration_status = 'registered'
        and coalesce(d.external_state, '') not in ('cancelled', 'superseded')
      limit 1
    `;
			if (clash[0]) throw new Error("По этому риску уже есть другое действующее принятие. Новая версия того документа, а не второе решение.");
		}
		const today = new Date().toISOString().slice(0, 10);
		const status = registerNow ? "registered" : "draft";
		const registeredOn = !registerNow ? "" : supersede ? today : (prior?.registeredOn || today);
		const template = prior && !supersede ? null : (await sql`select id, version from acceptance_templates where status = 'active' order by version desc limit 1`)[0];
		const templateId = prior && !supersede ? prior.templateId : (template?.id || "TPL-ACCEPT-1");
		const frozen = prior && !supersede ? prior.templateVersionFrozen : (template?.version || 1);
		const linkCheck = prior && !supersede && prior.fileUrl === file.value ? prior.linkCheck : "not_checked";
		const nextVersion = supersede ? prior.version + 1 : prior?.registrationStatus === "registered" ? prior.version : version;
		const supersedesId = supersede ? clip(input.id, 40) : null;
		const fileChanged = prior && !supersede && prior.fileUrl !== file.value;
		const eventAction = supersede ? "version" : prior?.registrationStatus === "registered" && !register ? "edit" : registerNow ? "register" : "draft";
		const eventDetail = supersede
			? "Новая версия решения. Прежние внешние подписи не перенесены как акцепт."
			: fileChanged
				? "Ссылка на файл заменена. Доступ снова не проверен, подпись не подтверждалась."
				: "Запись документа. Это не акцепт подписантов.";
		if (supersede) {
			await sql`update acceptance_documents set external_state = 'superseded', updated_by = ${actor.id}, updated_at = now() where id = ${id}`;
			await markRouteMaterial(sql, actor, "acceptance", id, "Новая версия решения. Прежние согласования требуют повторного рассмотрения.");
			id = await nextId(sql, "AD");
		} else if (!prior) id = await nextId(sql, "AD");
		await sql`
    insert into acceptance_documents (
      id, number, version, title, origin, template_id, template_version_frozen, file_url, link_kind, link_check,
      decided_on, registered_on, valid_from, valid_to, indefinite, review_on, reviewer, reviewer_employee_id,
      owner_employee_id, conditions, justification, registration_status, external_state, supersedes_id,
      author_label, created_by, updated_by
    ) values (
      ${id}, ${number}, ${nextVersion}, ${title}, ${origin}, ${templateId}, ${frozen}, ${file.value}, ${file.kind}, ${linkCheck},
      ${decidedOn}, ${registeredOn}, ${validFrom}, ${validTo}, ${indefinite}, ${reviewOn}, ${reviewer}, ${reviewerEmployeeId},
      ${ownerEmployeeId}, ${conditions}, ${justification}, ${status}, ${externalState}, ${supersedesId},
      ${actor.label}, ${actor.id}, ${actor.id}
    )
    on conflict (id) do update set
      number = excluded.number, version = excluded.version, title = excluded.title, origin = excluded.origin,
      file_url = excluded.file_url, link_kind = excluded.link_kind, link_check = excluded.link_check,
      decided_on = excluded.decided_on, registered_on = excluded.registered_on,
      valid_from = excluded.valid_from, valid_to = excluded.valid_to, indefinite = excluded.indefinite,
      review_on = excluded.review_on, reviewer = excluded.reviewer, reviewer_employee_id = excluded.reviewer_employee_id,
      owner_employee_id = excluded.owner_employee_id, conditions = excluded.conditions,
      justification = excluded.justification, registration_status = excluded.registration_status,
      external_state = excluded.external_state, updated_by = ${actor.id}, updated_at = now()
  `;
		await sql`delete from acceptance_document_risks where document_id = ${id}`;
		for (const term of terms) {
			await sql`insert into acceptance_document_risks (document_id, risk_id, conditions, accepted_level)
        values (${id}, ${term.riskId}, ${term.conditions}, ${term.level})`;
		}
		if (Array.isArray(input.links)) {
			await sql`delete from acceptance_document_links where document_id = ${id}`;
			const allowed = new Set(["process", "subprocess", "tech", "it", "control", "counterparty", "contract"]);
			for (const link of input.links.slice(0, 40)) {
				const kind = clip(link?.kind, 20);
				const targetId = clip(link?.targetId, 40);
				if (!allowed.has(kind) || !targetId) continue;
				await sql`insert into acceptance_document_links (document_id, kind, target_id) values (${id}, ${kind}, ${targetId}) on conflict do nothing`;
			}
		}
		if (Array.isArray(input.signers)) {
			await sql`delete from acceptance_signers where document_id = ${id}`;
			for (const signer of input.signers.slice(0, 20)) {
				const name = clip(signer?.name, 200);
				if (!name) continue;
				const signerId = await nextId(sql, "SG");
				await sql`
        insert into acceptance_signers (id, document_id, name, authority, employee_id, historical)
        values (${signerId}, ${id}, ${name}, ${clip(signer?.authority, 300)}, ${clip(signer?.employeeId, 40)}, true)
      `;
			}
		}
		await sql`
    insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
    values (${id}, ${eventAction}, ${eventDetail}, ${actor.id}, ${actor.label})
  `;
		return { id };
	});
}
async function openAcceptanceReview(userId, documentId) {
	return withRegistryTransaction(async (sql) => {
		const actor = await actorOf(sql, userId, "act.accept");
		const scope = await acceptanceScope(sql, userId);
		const idDoc = clip(documentId, 40);
		const doc = await requireAcceptanceDocument(sql, userId, scope, idDoc);
		const existing = (await sql`select id from acceptance_review_tasks where document_id = ${idDoc} and status = 'open'`)[0];
		if (existing) return { id: existing.id };
		const id = await nextId(sql, "AR");
		await sql`
    insert into acceptance_review_tasks (id, document_id, due_on, status, author_label, created_by, updated_by, assignee_employee_id, reason)
    values (${id}, ${idDoc}, ${doc.reviewOn || ""}, 'open', ${actor.label}, ${actor.id}, ${actor.id}, ${doc.reviewerId}, 'scheduled')
  `;
		await sql`
    insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
    values (${idDoc}, 'review-open', ${"Назначен пересмотр. Отметка о выполнении сама по себе принятие не продлевает."}, ${actor.id}, ${actor.label})
  `;
		return { id };
	});
}
async function closeAcceptanceReview(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const actor = await actorOf(sql, userId, "act.accept");
		const scope = await acceptanceScope(sql, userId);
		const id = clip(input.id, 40);
		const result = clip(input.result, 2000);
		const decisionRef = clip(input.decisionRef, 300);
		if (result.length < 20) throw new Error("Нужен итог пересмотра, а не отметка «выполнено».");
		if (!decisionRef) throw new Error("Укажите ссылку на решение: номер документа или https-адрес.");
		const row = (await sql`select id, document_id as "documentId", status, assignee_employee_id as "assigneeId" from acceptance_review_tasks where id = ${id} for update`)[0];
		if (!row || row.status !== "open") throw new Error("Открытой задачи пересмотра нет");
		if (!scope.wide && !scope.employeeIds.includes(row.assigneeId)) {
			await requireAcceptanceDocument(sql, userId, scope, row.documentId);
		}
		await sql`
    update acceptance_review_tasks set status = 'closed', result = ${result}, decision_ref = ${decisionRef},
      updated_by = ${actor.id}, closed_at = now()
    where id = ${id}
  `;
		await sql`
    insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
    values (${row.documentId}, 'review-close', ${"Задача закрыта. Срок принятия этим не продлён."}, ${actor.id}, ${actor.label})
  `;
		return { id };
	});
}
async function saveAcceptance(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const actor = await actorOf(sql, userId, "act.accept");
		const scope = await acceptanceScope(sql, userId);
		const riskId = clip(input.riskId, 40);
		if (!riskId) throw new Error("Сначала сохраните риск");
		await requireAcceptanceRisks(sql, userId, scope, [riskId]);
		const probability = Math.min(5, Math.max(0, Math.round(Number(input.probability) || 0)));
		const impact = Math.min(5, Math.max(0, Math.round(Number(input.impact) || 0)));
		const rejected = JSON.stringify(parseRejected(input.rejected));
		const id = `ACC-${riskId}`;
		await sql`
    insert into acceptances (
      id, risk_id, compiled_on, identified_on, initiator, owner, category, affected, source,
      existing_controls, probability, impact, justification, review_on, rejected, author_label, created_by, updated_by
    ) values (
      ${id}, ${riskId}, ${clip(input.compiledOn, 40)}, ${clip(input.identifiedOn, 40)}, ${clip(input.initiator, 200)},
      ${clip(input.owner, 200)}, ${clip(input.category, 80)}, ${clip(input.affected, 1e3)}, ${clip(input.source, 300)},
      ${clip(input.existingControls, 4e3)}, ${probability}, ${impact}, ${clip(input.justification, 4e3)},
      ${clip(input.reviewOn, 40)}, ${rejected}, ${actor.label}, ${actor.id}, ${actor.id}
    )
    on conflict (risk_id) do update set
      compiled_on = excluded.compiled_on, identified_on = excluded.identified_on, initiator = excluded.initiator,
      owner = excluded.owner, category = excluded.category, affected = excluded.affected, source = excluded.source,
      existing_controls = excluded.existing_controls, probability = excluded.probability, impact = excluded.impact,
      justification = excluded.justification, review_on = excluded.review_on, rejected = excluded.rejected,
      updated_by = ${actor.id}, updated_at = now()
  `;
		await audit(sql, actor, "risk", riskId, "accept", "Сохранена форма согласования риска");
		await decide(sql, actor, "risk", riskId, "accept", "Сохранена форма согласования риска");
		return { id };
	});
}
async function recordAcceptanceAct(userId, input) {
	return withRegistryTransaction(async (sql) => {
		const actor = await actorOf(sql, userId, "act.accept");
		const scope = await acceptanceScope(sql, userId);
		const riskId = clip(input.riskId, 40);
		const role = clip(input.role, 40);
		const person = clip(input.person, 200);
		const action = clip(input.action, 40);
		if (!riskId || !role || !person || !action) throw new Error("Укажите, кто и какое действие фиксирует");
		await requireAcceptanceRisks(sql, userId, scope, [riskId]);
		await sql`
    insert into acceptance_acts (risk_id, role, person, action, actor_id, actor_label)
    values (${riskId}, ${role}, ${person}, ${action}, ${actor.id}, ${actor.label})
  `;
		await audit(sql, actor, "risk", riskId, "sign", `${actor.label}: ${action} — ${person}`);
		await decide(sql, actor, "risk", riskId, "sign", `${action}: ${person}`);
	});
}
async function fetchControls(userId) {
	const sql = await sqlClient();
	const access = userId ? await fetchEffectiveAccess(userId) : null;
	const risksVisible = !access || access.isAdmin || access.allows["view.risks"];
	const systemsVisible = !access || access.isAdmin || access.allows["view.assets"];
	const processesVisible = risksVisible && (!access || access.isAdmin || access.allows["view.processes"]);
	const [rows, riskLinks, systemLinks, indirectProcesses] = await Promise.all([
		sql`
      select c.id, c.name, c.description, c.frequency, c.executor, c.executor_employee_id as "executorEmployeeId", c.source, c.comment,
             c.control_type as "controlType", c.goal, c.procedure_text as "procedureText", c.coverage,
             c.owner, c.owner_employee_id as "ownerEmployeeId", c.reviewer, c.automation, c.action_kind as "actionKind", c.trigger_text as "triggerText",
             c.exception_rule as "exceptionRule", c.evidence, c.evidence_place as "evidencePlace",
             c.deviation_action as "deviationAction", c.impl_status as "implStatus", c.basis,
             c.sur_result as "surResult", c.audit_result as "auditResult",
             c.sur_assessed_on as "surAssessedOn", c.sur_prev_assessed_on as "surPrevAssessedOn",
             c.audit_assessed_on as "auditAssessedOn", c.audit_prev_assessed_on as "auditPrevAssessedOn",
             c.author_label as "authorLabel", c.updated_at::text as "updatedAt",
             coalesce((select string_agg(r.name, ', ' order by r.name) from control_links l join risks r on r.id = l.risk_id where ${risksVisible} and l.control_id = c.id), '') as risks,
             coalesce((
               select string_agg(distinct p.name, ', ' order by p.name)
               from control_links l
               join risk_links rl on rl.risk_id = l.risk_id
               join processes p on p.id = rl.process_id
               where ${processesVisible} and l.control_id = c.id
             ), '') as processes,
             coalesce((
               select string_agg(i.name, ', ' order by i.name)
               from control_it_links l join it_systems i on i.id = l.it_id
               where ${systemsVisible} and l.control_id = c.id
             ), '') as systems
      from controls c
      where c.archived_at is null
      order by c.name
    `,
		risksVisible ? sql`
      select l.id as "linkId", l.control_id as "ownerId", r.id, r.name, l.created_by as "createdBy"
      from control_links l join risks r on r.id = l.risk_id
      order by r.name
    ` : [],
		systemsVisible ? sql`
      select l.control_id as "ownerId", i.id, i.name, l.created_by as "createdBy"
      from control_it_links l join it_systems i on i.id = l.it_id
      order by i.name
    ` : [],
		processesVisible ? sql`
      select distinct l.control_id as "ownerId", p.id, p.name
      from control_links l
      join risk_links rl on rl.risk_id = l.risk_id
      join processes p on p.id = rl.process_id and p.archived_at is null
      order by p.name
    ` : []
	]);
	const riskLinksByOwner = groupByOwner(riskLinks);
	const systemLinksByOwner = groupByOwner(systemLinks);
	const indirectProcessesByOwner = groupByOwner(indirectProcesses);
	return rows.map((row) => ({
		...row,
		riskLinks: (riskLinksByOwner.get(row.id) ?? []).map((link) => ({
			linkId: link.linkId,
			id: link.id,
			name: link.name,
			createdBy: link.createdBy
		})),
		systemLinks: (systemLinksByOwner.get(row.id) ?? []).map((link) => ({
			id: link.id,
			name: link.name,
			createdBy: link.createdBy
		})),
		indirectProcesses: (indirectProcessesByOwner.get(row.id) ?? []).map((link) => ({
			id: link.id,
			name: link.name,
		})),
	}));
}
async function saveControl(userId, input, bound = undefined) {
	const sql = bound ?? await sqlClient();
	const actor = await actorOf(sql, userId);
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите название контроля");
	let id = clip(input.id, 40);
	const current = id ? (await sql`
          select description, frequency, executor, executor_employee_id as "executorEmployeeId", source, comment, control_type as "controlType",
                 goal, procedure_text as "procedureText", coverage, owner, owner_employee_id as "ownerEmployeeId", reviewer, automation,
                 action_kind as "actionKind", trigger_text as "triggerText", exception_rule as "exceptionRule",
                 evidence, evidence_place as "evidencePlace", deviation_action as "deviationAction",
                 impl_status as "implStatus", basis
          from controls where id = ${id}
        `)[0] : void 0;
	const description = keep(input.description, current?.description ?? "", 4e3);
	const frequency = await canonicalDict(sql, "frequency", keep(input.frequency, current?.frequency ?? "", 80), current?.frequency ?? "");
	const executorText = keep(input.executor, current?.executor ?? "", 200);
	let executor = executorText;
	let executorEmployeeId = current?.executorEmployeeId || null;
	if (Object.prototype.hasOwnProperty.call(input, "executorEmployeeId")) {
		const person = await assignedEmployee(sql, input.executorEmployeeId, executorText, current?.executorEmployeeId || "");
		executor = person.name;
		executorEmployeeId = person.id;
	}
	const source = keep(input.source, current?.source ?? "", 1e3);
	const comment = keep(input.comment, current?.comment ?? "", 4e3);
	const controlType = keep(input.controlType, current?.controlType ?? "", 80);
	const goal = keep(input.goal, current?.goal ?? "", 4e3);
	const procedureText = keep(input.procedureText, current?.procedureText ?? "", 4e3);
	const coverage = keep(input.coverage, current?.coverage ?? "", 4e3);
	const ownerText = keep(input.owner, current?.owner ?? "", 200);
	let owner = ownerText;
	let ownerEmployeeId = current?.ownerEmployeeId || null;
	if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
		const person = await assignedEmployee(sql, input.ownerEmployeeId, ownerText, current?.ownerEmployeeId || "");
		owner = person.name;
		ownerEmployeeId = person.id;
	}
	const reviewer = keep(input.reviewer, current?.reviewer ?? "", 200);
	const automation = keep(input.automation, current?.automation ?? "", 80);
	const actionKind = keep(input.actionKind, current?.actionKind ?? "", 80);
	const triggerText = keep(input.triggerText, current?.triggerText ?? "", 500);
	const exceptionRule = keep(input.exceptionRule, current?.exceptionRule ?? "", 1e3);
	const evidence = keep(input.evidence, current?.evidence ?? "", 1e3);
	const evidencePlace = keep(input.evidencePlace, current?.evidencePlace ?? "", 500);
	const deviationAction = keep(input.deviationAction, current?.deviationAction ?? "", 1e3);
	const implStatus = keep(input.implStatus, current?.implStatus ?? "", 80);
	const basis = keep(input.basis, current?.basis ?? "", 500);
	await ensureDict(sql, "frequency", frequency);
	await ensureDict(sql, "employee", executor);
	await ensureDict(sql, "employee", owner);
	await ensureDict(sql, "control_type", controlType);
	await ensureDict(sql, "control_type", actionKind);
	if (!current) {
		if (!id) id = await nextId(sql, "CTRL");
		await sql`
      insert into controls (
        id, name, description, frequency, executor, executor_employee_id, source, comment, control_type,
        goal, procedure_text, coverage, owner, owner_employee_id, reviewer, automation, action_kind, trigger_text,
        exception_rule, evidence, evidence_place, deviation_action, impl_status, basis,
        author_label, created_by, updated_by
      ) values (
        ${id}, ${name}, ${description}, ${frequency}, ${executor}, ${executorEmployeeId}, ${source}, ${comment}, ${controlType},
        ${goal}, ${procedureText}, ${coverage}, ${owner}, ${ownerEmployeeId}, ${reviewer}, ${automation}, ${actionKind}, ${triggerText},
        ${exceptionRule}, ${evidence}, ${evidencePlace}, ${deviationAction}, ${implStatus}, ${basis},
        ${actor.label}, ${actor.id}, ${actor.id}
      )
    `;
	} else if (!(await sql`
      update controls set name = ${name}, description = ${description}, frequency = ${frequency}, executor = ${executor}, executor_employee_id = ${executorEmployeeId},
        source = ${source}, comment = ${comment}, control_type = ${controlType},
        goal = ${goal}, procedure_text = ${procedureText}, coverage = ${coverage}, owner = ${owner}, owner_employee_id = ${ownerEmployeeId}, reviewer = ${reviewer},
        automation = ${automation}, action_kind = ${actionKind}, trigger_text = ${triggerText},
        exception_rule = ${exceptionRule}, evidence = ${evidence}, evidence_place = ${evidencePlace},
        deviation_action = ${deviationAction}, impl_status = ${implStatus}, basis = ${basis},
        updated_by = ${actor.id}, updated_at = now()
      where id = ${id} returning id
    `)[0]) throw new Error("Контроль не найден");
	await audit(sql, actor, "control", id, "save", `Контроль «${name}»`);
	return { id };
}
async function deleteControl(userId, id) {
	await purgeEntity(userId, "control", id);
}
async function fetchKris(userId) {
	const sql = await sqlClient();
	const access = userId ? await fetchEffectiveAccess(userId) : null;
	const risksVisible = !access || access.isAdmin || access.allows["view.risks"];
	const processesVisible = risksVisible && (!access || access.isAdmin || access.allows["view.processes"]);
	const [rows, riskLinks] = await Promise.all([sql`
      select k.id, k.name, k.metric, k.frequency, k.owner, k.owner_employee_id as "ownerEmployeeId", k.source, k.indicators, k.comment,
             k.kri_type as "kriType", k.author_label as "authorLabel", k.updated_at::text as "updatedAt",
             coalesce((select string_agg(r.name, ', ' order by r.name) from kri_links l join risks r on r.id = l.risk_id where ${risksVisible} and l.kri_id = k.id), '') as risks,
             coalesce((
               select string_agg(distinct p.name, ', ' order by p.name)
               from kri_links l
               join risk_links rl on rl.risk_id = l.risk_id
               join processes p on p.id = rl.process_id
               where ${processesVisible} and l.kri_id = k.id
             ), '') as processes
      from kris k
      where k.archived_at is null
      order by k.name
    `, risksVisible ? sql`
      select l.id as "linkId", l.kri_id as "ownerId", r.id, r.name, l.created_by as "createdBy"
      from kri_links l join risks r on r.id = l.risk_id
      order by r.name
    ` : []]);
	const riskLinksByOwner = groupByOwner(riskLinks);
	return rows.map((row) => ({
		...row,
		riskLinks: (riskLinksByOwner.get(row.id) ?? []).map((link) => ({
			linkId: link.linkId,
			id: link.id,
			name: link.name,
			createdBy: link.createdBy
		}))
	}));
}
async function saveKri(userId, input, bound = undefined) {
	const sql = bound ?? await sqlClient();
	const actor = await actorOf(sql, userId);
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите название индикатора");
	const metric = clip(input.metric, 200);
	const ownerText = clip(input.owner, 200);
	const source = clip(input.source, 300);
	const canEditThresholds = appetiteAccess(await fetchEffectiveAccess(userId)).edit;
	const indicators = canEditThresholds ? clip(input.indicators, 500) : "";
	const comment = clip(input.comment, 4e3);
	const kriType = clip(input.kriType, 80);
	await ensureDict(sql, "employee", ownerText);
	await ensureDict(sql, "kri_type", kriType);
	let id = clip(input.id, 40);
	const previousFrequency = id ? (await sql`select frequency from kris where id = ${id}`)[0]?.frequency ?? "" : "";
	const frequency = await canonicalDict(sql, "frequency", clip(input.frequency, 80), previousFrequency);
	await ensureDict(sql, "frequency", frequency);
	let owner = ownerText;
	let ownerEmployeeId = null;
	if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
		const previous = id ? (await sql`select owner_employee_id as id from kris where id = ${id}`)[0]?.id || "" : "";
		const person = await assignedEmployee(sql, input.ownerEmployeeId, ownerText, previous);
		owner = person.name;
		ownerEmployeeId = person.id;
	} else if (id) ownerEmployeeId = (await sql`select owner_employee_id as id from kris where id = ${id}`)[0]?.id || null;
	if (!id) {
		id = await nextId(sql, "KRI");
		await sql`
      insert into kris (id, name, metric, frequency, owner, owner_employee_id, source, indicators, comment, kri_type, author_label, created_by, updated_by)
      values (${id}, ${name}, ${metric}, ${frequency}, ${owner}, ${ownerEmployeeId}, ${source}, ${indicators}, ${comment}, ${kriType}, ${actor.label}, ${actor.id}, ${actor.id})
    `;
	} else if (!(await sql`
      update kris set name = ${name}, metric = ${metric}, frequency = ${frequency}, owner = ${owner}, owner_employee_id = ${ownerEmployeeId}, source = ${source},
        indicators = case when ${canEditThresholds} then ${indicators} else indicators end, comment = ${comment}, kri_type = ${kriType}, updated_by = ${actor.id}, updated_at = now()
      where id = ${id} returning id
    `)[0]) await sql`
        insert into kris (id, name, metric, frequency, owner, owner_employee_id, source, indicators, comment, kri_type, author_label, created_by, updated_by)
        values (${id}, ${name}, ${metric}, ${frequency}, ${owner}, ${ownerEmployeeId}, ${source}, ${indicators}, ${comment}, ${kriType}, ${actor.label}, ${actor.id}, ${actor.id})
      `;
	await audit(sql, actor, "kri", id, "save", `Индикатор «${name}»`);
	return { id };
}
async function deleteKri(userId, id) {
	await purgeEntity(userId, "kri", id);
}
async function fetchAssets(userId) {
	const sql = await sqlClient();
	const access = userId ? await fetchEffectiveAccess(userId) : null;
	const processesVisible = !access || access.isAdmin || access.allows["view.processes"];
	const controlsVisible = !access || access.isAdmin || access.allows["view.controls"];
	const [it, os, itLinks, osLinks, controlLinks] = await Promise.all([
		sql`
      select id, 'it' as kind, name, description, owner, is_pd as "isPd", is_tp as "isTp", comment,
             object_kind as "objectKind", attrs as attributes,
             author_label as "authorLabel", updated_at::text as "updatedAt",
             coalesce((
               select string_agg(distinct p.name, ', ' order by p.name)
               from it_links l join processes p on p.id = l.process_id where ${processesVisible} and l.it_id = it_systems.id
             ), '') as processes
      from it_systems
      where archived_at is null
      order by name
    `,
		sql`
      select id, 'os' as kind, name, description, owner, counterparty_id as "counterpartyId", is_pd as "isPd", is_tp as "isTp", comment,
             '' as "objectKind", '{}'::jsonb as attributes,
             author_label as "authorLabel", updated_at::text as "updatedAt",
             coalesce((
               select string_agg(distinct p.name, ', ' order by p.name)
               from os_links l join processes p on p.id = l.process_id where ${processesVisible} and l.os_id = outsource.id
             ), '') as processes
      from outsource
      where archived_at is null
      order by name
    `,
		processesVisible ? sql`
      select l.id as "linkId", l.it_id as "ownerId", p.id, p.name, l.created_by as "createdBy"
      from it_links l join processes p on p.id = l.process_id
      order by p.name
    ` : [],
		processesVisible ? sql`
      select l.id as "linkId", l.os_id as "ownerId", p.id, p.name, l.created_by as "createdBy"
      from os_links l join processes p on p.id = l.process_id
      order by p.name
    ` : [],
		controlsVisible ? sql`
      select l.it_id as "ownerId", c.id, c.name, l.created_by as "createdBy"
      from control_it_links l join controls c on c.id = l.control_id
      order by c.name
    ` : []
	]);
	const itByOwner = groupByOwner(itLinks);
	const osByOwner = groupByOwner(osLinks);
	const controlsByOwner = groupByOwner(controlLinks);
	const attach = (row, links) => ({
		...row,
		kind: row.kind === "os" ? "os" : "it",
		objectKind: row.objectKind || "",
		attributes: asRecord(row.attributes),
		processLinks: (links.get(row.id) ?? []).map((link) => ({
			linkId: link.linkId,
			id: link.id,
			name: link.name,
			createdBy: link.createdBy
		})),
		controlLinks: row.kind === "it" ? (controlsByOwner.get(row.id) ?? []).map((link) => ({
			id: link.id,
			name: link.name,
			createdBy: link.createdBy
		})) : []
	});
	return [...it.map((row) => attach(row, itByOwner)), ...os.map((row) => attach(row, osByOwner))];
}
async function writeItTemplate(sql, id, input) {
	if (input.objectKind === undefined && input.attributes === undefined) return;
	const current = (await sql`select object_kind as "objectKind", attrs from it_systems where id = ${id}`)[0] || {};
	const objectKind = input.objectKind === undefined ? current.objectKind || "" : clip(String(input.objectKind), 200);
	if (input.objectKind !== undefined && !knownObjectKind(objectKind)) throw new Error("Такого типа объекта в шаблоне ИТ нет");
	const attrs = input.attributes === undefined ? asRecord(current.attrs) : mergeTemplateValues(asRecord(current.attrs), input.attributes, "it");
	const identity = promoteItIdentity(attrs);
	await sql`
    update it_systems set object_kind = ${objectKind}, attrs = ${JSON.stringify(attrs)}::jsonb,
      keycloak_id = ${clip(identity.keycloakId, 200)}, pyrus_id = ${clip(identity.pyrusId, 200)}
    where id = ${id}
  `;
}
async function saveAsset(userId, input, bound = undefined) {
	const sql = bound ?? await sqlClient();
	const actor = await actorOf(sql, userId);
	const kind = input.kind === "os" ? "os" : "it";
	const table = kind === "it" ? "it_systems" : "outsource";
	const prefix = kind === "it" ? "IT" : "OS";
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите название");
	const description = clip(input.description, 4e3);
	const owner = clip(input.owner, 200);
	const isPd = clip(input.isPd, 40) || "Нет";
	const isTp = clip(input.isTp, 200) || "Не связан";
	const comment = clip(input.comment, 4e3);
	await ensureDict(sql, "employee", owner);
	let id = clip(input.id, 40);
	if (!id) {
		id = await nextId(sql, prefix);
		await sql.query(`insert into ${table} (id, name, description, owner, is_pd, is_tp, comment, author_label, created_by, updated_by)
       values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`, [
			id,
			name,
			description,
			owner,
			isPd,
			isTp,
			comment,
			actor.label,
			actor.id
		]);
	} else if (!(await sql.query(`update ${table} set name = $2, description = $3, owner = $4, is_pd = $5, is_tp = $6, comment = $7,
         updated_by = $8, updated_at = now() where id = $1 returning id`, [
		id,
		name,
		description,
		owner,
		isPd,
		isTp,
		comment,
		actor.id
	]))[0]) await sql.query(`insert into ${table} (id, name, description, owner, is_pd, is_tp, comment, author_label, created_by, updated_by)
         values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$9)`, [
		id,
		name,
		description,
		owner,
		isPd,
		isTp,
		comment,
		actor.label,
		actor.id
	]);
	if (kind === "it") await writeItTemplate(sql, id, input);
	if (kind === "os") {
		let counterpartyId = null;
		const previous = (await sql`select counterparty_id as id from outsource where id = ${id}`)[0]?.id || "";
		if (Object.prototype.hasOwnProperty.call(input, "counterpartyId")) {
			const raw = clip(input.counterpartyId, 40);
			if (raw) {
				const row = (await sql`select id, active from counterparties where id = ${raw}`)[0];
				if (!row) throw new Error("Выберите контрагента из справочника");
				if (!row.active && row.id !== previous) throw new Error("Этот контрагент больше не используется");
				counterpartyId = row.id;
			}
		} else counterpartyId = previous || null;
		await sql`update outsource set counterparty_id = ${counterpartyId} where id = ${id}`;
	}
	await audit(sql, actor, kind, id, "save", `${kind === "it" ? "ИТ" : "Аутсорс"} «${name}»`);
	return { id };
}
async function deleteAsset(userId, kind, id) {
	await purgeEntity(userId, kind, id);
}
async function linkAsset(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const processId = clip(input.processId, 40);
	if (!processId) throw new Error("Процесс не указан");
	let assetId = clip(input.assetId, 40);
	if (!assetId) assetId = (await saveAsset(userId, {
		id: "",
		kind: input.kind,
		name: input.name,
		description: "",
		owner: "",
		isPd: "Нет",
		isTp: "Не связан",
		comment: ""
	})).id;
	const subprocessId = clip(input.subprocessId, 40);
	if (input.kind === "it") {
		const already = (await sql`select id from it_links where it_id = ${assetId} and process_id = ${processId} and subprocess_id = ${subprocessId}`)[0];
		await sql`
      insert into it_links (it_id, process_id, subprocess_id, created_by) values (${assetId}, ${processId}, ${subprocessId}, ${actor.id})
      on conflict (it_id, process_id, subprocess_id) do nothing
    `;
		const expertRequestId = already ? "" : await queueItLinkReview(sql, actor, processId, assetId);
		await audit(sql, actor, "process", processId, "link", "К процессу привязан ресурс");
		return { expertRequestId };
	}
	await sql`
      insert into os_links (os_id, process_id, subprocess_id, created_by) values (${assetId}, ${processId}, ${subprocessId}, ${actor.id})
      on conflict (os_id, process_id, subprocess_id) do nothing
    `;
	await audit(sql, actor, "process", processId, "link", "К процессу привязан ресурс");
	return { expertRequestId: "" };
}
async function queueItLinkReview(sql, actor, processId, assetId) {
	const reason = `it-link:${assetId}`.slice(0, 200);
	const open = (await sql`
    select id from expert_requests
    where kind = 'it' and subject_kind = 'process' and subject_id = ${processId} and reason = ${reason}
      and status in ('open', 'returned')
  `)[0];
	if (open) return "";
	const system = (await sql`select name from it_systems where id = ${assetId}`)[0];
	const name = system?.name || assetId;
	const due = new Date();
	due.setUTCDate(due.getUTCDate() + 14);
	const dueOn = due.toISOString().slice(0, 10);
	const id = await nextId(sql, "EX");
	const question = `К процессу привязана ИТ-система «${name}» (${assetId}). Подтвердите зависимости, восстановление и техническую реализуемость. Связь системы не создаёт передачу риска и не заменяет заключение.`;
	const expected = "Подтверждение технических данных, замечание или возврат раздела. Короткой отметки недостаточно.";
	await sql`
    insert into expert_requests (
      id, kind, subject_kind, subject_id, question, expected, reason, due_on, author_label, created_by, updated_by
    ) values (
      ${id}, 'it', 'process', ${processId}, ${clip(question, 2000)}, ${expected}, ${reason}, ${dueOn}, ${actor.label}, ${actor.id}, ${actor.id}
    )
  `;
	await sql`
    insert into expert_request_events (request_id, action, detail, actor_id, actor_label)
    values (${id}, 'create', ${"Правило: новая связь ИТ-системы с процессом. Право принять риск не выдано."}, ${actor.id}, ${actor.label})
  `;
	return id;
}
async function unlinkAsset(userId, kind, linkId) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	if (kind === "it") await sql`delete from it_links where id = ${linkId}`;
	else await sql`delete from os_links where id = ${linkId}`;
	await audit(sql, actor, kind, String(linkId), "unlink", "Снята связь ресурса с процессом");
}
async function ensureRiskTypes(sql, value) {
	for (const token of String(value || "").split(";").map((item) => item.trim()).filter(Boolean)) {
		if (token.toLowerCase().startsWith("прочее:")) continue;
		const parts = token.split("›").map((item) => item.trim()).filter(Boolean);
		const type = parts[0] || "";
		const sub = parts[1] || "";
		if (type) await ensureDict(sql, "risk_type", type);
		if (type && sub) await ensureDict(sql, "risk_subtype", `${type}|${sub}`);
	}
}
async function requireDictEditor(sql, userId, kind) {
	const access = await fetchEffectiveAccess(userId);
	const riskDict = kind === "risk_type" || kind === "risk_subtype";
	if (access.isAdmin || riskDict && ["sur", "sur_head"].includes(access.role)) return access;
	throw new Error(riskDict ? "Типы рисков меняют сотрудник СУР и администратор" : "Справочники изменяет администрация");
}
async function addDictionary(userId, kind, value) {
	const sql = await sqlClient();
	const k = clip(kind, 40);
	const v = clip(value, 300);
	if (!k || !v) throw new Error("Заполните тип и значение");
	await requireDictEditor(sql, userId, k);
	await ensureDict(sql, k, v);
}
async function removeDictionary(userId, kind, value) {
	const sql = await sqlClient();
	const k = clip(kind, 40);
	await requireDictEditor(sql, userId, k);
	const v = clip(value, 300);
	await sql.transaction(async (tx) => {
		const [row] = await tx`update dictionaries set ref_active = false, ref_changed_by = ${userId}
			where kind = ${k} and value = ${v} and ref_active returning id::text as id`;
		if (row) {
			await tx`insert into reference_operations (actor_id, origin, changes)
				values (${userId}, 'table', ${JSON.stringify([{ id: row.id, kind: k, name: v, before: { active: true }, after: { active: false } }])}::jsonb)`;
		}
	});
}
async function addOrg(userId, employee, unit) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const e = clip(employee, 200);
	const u = clip(unit, 200);
	if (!e || !u) throw new Error("Укажите сотрудника и подразделение");
	await ensureDict(sql, "employee", e);
	await ensureDict(sql, "unit", u);
	await sql`
    insert into org_links (employee, unit) values (${e}, ${u})
    on conflict (employee, unit) do nothing
  `;
}
async function removeOrg(userId, employee, unit) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	await sql`delete from org_links where employee = ${clip(employee, 200)} and unit = ${clip(unit, 200)}`;
}
async function findOrCreateNamed(sql, actor, table, prefix, name) {
	const found = await sql.query(`select id from ${table} where lower(name) = lower($1) limit 1`, [name]);
	if (found[0]) return found[0].id;
	const id = await nextId(sql, prefix);
	await sql.query(`insert into ${table} (id, name, description, owner, is_pd, is_tp, comment, author_label, created_by, updated_by)
     values ($1,$2,'','','Нет','Не связан','',$3,$4,$4)`, [
		id,
		name,
		actor.label,
		actor.id
	]);
	return id;
}
async function submitAssessment(userId, draft) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.assess");
	const initiator = clip(draft.initiator, 200);
	const canEditKriThresholds = appetiteAccess(await fetchAccess(userId)).edit;
	if (!initiator) throw new Error("Укажите, кто проводит самооценку");
	const direction = clip(draft.direction, 200);
	const unit = clip(draft.unit, 200);
	await ensureDict(sql, "employee", initiator);
	await ensureDict(sql, "direction", direction);
	await ensureDict(sql, "unit", unit);
	if (initiator && unit) await sql`
      insert into org_links (employee, unit) values (${initiator}, ${unit})
      on conflict (employee, unit) do nothing
    `;
	let processId = clip(draft.processId, 40);
	const processName = clip(draft.process.name, 300);
	if (draft.processMode === "existing") {
		if (!processId) throw new Error("Выберите процесс");
		if (!(await sql`select id from processes where id = ${processId} and archived_at is null`)[0]) throw new Error("Процесс не найден");
		if (processName) processId = (await saveProcess(userId, {
			id: processId,
			name: processName,
			description: draft.process.description,
			owner: clip(draft.process.owner, 200) || initiator,
			direction,
			isPd: draft.process.isPd || "Нет",
			isTp: draft.process.isTp || "Не связан",
			comment: draft.process.comment,
			units: [...new Set([...draft.process.units ?? [], unit].map((item) => clip(item, 200)).filter(Boolean))],
			markAssessed: true
		})).id;
		else if (unit) await sql`
        insert into process_units (unit_name, process_id) values (${unit}, ${processId})
        on conflict (unit_name, process_id) do nothing
      `;
	} else processId = (await saveProcess(userId, {
		id: "",
		name: draft.process.name,
		description: draft.process.description,
		owner: clip(draft.process.owner, 200) || initiator,
		direction,
		isPd: draft.process.isPd || "Нет",
		isTp: draft.process.isTp || "Не связан",
		comment: draft.process.comment,
		units: [...new Set([...draft.process.units ?? [], unit].map((item) => clip(item, 200)).filter(Boolean))],
		markAssessed: true
	})).id;
	const anchorSubId = clip(draft.anchorSubId, 40);
	let mainScope = "";
	if (anchorSubId) {
		const anchorRow = await sql`
      select parent_sub_id as "parentSubId" from subprocesses
      where id = ${anchorSubId} and parent_id = ${processId} and archived_at is null
    `;
		if (!anchorRow[0]) throw new Error("Подпроцесс не найден");
		const anchorName = clip(draft.anchor?.name, 300);
		if (!anchorName) throw new Error("Укажите название");
		await saveSubprocess(userId, {
			id: anchorSubId,
			parentId: processId,
			parentSubId: anchorRow[0].parentSubId,
			name: anchorName,
			description: draft.anchor.description,
			owner: clip(draft.anchor.owner, 200) || initiator,
			isPd: draft.anchor.isPd || "Нет",
			isTp: draft.anchor.isTp || "Не связан",
			comment: draft.anchor.comment ?? ""
		});
		mainScope = anchorSubId;
	}
	const subMap = /* @__PURE__ */ new Map();
	const bundles = [];
	async function writeLinkedAsset(kind, item, subprocessId = "") {
		const name = clip(item.name, 300);
		if (!name) return;
		const table = kind === "it" ? "it_systems" : "outsource";
		const linkTable = kind === "it" ? "it_links" : "os_links";
		const idColumn = kind === "it" ? "it_id" : "os_id";
		let id = clip(item.id, 40);
		if (!id) id = (await sql.query(`select id from ${table} where lower(name) = lower($1) and archived_at is null limit 1`, [name]))[0]?.id ?? "";
		const description = clip(item.description, 4e3);
		const owner = clip(item.owner, 200);
		const comment = clip(item.comment, 4e3);
		const filled = Boolean(description || owner || comment || item.isPd && item.isPd !== "Нет" || item.isTp && item.isTp !== "Не связан");
		if (!id) id = (await saveAsset(userId, {
			id: "",
			kind,
			name,
			description: item.description,
			owner: item.owner,
			isPd: item.isPd || "Нет",
			isTp: item.isTp || "Не связан",
			comment: item.comment
		})).id;
		else if (filled) await sql.query(`update ${table} set
           description = case when $2 <> '' then $2 else description end,
           owner = case when $3 <> '' then $3 else owner end,
           comment = case when $4 <> '' then $4 else comment end,
           is_pd = case when $5 <> '' and $5 <> 'Нет' then $5 else is_pd end,
           is_tp = case when $6 <> '' and $6 <> 'Не связан' then $6 else is_tp end,
           updated_at = now()
         where id = $1`, [
			id,
			description,
			owner,
			comment,
			clip(item.isPd, 40),
			clip(item.isTp, 200)
		]);
		await sql.query(`insert into ${linkTable} (${idColumn}, process_id, subprocess_id, created_by) values ($1, $2, $3, $4) on conflict do nothing`, [
			id,
			processId,
			clip(subprocessId, 40),
			actor.id
		]);
	}
	const itItems = (draft.assetsIt ?? []).filter((item) => clip(item.name, 300));
	if (!itItems.length && !mainScope) for (const raw of draft.itNames ?? []) {
		const name = clip(raw, 300);
		if (name) itItems.push({
			name,
			description: "",
			owner: "",
			isPd: "Нет",
			isTp: "Не связан",
			comment: ""
		});
	}
	for (const item of itItems.slice(0, 80)) await writeLinkedAsset("it", item, mainScope);
	const osItems = (draft.assetsOs ?? []).filter((item) => clip(item.name, 300));
	if (!osItems.length && !mainScope) for (const raw of draft.osNames ?? []) {
		const name = clip(raw, 300);
		if (name) osItems.push({
			name,
			description: "",
			owner: "",
			isPd: "Нет",
			isTp: "Не связан",
			comment: ""
		});
	}
	for (const item of osItems.slice(0, 80)) await writeLinkedAsset("os", item, mainScope);
	if (!mainScope) for (const item of (draft.ai ?? []).slice(0, 40)) {
		const name = clip(item.name, 300);
		if (!name) continue;
		let id = clip(item.id, 40);
		if (!id) id = (await sql`
          select id from ai_uses where process_id = ${processId} and lower(name) = lower(${name}) and archived_at is null limit 1
        `)[0]?.id ?? "";
		if (!id || clip(item.goal, 2e3)) await saveAi(userId, {
			id,
			name,
			goal: item.goal,
			processId
		});
	}
	async function persistTree(nodes, parentSubId, depth) {
		if (depth > 32) throw new Error("Слишком глубокая вложенность подпроцессов");
		for (const sub of (nodes ?? []).slice(0, 200)) {
			const name = clip(sub.name, 300);
			if (!name) continue;
			let id = clip(sub.id, 40);
			if (!id) id = (await sql`
          select id from subprocesses
          where parent_id = ${processId} and parent_sub_id = ${parentSubId} and lower(name) = lower(${name}) and archived_at is null
          limit 1
        `)[0]?.id ?? "";
			if (id) {
				const description = clip(sub.description, 4e3);
				const owner = clip(sub.owner, 200);
				const comment = clip(sub.comment, 4e3);
				if (description || owner || comment || sub.isPd && sub.isPd !== "Нет" || sub.isTp && sub.isTp !== "Не связан") await sql`
            update subprocesses set
              description = case when ${description} <> '' then ${description} else description end,
              owner = case when ${owner} <> '' then ${owner} else owner end,
              comment = case when ${comment} <> '' then ${comment} else comment end,
              is_pd = case when ${clip(sub.isPd, 40)} <> '' and ${clip(sub.isPd, 40)} <> 'Нет' then ${clip(sub.isPd, 40)} else is_pd end,
              is_tp = case when ${clip(sub.isTp, 200)} <> '' and ${clip(sub.isTp, 200)} <> 'Не связан' then ${clip(sub.isTp, 200)} else is_tp end,
              updated_at = now()
            where id = ${id}
          `;
			} else id = (await saveSubprocess(userId, {
				id,
				parentId: processId,
				parentSubId,
				name,
				description: sub.description,
				owner: clip(sub.owner, 200) || initiator,
				isPd: sub.isPd || "Нет",
				isTp: sub.isTp || "Не связан",
				comment: sub.comment ?? ""
			})).id;
			subMap.set(name.toLowerCase(), id);
			for (const item of (sub.assetsIt ?? []).slice(0, 80)) await writeLinkedAsset("it", item, id);
			for (const item of (sub.assetsOs ?? []).slice(0, 80)) await writeLinkedAsset("os", item, id);
			bundles.push({
				scopeId: id,
				risks: sub.risks ?? [],
				controls: sub.controls ?? [],
				kris: sub.kris ?? []
			});
			await persistTree(sub.subprocesses ?? [], id, depth + 1);
		}
	}
	await persistTree(draft.subprocesses ?? [], mainScope, 1);
	bundles.unshift({
		scopeId: mainScope,
		risks: draft.risks ?? [],
		controls: draft.controls ?? [],
		kris: draft.kris ?? []
	});
	const riskIds = [];
	const riskNames = /* @__PURE__ */ new Map();
	const queued = bundles.flatMap((bundle) => (bundle.risks ?? []).map((risk) => ({
		risk,
		scopeId: bundle.scopeId
	})));
	for (const { risk, scopeId } of queued.slice(0, 80)) {
		const name = clip(risk.name, 300);
		if (!name) continue;
		const existingId = clip(risk.id, 40);
		let savedId = "";
		if (existingId) {
			const found = await sql`select id from risks where id = ${existingId} and archived_at is null`;
			if (!found[0]) throw new Error("Риск из реестра не найден");
			savedId = found[0].id;
		} else {
			const foundByName = await sql`select id from risks where lower(name) = lower(${name}) and archived_at is null limit 1`;
			if (foundByName[0]) savedId = foundByName[0].id;
			else savedId = (await saveRisk(userId, {
				id: "",
				name,
				description: risk.description,
				owner: clip(risk.owner, 200) || initiator,
				levelBefore: risk.levelBefore || "Не оценено",
				levelAfter: risk.levelAfter || "Не оценено",
				comment: risk.comment,
				riskType: risk.riskType,
				status: clip(risk.status, 80) || "Черновик",
				unit: clip(risk.unit, 200) || unit,
				scope: risk.scope,
				causes: risk.causes,
				eventText: risk.eventText,
				consequences: risk.consequences,
				source: risk.source,
				basis: risk.basis,
				nextReview: risk.nextReview,
				treatment: typeof risk.treatment === "string" ? risk.treatment : ""
			})).id;
			riskIds.push(savedId);
		}
		const bucket = riskNames.get(scopeId) ?? /* @__PURE__ */ new Map();
		bucket.set(name.toLowerCase(), savedId);
		riskNames.set(scopeId, bucket);
		let subId = scopeId;
		if (!subId) {
			const subprocessName = clip(risk.subprocessName, 300);
			subId = subMap.get(subprocessName.toLowerCase()) ?? "";
			if (!subId && subprocessName) subId = (await sql`
          select id from subprocesses
          where parent_id = ${processId} and lower(name) = lower(${subprocessName}) and archived_at is null
          limit 1
        `)[0]?.id ?? "";
		}
		await sql`
      insert into risk_links (risk_id, process_id, subprocess_id, created_by)
      values (${savedId}, ${processId}, ${subId}, ${actor.id})
      on conflict (risk_id, process_id, subprocess_id) do nothing
    `;
		if (existingId) continue;
		const controlName = clip(risk.controlName, 300);
		if (controlName) {
			let controlId = (await sql`
        select id from controls where lower(name) = lower(${controlName}) and archived_at is null limit 1
      `)[0]?.id ?? "";
			if (!controlId) controlId = (await saveControl(userId, {
				id: "",
				name: controlName,
				description: risk.controlDescription,
				frequency: risk.controlFrequency,
				executor: risk.controlExecutor || initiator,
				source: risk.controlSource,
				comment: risk.controlComment,
				controlType: risk.controlType,
				goal: risk.controlGoal,
				procedureText: risk.controlProcedure,
				coverage: risk.controlCoverage,
				owner: risk.controlOwner,
				reviewer: risk.controlReviewer,
				automation: risk.controlAutomation,
				actionKind: risk.controlAction,
				triggerText: risk.controlTrigger,
				exceptionRule: risk.controlException,
				evidence: risk.controlEvidence,
				evidencePlace: risk.controlEvidencePlace,
				deviationAction: risk.controlDeviation,
				implStatus: risk.controlImplStatus,
				basis: risk.controlBasis
			})).id;
			else {
				const patch = [
					["description", clip(risk.controlDescription, 4e3)],
					["frequency", clip(risk.controlFrequency, 80)],
					["executor", clip(risk.controlExecutor, 200)],
					["source", clip(risk.controlSource, 1e3)],
					["comment", clip(risk.controlComment, 4e3)],
					["control_type", clip(risk.controlType, 80)],
					["goal", clip(risk.controlGoal, 4e3)],
					["procedure_text", clip(risk.controlProcedure, 4e3)],
					["coverage", clip(risk.controlCoverage, 4e3)],
					["owner", clip(risk.controlOwner, 200)],
					["reviewer", clip(risk.controlReviewer, 200)],
					["automation", clip(risk.controlAutomation, 80)],
					["action_kind", clip(risk.controlAction, 80)],
					["trigger_text", clip(risk.controlTrigger, 500)],
					["exception_rule", clip(risk.controlException, 1e3)],
					["evidence", clip(risk.controlEvidence, 1e3)],
					["evidence_place", clip(risk.controlEvidencePlace, 500)],
					["deviation_action", clip(risk.controlDeviation, 1e3)],
					["impl_status", clip(risk.controlImplStatus, 80)],
					["basis", clip(risk.controlBasis, 500)]
				];
				const values = patch.map(([, value]) => value).filter(Boolean);
				if (values.length) {
					const assignments = patch.filter(([, value]) => value).map(([column], index) => `${column} = $${index + 2}`).join(", ");
					await sql.query(`update controls set ${assignments}, updated_at = now() where id = $1`, [controlId, ...values]);
				}
			}
			await linkControlToRisk(userId, {
				riskId: savedId,
				controlId,
				name: controlName,
				description: risk.controlDescription ?? "",
				controlType: risk.controlType,
				frequency: risk.controlFrequency ?? "",
				executor: risk.controlExecutor || initiator,
				source: risk.controlSource ?? "",
				comment: risk.controlComment ?? ""
			});
		}
		const kriName = clip(risk.kriName, 300);
		if (kriName) {
			let kriId = (await sql`
        select id from kris where lower(name) = lower(${kriName}) and archived_at is null limit 1
      `)[0]?.id ?? "";
			if (!kriId) kriId = (await saveKri(userId, {
				id: "",
				name: kriName,
				metric: risk.kriMetric,
				frequency: risk.kriFrequency,
				owner: risk.kriOwner || initiator,
				source: risk.kriSource,
				indicators: risk.kriIndicators,
				comment: risk.kriComment,
				kriType: risk.kriType
			})).id;
			else {
				const patch = [
					["metric", clip(risk.kriMetric, 200)],
					["frequency", clip(risk.kriFrequency, 80)],
					["owner", clip(risk.kriOwner, 200)],
					["source", clip(risk.kriSource, 300)],
					["indicators", canEditKriThresholds ? clip(risk.kriIndicators, 500) : ""],
					["comment", clip(risk.kriComment, 4e3)],
					["kri_type", clip(risk.kriType, 80)]
				];
				const values = patch.map(([, value]) => value).filter(Boolean);
				if (values.length) {
					const assignments = patch.filter(([, value]) => value).map(([column], index) => `${column} = $${index + 2}`).join(", ");
					await sql.query(`update kris set ${assignments}, updated_at = now() where id = $1`, [kriId, ...values]);
				}
			}
			await linkKriToRisk(userId, {
				riskId: savedId,
				kriId,
				name: kriName,
				metric: risk.kriMetric,
				kriType: risk.kriType ?? "",
				frequency: risk.kriFrequency ?? "",
				owner: risk.kriOwner || initiator,
				source: risk.kriSource ?? "",
				indicators: risk.kriIndicators ?? "",
				comment: risk.kriComment ?? ""
			});
		}
	}
	async function namedRiskIds(scopeId, riskName) {
		const key = clip(riskName, 300).toLowerCase();
		const local = riskNames.get(scopeId);
		if (key && local?.get(key)) return [local.get(key)];
		if (key) {
			const found = await sql`select id from risks where lower(name) = lower(${riskName}) and archived_at is null limit 1`;
			return found[0] ? [found[0].id] : [];
		}
		return [...local?.values() ?? []];
	}
	const linkScopes = bundles;
	for (const scope of linkScopes) {
		if (scope !== linkScopes[0] && !scope.scopeId) continue;
		for (const control of scope.controls.slice(0, 40)) {
			const controlName = clip(control.name, 300);
			if (!controlName) continue;
			let controlId = (await sql`
        select id from controls where lower(name) = lower(${controlName}) and archived_at is null limit 1
      `)[0]?.id ?? "";
			if (!controlId) controlId = (await saveControl(userId, {
				id: "",
				name: controlName,
				description: control.description,
				frequency: control.frequency,
				executor: control.executor || initiator,
				source: control.source,
				comment: control.comment,
				controlType: control.controlType,
				goal: control.goal,
				procedureText: control.procedureText,
				coverage: control.coverage,
				owner: control.owner,
				reviewer: control.reviewer,
				automation: control.automation,
				actionKind: control.actionKind,
				triggerText: control.triggerText,
				exceptionRule: control.exceptionRule,
				evidence: control.evidence,
				evidencePlace: control.evidencePlace,
				deviationAction: control.deviationAction,
				implStatus: control.implStatus,
				basis: control.basis
			})).id;
			for (const riskId of await namedRiskIds(scope.scopeId, control.riskName)) await linkControlToRisk(userId, {
				riskId,
				controlId,
				name: controlName,
				description: control.description,
				controlType: control.controlType,
				frequency: control.frequency,
				executor: control.executor || initiator,
				source: control.source,
				comment: control.comment
			});
		}
		for (const kri of scope.kris.slice(0, 40)) {
			const kriName = clip(kri.name, 300);
			if (!kriName) continue;
			let kriId = (await sql`
        select id from kris where lower(name) = lower(${kriName}) and archived_at is null limit 1
      `)[0]?.id ?? "";
			if (!kriId) kriId = (await saveKri(userId, {
				id: "",
				name: kriName,
				metric: kri.metric,
				frequency: kri.frequency,
				owner: kri.owner || initiator,
				source: kri.source,
				indicators: kri.indicators,
				comment: kri.comment,
				kriType: kri.kriType
			})).id;
			for (const riskId of await namedRiskIds(scope.scopeId, kri.riskName)) await linkKriToRisk(userId, {
				riskId,
				kriId,
				name: kriName,
				metric: kri.metric,
				kriType: kri.kriType,
				frequency: kri.frequency,
				owner: kri.owner || initiator,
				source: kri.source,
				indicators: kri.indicators,
				comment: kri.comment
			});
		}
	}
	const assessmentId = await nextId(sql, "SESS");
	await sql`
    insert into assessments (id, initiator, direction, unit, process_id, created_by, author_label)
    values (${assessmentId}, ${initiator}, ${direction}, ${unit}, ${processId}, ${actor.id}, ${actor.label})
  `;
	await audit(sql, actor, "assessment", assessmentId, "create", `Самооценка «${initiator}» сохранена`);
	await sql`delete from work_drafts where user_id = ${userId} and kind = 'assessment'`;
	return {
		processId,
		riskIds,
		assessmentId
	};
}
async function importProcesses(userId, rows) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	let created = 0;
	let reused = 0;
	let systems = 0;
	for (const row of rows.slice(0, 500)) {
		const name = clip(row.name, 300);
		if (!name) continue;
		const direction = clip(row.direction, 200);
		const unit = clip(row.unit, 200);
		const comment = clip(row.comment, 4e3);
		let processId = (await sql`select id from processes where lower(name) = lower(${name}) limit 1`)[0]?.id ?? "";
		if (!processId) {
			processId = (await saveProcess(userId, {
				id: "",
				name,
				description: "",
				owner: "",
				direction,
				isPd: "Нет",
				isTp: "Не связан",
				comment,
				units: unit ? [unit] : []
			})).id;
			created += 1;
		} else {
			reused += 1;
			if (unit) {
				await ensureDict(sql, "unit", unit);
				await sql`
          insert into process_units (unit_name, process_id) values (${unit}, ${processId})
          on conflict do nothing
        `;
			}
			if (direction) await sql`
          update processes set direction = case when direction = '' then ${direction} else direction end, updated_at = now()
          where id = ${processId}
        `;
		}
		const software = clip(row.software, 2e3).split(/[,;]/).map((s) => s.trim()).filter(Boolean);
		for (const soft of software) {
			await sql`
        insert into it_links (it_id, process_id, subprocess_id) values (${await findOrCreateNamed(sql, actor, "it_systems", "IT", soft)}, ${processId}, '')
        on conflict do nothing
      `;
			systems += 1;
		}
	}
	await audit(sql, actor, "import", "batch", "import", `Импорт: новых ${created}, уже были ${reused}`);
	return {
		created,
		reused,
		systems
	};
}
function cell(value) {
	if (value === null || value === void 0) return "";
	return String(value);
}
function plain(value) {
	const v = value.trim();
	if (!v || v.startsWith("#")) return "";
	return v;
}
function opt(value) {
	return plain(value) || void 0;
}
var SYSTEM_HINTS = [
	"Каталог доменных записей",
	"Система резервного копирования",
	"Расчетная платформа",
	"Расчетная система",
	"Клиент-банк",
	"DLP"
];
function systemName(explicit, source) {
	const named = plain(explicit);
	if (named) return named.slice(0, 200);
	const text = source.toLowerCase();
	return SYSTEM_HINTS.find((hint) => text.includes(hint.toLowerCase())) ?? "";
}
async function fetchReports(userId) {
	const sql = await sqlClient();
	const access = await fetchEffectiveAccess(userId);
	const canSee = key => access.isAdmin || Boolean(access.allows[key]);
	if (!access.assigned || !canSee("view.reports")) throw exchangeError(403, "Для вашей роли отчёты недоступны");
	const processesVisible = canSee("view.processes");
	const risksVisible = canSee("view.risks");
	const controlsVisible = canSee("view.controls");
	const indicatorsVisible = canSee("view.kri");
	const assetsVisible = canSee("view.assets");
	const riskProcessVisible = risksVisible && processesVisible;
	const mapRows = (processesVisible ? await sql`
    select p.id, p.name, p.owner, s.id as "subId", s.name as "subName"
    from processes p
    left join subprocesses s on s.parent_id = p.id and s.archived_at is null
    where p.archived_at is null
    order by p.name, s.name
  ` : []).map((r) => [
		r.id,
		r.name,
		r.owner,
		r.subId ?? "—",
		r.subName ?? "—"
	]);
	const matrix = risksVisible ? await sql`
    select r.id, r.name, r.level_before as before, r.level_after as after,
      (select string_agg(c.name || ': ' || c.description, E'\n' order by c.name)
       from control_links l join controls c on c.id = l.control_id
       where ${controlsVisible} and l.risk_id = r.id and c.archived_at is null) as controls,
      (select string_agg(distinct c.control_type, ', ' order by c.control_type)
       from control_links l join controls c on c.id = l.control_id
       where ${controlsVisible} and l.risk_id = r.id and c.archived_at is null) as types,
      (select string_agg(k.name || ': ' || k.metric, E'\n' order by k.name)
       from kri_links l join kris k on k.id = l.kri_id
       where ${indicatorsVisible} and l.risk_id = r.id and k.archived_at is null) as kris
    from risks r
    where r.archived_at is null
    order by r.name
  ` : [];
	const infra = processesVisible && assetsVisible ? await sql`
    select case when s.name is null or s.name = '' then p.name else p.name || ' › ' || s.name end as process,
           'ИТ-система' as kind, i.name, i.owner, i.comment
    from it_links l
    join it_systems i on i.id = l.it_id
    join processes p on p.id = l.process_id
    left join subprocesses s on s.id = l.subprocess_id and s.archived_at is null
    where p.archived_at is null and i.archived_at is null and (l.subprocess_id = '' or s.id is not null)
    union all
    select case when s.name is null or s.name = '' then p.name else p.name || ' › ' || s.name end,
           'Аутсорс', o.name, o.owner, o.comment
    from os_links l
    join outsource o on o.id = l.os_id
    join processes p on p.id = l.process_id
    left join subprocesses s on s.id = l.subprocess_id and s.archived_at is null
    where p.archived_at is null and o.archived_at is null and (l.subprocess_id = '' or s.id is not null)
    order by 1, 3
  ` : [];
	const specialParts = await sql`
    select 'Процесс' as kind, id, name, is_pd as pd, is_tp as tp, owner from processes
      where ${processesVisible} and archived_at is null and (is_pd = 'Да' or (is_tp <> '' and is_tp <> 'Не связан'))
    union all
    select 'Подпроцесс', s.id, s.name, s.is_pd, s.is_tp, s.owner
      from subprocesses s join processes p on p.id = s.parent_id and p.archived_at is null
      where ${processesVisible} and s.archived_at is null and (s.is_pd = 'Да' or (s.is_tp <> '' and s.is_tp <> 'Не связан'))
    union all
    select 'ИТ-система', id, name, is_pd, is_tp, owner from it_systems
      where ${assetsVisible} and archived_at is null and (is_pd = 'Да' or (is_tp <> '' and is_tp <> 'Не связан'))
    union all
    select 'Аутсорс', id, name, is_pd, is_tp, owner from outsource
      where ${assetsVisible} and archived_at is null and (is_pd = 'Да' or (is_tp <> '' and is_tp <> 'Не связан'))
    order by 1, 3
  `;
	const orphans = await sql`
    select 'Риск без процесса' as kind, id, name from risks r
      where ${riskProcessVisible} and r.archived_at is null and not exists (
        select 1 from risk_links l join processes p on p.id = l.process_id and p.archived_at is null where l.risk_id = r.id)
    union all
    select 'Контроль без риска', id, name from controls c
      where ${controlsVisible && risksVisible} and c.archived_at is null and not exists (
        select 1 from control_links l join risks r on r.id = l.risk_id and r.archived_at is null where l.control_id = c.id)
    union all
    select 'Индикатор без риска', id, name from kris k
      where ${indicatorsVisible && risksVisible} and k.archived_at is null and not exists (
        select 1 from kri_links l join risks r on r.id = l.risk_id and r.archived_at is null where l.kri_id = k.id)
    union all
    select 'ИТ без процесса', id, name from it_systems i
      where ${assetsVisible && processesVisible} and i.archived_at is null and not exists (
        select 1 from it_links l join processes p on p.id = l.process_id and p.archived_at is null where l.it_id = i.id)
    union all
    select 'Аутсорс без процесса', id, name from outsource o
      where ${assetsVisible && processesVisible} and o.archived_at is null and not exists (
        select 1 from os_links l join processes p on p.id = l.process_id and p.archived_at is null where l.os_id = o.id)
    union all
    select 'Процесс без подразделения', id, name from processes p
      where ${processesVisible} and p.archived_at is null and not exists (select 1 from process_units u where u.process_id = p.id)
    order by 1, 3
  `;
	const controls = controlsVisible ? await sql`
    select c.id, c.name, c.description, c.control_type as "controlType", c.frequency, c.executor, c.source,
      (select string_agg(r.name, E'\n' order by r.name) from control_links l join risks r on r.id = l.risk_id
       where ${risksVisible} and l.control_id = c.id and r.archived_at is null) as risks,
      (select string_agg(distinct p.name, E'\n' order by p.name)
         from control_links l join risk_links rl on rl.risk_id = l.risk_id join processes p on p.id = rl.process_id
         join risks r on r.id = l.risk_id and r.archived_at is null
         where ${riskProcessVisible} and l.control_id = c.id and p.archived_at is null) as processes
    from controls c where c.archived_at is null order by c.name
  ` : [];
	const kpis = indicatorsVisible ? await sql`
    select k.id, k.name, k.metric, k.kri_type as "kriType", k.frequency, k.owner, k.indicators,
      (select string_agg(r.name, E'\n' order by r.name) from kri_links l join risks r on r.id = l.risk_id
       where ${risksVisible} and l.kri_id = k.id and r.archived_at is null) as risks,
      (select string_agg(distinct p.name, E'\n' order by p.name)
         from kri_links l join risk_links rl on rl.risk_id = l.risk_id join processes p on p.id = rl.process_id
         join risks r on r.id = l.risk_id and r.archived_at is null
         where ${riskProcessVisible} and l.kri_id = k.id and p.archived_at is null) as processes
    from kris k where k.archived_at is null order by k.name
  ` : [];
	const none = (value, empty) => value && value.trim() ? value : empty;
	const related = (visible, value, empty) => visible ? none(value, empty) : "Раздел недоступен";
	return [
		{
			id: "map",
			title: "Карта процессов",
			columns: [
				"ID процесса",
				"Процесс",
				"Владелец",
				"ID подпроцесса",
				"Подпроцесс"
			],
			rows: mapRows.map((r) => r.map(cell))
		},
		{
			id: "matrix",
			title: "Матрица рисков",
			columns: [
				"ID",
				"Риск",
				"Уровень до",
				"Уровень после",
				"Контроли",
				"Тип контроля",
				"Индикаторы"
			],
			rows: matrix.map((r) => [
				r.id,
				r.name,
				r.before,
				r.after,
				related(controlsVisible, r.controls, "Нет контролей"),
				r.types ?? "",
				related(indicatorsVisible, r.kris, "Нет индикаторов")
			])
		},
		{
			id: "infra",
			title: "Инфраструктура",
			columns: [
				"Процесс",
				"Тип",
				"Наименование",
				"Владелец",
				"Комментарий"
			],
			rows: infra.map((r) => [
				r.process,
				r.kind,
				r.name,
				r.owner,
				r.comment
			])
		},
		{
			id: "special",
			title: "Персональные данные и технологические процессы",
			columns: [
				"Тип",
				"ID",
				"Наименование",
				"ПДн",
				"Технологический процесс",
				"Владелец"
			],
			rows: specialParts.map((r) => [
				r.kind,
				r.id,
				r.name,
				r.pd,
				r.tp,
				r.owner
			])
		},
		{
			id: "orphans",
			title: "Целостность связей",
			columns: [
				"Замечание",
				"ID",
				"Наименование"
			],
			rows: orphans.map((r) => [
				r.kind,
				r.id,
				r.name
			])
		},
		{
			id: "controls",
			title: "Реестр контролей",
			columns: [
				"ID",
				"Контроль",
				"Описание",
				"Тип",
				"Частота",
				"Исполнитель",
				"Источник",
				"Риски",
				"Процессы"
			],
			rows: controls.map((r) => [
				r.id,
				r.name,
				r.description,
				r.controlType,
				r.frequency,
				r.executor,
				r.source,
				related(risksVisible, r.risks, "Нет привязки"),
				related(riskProcessVisible, r.processes, "Нет привязки")
			])
		},
		{
			id: "kpi",
			title: "Реестр индикаторов",
			columns: [
				"ID",
				"Индикатор",
				"Метрика",
				"Тип",
				"Частота",
				"Владелец",
				"Пороги",
				"Риски",
				"Процессы"
			],
			rows: kpis.map((r) => [
				r.id,
				r.name,
				r.metric,
				r.kriType,
				r.frequency,
				r.owner,
				r.indicators,
				related(risksVisible, r.risks, "Нет привязки"),
				related(riskProcessVisible, r.processes, "Нет привязки")
			])
		}
	];
}
var RENAMES = {
	employee: [
		["processes", "owner"],
		["subprocesses", "owner"],
		["risks", "owner"],
		["controls", "executor"],
		["kris", "owner"],
		["it_systems", "owner"],
		["outsource", "owner"],
		["org_links", "employee"],
		["assessments", "initiator"]
	],
	unit: [
		["process_units", "unit_name"],
		["org_links", "unit"],
		["assessments", "unit"]
	],
	direction: [["processes", "direction"], ["assessments", "direction"]],
	level: [["risks", "level_before"], ["risks", "level_after"]],
	status: [["risks", "status"]],
	pd: [
		["processes", "is_pd"],
		["subprocesses", "is_pd"],
		["it_systems", "is_pd"],
		["outsource", "is_pd"]
	],
	tp: [
		["processes", "is_tp"],
		["subprocesses", "is_tp"],
		["it_systems", "is_tp"],
		["outsource", "is_tp"]
	],
	risk_type: [["risks", "risk_type"]],
	control_type: [["controls", "control_type"]],
	kri_type: [["kris", "kri_type"]],
	frequency: [["controls", "frequency"], ["kris", "frequency"]]
};
async function identityOf(sql, userId) {
	const [row] = await sql`
    select name, email, "emailVerified" from "user" where id = ${userId} limit 1
  `;
	return {
		email: (row?.email || "").trim().toLowerCase(),
		emailVerified: row?.emailVerified === true,
		label: row?.name || row?.email || "Коллега"
	};
}

async function fetchAccess(userId) {
	return loadAccess(userId, true);
}

export async function fetchEffectiveAccess(userId) {
	return loadAccess(userId, false);
}

async function loadAccess(userId, includeDirectory) {
	if (registryDemoEnabled()) {
		const assigned = userId === registryDemoUserId;
		const allows = Object.fromEntries(GRANT_KEYS.map(({ key }) => [key, assigned && key.startsWith("view.")]));
		allows["demo.input"] = assigned;
		return {
			isAdmin: false, assigned, role: "eio" as const, allows, profiles: [],
			roleTitle: assigned ? "Демо НФО" : "Роль не назначена",
			email: "", label: assigned ? "Демо НФО" : "",
			admins: [], members: [], grants: [], expertHolders: [],
		};
	}
	const sql = await sqlClient();
	const who = await identityOf(sql, userId);
	if (who.emailVerified && who.email) {
		const pendingId = `email:${who.email}`;
		await sql`
      update app_admins set user_id = ${userId}, label = ${who.label}
      where user_id = ${pendingId}
        and not exists (select 1 from app_admins where user_id = ${userId})
    `;
		await sql`
      update app_roles set user_id = ${userId}, label = ${who.label}
      where user_id = ${pendingId}
        and not exists (select 1 from app_roles where user_id = ${userId})
    `;
		await sql`
      update expert_profiles pending set user_id = ${userId}, label = ${who.label}
      where pending.user_id = ${pendingId}
        and not exists (
          select 1 from expert_profiles current_profile
          where current_profile.user_id = ${userId} and current_profile.kind = pending.kind
        )
    `;
	}
	const [[admin], [member], profileRows] = await Promise.all([
		sql`select user_id from app_admins where user_id = ${userId}`,
		sql`select role from app_roles where user_id = ${userId}`,
		sql`select kind from expert_profiles where user_id = ${userId}`,
	]);
	const isAdmin = Boolean(admin);
	const assignedRole = member && isAppRole(member.role) ? member.role : null;
	const role = assignedRole ?? "owner";
	const profiles = [...new Set(profileRows.map((row) => row.kind).filter((kind) => kind === "it" || kind === "is"))];
	const assigned = isAdmin || Boolean(assignedRole) || profiles.length > 0;
	const canSeeHolders = isAdmin || profiles.length > 0 || role === "sur" || role === "sur_head" || role === "eio";
	const canListAssignments = includeDirectory && isAdmin;
	const grantRows = canListAssignments
		? await sql`select role, key, allowed from role_grants`
		: assignedRole ? await sql`select role, key, allowed from role_grants where role = ${role}` : [];
	const defaults = defaultGrantRows();
	const grantsByKey = new Map(defaults.map((row) => [`${row.role}:${row.key}`, row]));
	for (const row of grantRows) {
		if (isAppRole(row.role)) {
			const allowed = isRoleGrantConfigurable(row.role, row.key) && row.allowed;
			grantsByKey.set(`${row.role}:${row.key}`, { ...row, allowed });
		}
	}
	const allows: Record<string, boolean> = {};
	for (const row of defaults) {
		if (row.role === role) {
			allows[row.key] = isAdmin || (Boolean(assignedRole) && grantsByKey.get(`${role}:${row.key}`).allowed);
		}
	}
	allows["view.expertise"] = canSeeHolders;
	if (!includeDirectory) return { isAdmin, assigned, role, allows, profiles };

	const [admins, members, holderRows] = await Promise.all([
		canListAssignments ? sql`select user_id as "userId", email, label from app_admins order by label` : [],
		canListAssignments ? sql`select user_id as "userId", email, label, role from app_roles order by label` : [],
		canSeeHolders ? sql`
      select user_id as "userId", email, label, kind from expert_profiles
      where ${isAdmin} or user_id not like 'email:%'
      order by kind, label
    ` : [],
	]);
	const grants = canListAssignments
		? [...grantsByKey.values()].sort((a, b) => a.role.localeCompare(b.role) || a.key.localeCompare(b.key))
		: [];
	const expertHolders = holderRows.filter((row) => (row.kind === "it" || row.kind === "is") && (isAdmin || role === "sur" || role === "sur_head" || role === "eio" || profiles.includes(row.kind)));
	return {
		isAdmin,
		assigned,
		role,
		roleTitle: isAdmin ? "Администратор" : assignedRole ? roleTitle(role) : "Роль не назначена",
		email: who.email,
		label: who.label,
		admins,
		members: members.filter((item) => isAppRole(item.role)),
		grants,
		allows,
		profiles,
		expertHolders
	};
}
async function requireAdmin(sql, userId) {
	const access = await fetchEffectiveAccess(userId);
	if (!access.isAdmin) throw new Error("Справочники изменяет администрация");
	return access;
}
async function renameDictionary(userId, kind, from, to) {
	const sql = await sqlClient();
	const k = clip(kind, 40);
	await requireDictEditor(sql, userId, k);
	const prev = clip(from, 300);
	const next = clip(to, 300);
	if (!k || !prev || !next || prev === next) return;
	await sql`update dictionaries set value = ${next} where kind = ${k} and value = ${prev}`;
	await sql`
    insert into dictionaries (kind, value) values (${k}, ${next})
    on conflict (kind, value) do nothing
  `;
	for (const [table, column] of RENAMES[k] ?? []) await sql.query(`update ${table} set ${column} = $1 where ${column} = $2`, [next, prev]);
}
async function addAdmin(userId, email) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const e = clip(email, 200).toLowerCase();
	if (!e.includes("@")) throw new Error("Укажите почту коллеги");
	const found = await sql`
    select id, name from "user" where lower(email) = ${e} and "emailVerified" limit 1
  `;
	const id = found[0]?.id || `email:${e}`;
	const label = found[0]?.name || e;
	await sql`
    insert into app_admins (user_id, email, label) values (${id}, ${e}, ${label})
    on conflict (user_id) do update set email = ${e}, label = ${label}
  `;
}
async function removeAdmin(userId, targetId) {
	await withRegistryTransaction(async (sql) => {
		await sql`lock table app_admins in share row exclusive mode`;
		await requireAdmin(sql, userId);
		const id = clip(targetId, 200);
		if (!id.startsWith("email:")) {
			const [other] = await sql`
        select a.user_id from app_admins a join "user" u on u.id = a.user_id
        where a.user_id <> ${id} limit 1
      `;
			if (!other) throw new Error("Нельзя убрать последнего администратора");
		}
		await sql`delete from app_admins where user_id = ${id}`;
	});
}
async function fetchDraft(userId) {
	const rows = await (await sqlClient())`
    select payload, updated_at::text as "updatedAt" from work_drafts
    where user_id = ${userId} and kind = 'assessment'
  `;
	if (!rows[0]) return null;
	try {
		return {
			draft: normalizeDraft(JSON.parse(rows[0].payload)),
			updatedAt: rows[0].updatedAt
		};
	} catch {
		return null;
	}
}
async function saveDraft(userId, draft) {
	const sql = await sqlClient();
	await actorOf(sql, userId, "act.assess");
	const payload = JSON.stringify(normalizeDraft(draft)).slice(0, 2e5);
	return { updatedAt: (await sql`
    insert into work_drafts (user_id, kind, payload, updated_at)
    values (${userId}, 'assessment', ${payload}, now())
    on conflict (user_id, kind) do update set payload = ${payload}, updated_at = now()
    returning updated_at::text as "updatedAt"
  `)[0]?.updatedAt ?? (/* @__PURE__ */ new Date()).toISOString() };
}
async function fetchAi(processId = "", userId = "") {
	const sql = await sqlClient();
	const filter = clip(processId, 40);
	const access = userId ? await fetchEffectiveAccess(userId) : null;
	const processesVisible = !access || access.isAdmin || access.allows["view.processes"];
	return sql`
    select a.id, a.name, a.goal, case when ${processesVisible} then a.process_id else '' end as "processId", coalesce(p.name, '') as "processName",
           a.author_label as "authorLabel", a.updated_at::text as "updatedAt"
    from ai_uses a
    left join processes p on ${processesVisible} and p.id = a.process_id
    where (${filter} = '' or (${processesVisible} and a.process_id = ${filter}))
      and a.archived_at is null
    order by a.name
  `;
}
async function saveAi(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId);
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите название");
	const goal = clip(input.goal, 2e3);
	const processId = clip(input.processId, 40);
	let id = clip(input.id, 40);
	if (!id) {
		id = await nextId(sql, "AI");
		await sql`
      insert into ai_uses (id, name, goal, process_id, author_label, created_by, updated_by)
      values (${id}, ${name}, ${goal}, ${processId}, ${actor.label}, ${actor.id}, ${actor.id})
    `;
	} else if (!(await sql`
      update ai_uses set name = ${name}, goal = ${goal}, process_id = ${processId}, updated_by = ${actor.id}, updated_at = now()
      where id = ${id} returning id
    `)[0]) await sql`
        insert into ai_uses (id, name, goal, process_id, author_label, created_by, updated_by)
        values (${id}, ${name}, ${goal}, ${processId}, ${actor.label}, ${actor.id}, ${actor.id})
      `;
	await audit(sql, actor, "ai", id, "save", `ИИ «${name}»`);
	return { id };
}
async function deleteAi(userId, id) {
	await purgeEntity(userId, "ai", id);
}
async function asFile(grids, base) {
	// Книга XLSX собирается в JS (без Python); при сбое отдаём ту же таблицу в CSV.
	try {
		const { writeWorkbook } = await import("@/lib/registry/xlsx");
		return {
			filename: `${base}.xlsx`,
			mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			contentBase64: writeWorkbook(grids).toString("base64")
		};
	} catch {
		return {
			filename: `${base}.csv`,
			mime: "text/csv;charset=utf-8",
			contentBase64: Buffer.from(`\uFEFF${gridsToCsv(grids)}`, "utf8").toString("base64")
		};
	}
}
/** Книга из листов для модулей `audit/*`: XLSX, при сбое — CSV. */
async function workbookFile(grids, base) {
	return asFile(grids, base);
}
/** Листы книги как строки-объекты по заголовкам: XLSX разбирается в JS, иначе CSV. */
async function readWorkbook(filename, contentBase64) {
	if (typeof contentBase64 !== "string" || contentBase64.length > 14_000_000) throw new Error("Файл больше 10 МБ");
	if (String(filename).toLowerCase().endsWith(".xlsx")) {
		const { readWorkbook: parseXlsx } = await import("@/lib/registry/xlsx");
		try {
			return parseXlsx(Buffer.from(contentBase64, "base64"));
		} catch {
			throw new Error("Не удалось прочитать книгу. Сохраните файл как CSV (разделитель — точка с запятой) и загрузите снова.");
		}
	}
	return parseCsvWorkbook(Buffer.from(contentBase64, "base64").toString("utf8"));
}
async function buildTemplateFile() {
	return asFile(templateGrids(), "шаблон-реестра");
}
async function findProcessId(sql, token) {
	const value = clip(token, 300);
	if (!value) return "";
	const byId = await sql`select id from processes where id = ${value} limit 1`;
	if (byId[0]) return byId[0].id;
	const byRef = await sql`select id from processes where lower(ref_code) = lower(${value}) and ref_code <> '' limit 1`;
	if (byRef[0]) return byRef[0].id;
	return (await sql`select id from processes where lower(name) = lower(${value}) limit 1`)[0]?.id ?? "";
}
async function ensureProcessId(userId, token, matches) {
	// Пропуск в пакете проверяем повторно: предыдущая строка могла создать процесс.
	const found = matches.get(token) || await findProcessId(await sqlClient(), token);
	if (found || !clip(token, 300)) return found;
	return (await saveProcess(userId, {
		id: "",
		name: clip(token, 300),
		description: "",
		owner: "",
		direction: "",
		isPd: "Нет",
		isTp: "Не связан",
		comment: "",
		units: [],
		markAssessed: false
	})).id;
}
async function buildRegistryFile(userId) {
	const sql = await sqlClient();
	await actorOf(sql, userId, "view.exchange");
	const processes = await sql`
    select p.id, p.ref_code as "refCode", p.name, p.description, p.owner, p.is_pd as "isPd", p.is_tp as "isTp", p.comment, p.direction,
           coalesce((select string_agg(u.unit_name, ', ' order by u.unit_name) from process_units u where u.process_id = p.id), '') as units
    from processes p order by p.name
  `;
	const subs = await sql`
    select s.id, s.ref_code as "refCode", s.parent_id as "parentId", p.name as "parentName", s.name, s.description, s.owner,
           s.is_pd as "isPd", s.is_tp as "isTp", s.comment
    from subprocesses s join processes p on p.id = s.parent_id order by p.name, s.name
  `;
	const risks = await sql`
    select r.id, r.ref_code as "refCode", r.name, r.description, r.owner, r.level_before as "levelBefore", r.level_after as "levelAfter",
           r.comment, r.risk_type as "riskType", r.status,
           coalesce(p.name, '') as "processName", coalesce(s.name, '') as "subName",
           r.unit, r.scope, r.causes, r.event_text as "eventText", r.consequences, r.source, r.basis, r.next_review as "nextReview"
    from risks r
    left join risk_links l on l.risk_id = r.id
    left join processes p on p.id = l.process_id
    left join subprocesses s on s.id = l.subprocess_id
    order by r.name
  `;
	const controls = await sql`
    select c.id, c.ref_code as "refCode", c.name, c.description, c.frequency, c.executor, c.source, c.comment, c.control_type as "controlType",
           coalesce(r.name, '') as "riskName",
           c.goal, c.procedure_text as "procedureText", c.coverage, c.owner, c.reviewer, c.action_kind as "actionKind",
           c.automation, c.trigger_text as "triggerText", c.exception_rule as "exceptionRule", c.evidence,
           c.evidence_place as "evidencePlace", c.deviation_action as "deviationAction", c.impl_status as "implStatus",
           c.basis,
           coalesce((
             select string_agg(i.name, ', ' order by i.name)
             from control_it_links il join it_systems i on i.id = il.it_id
             where il.control_id = c.id
           ), '') as systems
    from controls c
    left join control_links l on l.control_id = c.id
    left join risks r on r.id = l.risk_id
    order by c.name
  `;
	const kris = await sql`
    select k.id, k.ref_code as "refCode", k.name, k.metric, k.frequency, k.owner, k.source, k.indicators, k.comment, k.kri_type as "kriType",
           coalesce(r.name, '') as "riskName"
    from kris k
    left join kri_links l on l.kri_id = k.id
    left join risks r on r.id = l.risk_id
    order by k.name
  `;
	const it = await sql`
    select i.id, i.ref_code as "refCode", i.name, i.description, i.owner, i.is_pd as "isPd", i.is_tp as "isTp", i.comment,
           coalesce(p.name, '') as "processName", coalesce(s.name, '') as "subName"
    from it_systems i
    left join it_links l on l.it_id = i.id
    left join processes p on p.id = l.process_id
    left join subprocesses s on s.id = l.subprocess_id
    order by i.name
  `;
	const os = await sql`
    select o.id, o.ref_code as "refCode", o.name, o.description, o.owner, o.is_pd as "isPd", o.is_tp as "isTp", o.comment,
           coalesce(p.name, '') as "processName", coalesce(s.name, '') as "subName"
    from outsource o
    left join os_links l on l.os_id = o.id
    left join processes p on p.id = l.process_id
    left join subprocesses s on s.id = l.subprocess_id
    order by o.name
  `;
	const ai = await sql`
    select a.id, a.ref_code as "refCode", a.name, a.goal, coalesce(p.name, '') as "processName"
    from ai_uses a left join processes p on p.id = a.process_id order by a.name
  `;
	const dictionaries = await sql`select kind, value from dictionaries order by kind, value`;
	const org = await sql`select employee, unit from org_links order by employee`;
	const sessions = await sql`
    select id, initiator, direction, unit, created_at::text as "createdAt" from assessments order by created_at
  `;
	const spec = Object.fromEntries(SHEETS.map((sheet) => [sheet.name, sheet.columns]));
	return asFile([
		{
			name: "Процессы",
			columns: spec["Процессы"] ?? [],
			rows: processes.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.description,
				r.owner,
				r.isPd,
				r.isTp,
				r.comment,
				r.direction,
				r.units
			])
		},
		{
			name: "Подпроцессы",
			columns: spec["Подпроцессы"] ?? [],
			rows: subs.map((r) => [
				r.id,
				r.refCode,
				r.parentId,
				r.parentName,
				r.name,
				r.description,
				r.owner,
				r.isPd,
				r.isTp,
				r.comment
			])
		},
		{
			name: "Риски",
			columns: spec["Риски"] ?? [],
			rows: risks.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.description,
				r.owner,
				r.levelBefore,
				r.levelAfter,
				r.comment,
				r.riskType,
				r.status,
				r.processName,
				r.subName,
				r.unit,
				r.scope,
				r.causes,
				r.eventText,
				r.consequences,
				r.source,
				r.basis,
				r.nextReview
			])
		},
		{
			name: "Контроли",
			columns: spec["Контроли"] ?? [],
			rows: controls.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.description,
				r.frequency,
				r.executor,
				r.source,
				r.comment,
				r.controlType,
				r.riskName,
				r.goal,
				r.procedureText,
				r.coverage,
				r.owner,
				r.reviewer,
				r.actionKind,
				r.automation,
				r.triggerText,
				r.exceptionRule,
				r.evidence,
				r.evidencePlace,
				r.deviationAction,
				r.implStatus,
				r.basis,
				r.systems
			])
		},
		{
			name: "Индикаторы",
			columns: spec["Индикаторы"] ?? [],
			rows: kris.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.metric,
				r.frequency,
				r.owner,
				r.source,
				r.indicators,
				r.comment,
				r.kriType,
				r.riskName
			])
		},
		{
			name: "ИТ",
			columns: spec["ИТ"] ?? [],
			rows: it.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.description,
				r.owner,
				r.isPd,
				r.isTp,
				r.comment,
				r.processName,
				r.subName
			])
		},
		{
			name: "Аутсорс",
			columns: spec["Аутсорс"] ?? [],
			rows: os.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.description,
				r.owner,
				r.isPd,
				r.isTp,
				r.comment,
				r.processName,
				r.subName
			])
		},
		{
			name: "ИИ",
			columns: spec["ИИ"] ?? [],
			rows: ai.map((r) => [
				r.id,
				r.refCode,
				r.name,
				r.goal,
				r.processName
			])
		},
		{
			name: "Справочники",
			columns: spec["Справочники"] ?? [],
			rows: dictionaries.map((r) => [DICT_LABELS[r.kind] ?? r.kind, r.value])
		},
		{
			name: "Оргструктура",
			columns: spec["Оргструктура"] ?? [],
			rows: org.map((r) => [r.employee, r.unit])
		},
		{
			name: "Сессии",
			columns: spec["Сессии"] ?? [],
			rows: sessions.map((r) => [
				r.id,
				r.initiator,
				r.direction,
				r.unit,
				r.createdAt.slice(0, 10)
			])
		}
	], "реестр");
}
async function mergeNamed(userId, table, idToken, name) {
	const sql = await sqlClient();
	const token = clip(idToken, 80);
	if (token && token !== "(пример)") {
		const byId = await sql.query(`select id from ${table} where id = $1 limit 1`, [token]);
		if (byId[0]) return byId[0].id;
		const byRef = await sql.query(`select id from ${table} where lower(ref_code) = lower($1) and ref_code <> '' limit 1`, [token]);
		if (byRef[0]) return byRef[0].id;
	}
	if (!name) return "";
	return (await sql.query(`select id from ${table} where lower(name) = lower($1) limit 1`, [name]))[0]?.id ?? "";
}
function linkCodeOf(row) {
	const named = sheetCell(row, "Код связи");
	if (named && named !== "(пример)") return named.slice(0, 80);
	const id = sheetCell(row, "ID", "Код");
	if (!id || id === "(пример)" || /^[A-Z]{2,6}-\d+$/.test(id)) return "";
	return id.slice(0, 80);
}
function systemIdOf(row) {
	const id = sheetCell(row, "ID");
	return id && /^[A-Z]{2,6}-\d+$/.test(id) ? id : "";
}
async function rememberLink(sql, table, id, code) {
	const value = clip(code, 80);
	if (!id || !value) return;
	await sql.query(`update ${table} set ref_code = $1 where id = $2 and (ref_code = '' or lower(ref_code) = lower($1))`, [value, id]);
}
function given(row, ...keys) {
	const hit = columnValue(row, ...keys);
	return hit.seen ? hit.value : void 0;
}
// Вызываем после листов, которые могут создать или переименовать цели ссылок.
async function matchWorkbookLinks(sql, table, values, useProcessLookup = false) {
	const keys = [...new Set(values.filter(Boolean))];
	if (!keys.length) return new Map();
	// Поиск процесса использует одно нормализованное значение для всех полей.
	// Остальные ссылки повторяют правила mergeNamed.
	const tokens = keys.map(value => !useProcessLookup && value === "(пример)" ? "" : clip(value, useProcessLookup ? 300 : 80));
	const names = useProcessLookup ? tokens : keys;
	const rows = await sql.query(`
    select input.value, coalesce(by_id.id, by_ref.id, by_name.id, '') as id
    from unnest($1::text[], $2::text[], $3::text[]) as input(value, token, name)
    left join lateral (select id from ${table}
      where input.token <> '' and id = input.token limit 1) by_id on true
    left join lateral (select id from ${table}
      where by_id.id is null and input.token <> '' and ref_code <> ''
        and lower(ref_code) = lower(input.token) limit 1) by_ref on true
    left join lateral (select id from ${table}
      where by_id.id is null and by_ref.id is null and input.name <> '' and lower(name) = lower(input.name)
      limit 1) by_name on true
  `, [keys, tokens, names]);
	return new Map(rows.map(({ value, id }) => [value, id]));
}

async function matchWorkbookNames(sql, table, values, active = false) {
	const names = [...new Set(values.filter(Boolean))];
	if (!names.length) return new Map();
	const column = table === "recommendations" ? "title" : "name";
	const matches = await sql.query(`
    select input.name, min(entity.id) as id
    from unnest($1::text[]) as input(name)
    join ${table} entity on lower(entity.${column}) = lower(input.name)
      ${active ? "and entity.archived_at is null" : ""}
    group by input.name
    having count(*) = 1
  `, [names]);
	return new Map(matches.map(({ name, id }) => [name, id]));
}

const workbookName = row => sheetCell(row, "Название");
const workbookId = row => sheetCell(row, "ID") || sheetCell(row, "Код связи");

async function matchWorkbookIdentityNames(sql, table, rows, nameOf = workbookName, idOf = workbookId, active = false) {
	// Явный идентификатор может переименовать карточку. Длинные названия
	// обрезаются при сохранении. В этих случаях учитываем порядок строк.
	if (rows.some(idOf)) return new Map();
	const names = rows.map(nameOf);
	if (names.some(name => name.length > 300)) return new Map();
	return matchWorkbookNames(sql, table, names, active);
}

async function matchWorkbookProcessNames(sql, rows, nameOf, idOf) {
	const names = [...new Set(rows.map(nameOf).filter(Boolean))];
	if (!names.length) return new Map();
	const matches = await matchWorkbookIdentityNames(sql, "processes", rows, nameOf, idOf);
	// Только существующие записи с тем же названием. Новая или переименованная
	// карточка могла бы перехватить поиск по ID или коду в следующей строке.
	if (matches.size !== names.length) return new Map();
	const byToken = await matchWorkbookLinks(sql, "processes", names, true);
	return names.every(name => matches.get(name) === byToken.get(name)) ? matches : new Map();
}

const workbookSubprocessKey = (parentId, name) => JSON.stringify([parentId, name]);

async function matchWorkbookSubprocesses(sql, rows, processIds, processTokenOf, subNameOf) {
	const pairs = new Map();
	for (const row of rows) {
		const parentId = processIds.get(processTokenOf(row));
		const name = subNameOf(row);
		if (parentId && name) pairs.set(workbookSubprocessKey(parentId, name), { parentId, name });
	}
	if (!pairs.size) return new Map();
	const keys = [...pairs.values()];
	const matches = await sql.query(`
    select input.parent_id as "parentId", input.name, found.id
    from unnest($1::text[], $2::text[]) as input(parent_id, name)
    join lateral (select id from subprocesses
      where parent_id = input.parent_id and lower(name) = lower(input.name) limit 1) found on true
  `, [keys.map(key => key.parentId), keys.map(key => key.name)]);
	return new Map(matches.map(({ parentId, name, id }) => [workbookSubprocessKey(parentId, name), id]));
}

async function findWorkbookSubprocessId(sql, matches, processId, name) {
	// Пустой результат пакета мог измениться после сохранения предыдущей строки.
	return matches.get(workbookSubprocessKey(processId, name)) || (await sql`
    select id from subprocesses where parent_id = ${processId} and lower(name) = lower(${name}) limit 1
  `)[0]?.id || "";
}

async function importWorkbookFile(userId, filename, contentBase64) {
	const sql = await sqlClient();
	await actorOf(sql, userId, "view.exchange");
	await actorOf(sql, userId, "act.edit");
	const sheets = await readWorkbook(filename, contentBase64);
	const result = {
		processes: 0,
		subprocesses: 0,
		risks: 0,
		controls: 0,
		kris: 0,
		it: 0,
		os: 0,
		ai: 0,
		dictionaries: 0,
		org: 0,
		sessions: 0,
		recommendations: 0,
		incidents: 0,
		notes: []
	};
	const processes = (sheets["Процессы"] ?? []).slice(0, 2e3);
	const processNameOf = row => sheetCell(row, "Название", "Процесс", "Название процесса");
	const processIdOf = row => systemIdOf(row) || linkCodeOf(row) || sheetCell(row, "ID", "Код");
	const processNames = await matchWorkbookProcessNames(sql, processes, processNameOf, processIdOf);
	const softwareOf = row => sheetCell(row, "ПО").split(/[,;]/).map(item => item.trim()).filter(Boolean);
	const processSoftware = await matchWorkbookNames(sql, "it_systems", processes.flatMap(softwareOf));
	for (const row of processes) {
		if (sheetCell(row, "ID") === "(пример)") continue;
		const name = processNameOf(row);
		const idToken = processIdOf(row);
		if (!name && !idToken) continue;
		let id = await findProcessId(sql, idToken);
		if (!id && name) id = processNames.get(name) || await findProcessId(sql, name);
		const unitsCell = columnValue(row, "Подразделения", "Подразделение");
		const units = unitsCell.value.split(/[,;]/).map((item) => item.trim()).filter(Boolean);
		if (!id) {
			if (!name) continue;
			id = (await saveProcess(userId, {
				id: "",
				name,
				description: sheetCell(row, "Описание"),
				owner: sheetCell(row, "Владелец"),
				direction: sheetCell(row, "Направление"),
				isPd: sheetCell(row, "ПДн") || "Нет",
				isTp: sheetCell(row, "Технологический процесс", "ТП") || "Не связан",
				comment: sheetCell(row, "Комментарий"),
				units,
				markAssessed: false
			})).id;
		} else {
			const c = (await sql`
        select name, description, owner, direction, is_pd as "isPd", is_tp as "isTp", comment from processes where id = ${id}
      `)[0];
			if (!c) continue;
			const existing = await sql`select unit_name from process_units where process_id = ${id}`;
			await saveProcess(userId, {
				id,
				name: mergeField(row, c.name, "Название", "Процесс", "Название процесса"),
				description: mergeField(row, c.description, "Описание"),
				owner: mergeField(row, c.owner, "Владелец"),
				direction: mergeField(row, c.direction, "Направление"),
				isPd: mergeField(row, c.isPd, "ПДн") || "Нет",
				isTp: mergeField(row, c.isTp, "Технологический процесс", "ТП") || "Не связан",
				comment: mergeField(row, c.comment, "Комментарий"),
				units: unitsCell.seen ? units : existing.map((item) => item.unit_name),
				markAssessed: false
			});
		}
		await rememberLink(sql, "processes", id, linkCodeOf(row));
		for (const soft of softwareOf(row)) await sql`
        insert into it_links (it_id, process_id, subprocess_id) values (${processSoftware.get(soft) || await mergeNamed(userId, "it_systems", "", soft) || (await saveAsset(userId, {
			id: "",
			kind: "it",
			name: soft,
			description: "",
			owner: "",
			isPd: "Нет",
			isTp: "Не связан",
			comment: ""
		})).id}, ${id}, '')
        on conflict do nothing
      `;
		result.processes += 1;
	}
	const subprocesses = (sheets["Подпроцессы"] ?? []).slice(0, 2e3);
	const subprocessNames = await matchWorkbookIdentityNames(sql, "subprocesses", subprocesses, workbookName,
		row => workbookId(row) || linkCodeOf(row));
	const parentTokenOf = row => sheetCell(row, "ID процесса", "Процесс", "Код связи процесса");
	const subprocessParents = await matchWorkbookLinks(sql, "processes", subprocesses.map(parentTokenOf), true);
	for (const row of subprocesses) {
		if (sheetCell(row, "ID") === "(пример)") continue;
		const name = sheetCell(row, "Название");
		if (!name) continue;
		const parentId = await ensureProcessId(userId, parentTokenOf(row), subprocessParents);
		if (!parentId) continue;
		const rawId = sheetCell(row, "ID");
		const code = linkCodeOf(row);
		const sys = /^[A-Z]{2,6}-\d+$/.test(rawId) ? rawId : "";
		const id = subprocessNames.get(name) || await mergeNamed(userId, "subprocesses", sys || code, name);
		const current = id ? (await sql`
          select description, owner, is_pd as "isPd", is_tp as "isTp", comment from subprocesses where id = ${id}
        `)[0] : void 0;
		const saved = await saveSubprocess(userId, {
			id: id || sys,
			parentId,
			name,
			description: current ? mergeField(row, current.description || "", "Описание") : sheetCell(row, "Описание"),
			owner: current ? mergeField(row, current.owner || "", "Владелец") : sheetCell(row, "Владелец"),
			isPd: (current ? mergeField(row, current.isPd || "", "ПДн") : sheetCell(row, "ПДн")) || "Нет",
			isTp: (current ? mergeField(row, current.isTp || "", "Технологический процесс", "ТП") : sheetCell(row, "Технологический процесс", "ТП")) || "Не связан",
			comment: current ? mergeField(row, current.comment || "", "Комментарий") : sheetCell(row, "Комментарий")
		});
		await rememberLink(sql, "subprocesses", saved.id, code);
		result.subprocesses += 1;
	}
	const risks = (sheets["Риски"] ?? []).slice(0, 2e3);
	const riskNameOf = row => plain(sheetCell(row, "Название", "Наименование риска", "Наименование"));
	const riskIdOf = row => plain(sheetCell(row, "ID", "Risk_ID", "Код"));
	const riskNames = await matchWorkbookIdentityNames(sql, "risks", risks, riskNameOf, row => riskIdOf(row) || linkCodeOf(row));
	const riskProcessTokenOf = row => plain(sheetCell(row, "Процесс"));
	const riskSubNameOf = row => plain(sheetCell(row, "Подпроцесс"));
	const riskProcesses = await matchWorkbookLinks(sql, "processes", risks.map(riskProcessTokenOf), true);
	const riskSubprocesses = await matchWorkbookSubprocesses(sql, risks, riskProcesses, riskProcessTokenOf, riskSubNameOf);
	for (const row of risks) {
		if (sheetCell(row, "ID") === "(пример)") continue;
		const name = riskNameOf(row);
		if (!name) continue;
		const rawId = riskIdOf(row);
		const code = linkCodeOf(row);
		const sys = /^[A-Z]{2,6}-\d+$/.test(rawId) ? rawId : "";
		const found = riskNames.get(name) || await mergeNamed(userId, "risks", sys || code || rawId, name);
		const eventText = sheetCell(row, "Событие", "Рисковое событие");
		const saved = await saveRisk(userId, {
			id: found || sys,
			name,
			description: given(row, "Описание") ?? (eventText || void 0),
			owner: given(row, "Владелец", "Владелец риска"),
			levelBefore: given(row, "Уровень до"),
			levelAfter: given(row, "Уровень после"),
			comment: given(row, "Комментарий"),
			riskType: given(row, "Тип риска", "Категория риска"),
			status: given(row, "Статус", "Статус карточки"),
			unit: given(row, "Подразделение"),
			scope: given(row, "Периметр", "Периметр и исключения"),
			causes: given(row, "Причины"),
			eventText: opt(eventText),
			consequences: given(row, "Последствия"),
			source: given(row, "Источник", "Источник выявления"),
			basis: given(row, "Основание", "Основание и ссылка"),
			nextReview: given(row, "Следующий пересмотр")
		});
		const processToken = riskProcessTokenOf(row);
		const unit = plain(sheetCell(row, "Подразделение"));
		if (processToken) {
			const processId = await ensureProcessId(userId, processToken, riskProcesses);
			if (unit) {
				await sql`
          insert into process_units (unit_name, process_id) values (${unit}, ${processId})
          on conflict do nothing
        `;
				await ensureDict(sql, "unit", unit);
			}
			let subprocessId = "";
			const subName = riskSubNameOf(row);
			if (subName) {
				subprocessId = await findWorkbookSubprocessId(sql, riskSubprocesses, processId, subName);
				if (!subprocessId) subprocessId = (await saveSubprocess(userId, {
					id: "",
					parentId: processId,
					name: subName,
					description: "",
					owner: "",
					isPd: "Нет",
					isTp: "Не связан",
					comment: ""
				})).id;
			}
			await sql`
        insert into risk_links (risk_id, process_id, subprocess_id) values (${saved.id}, ${processId}, ${subprocessId})
        on conflict do nothing
      `;
		}
		await rememberLink(sql, "risks", saved.id, code);
		result.risks += 1;
	}
	const controls = (sheets["Контроли"] ?? []).slice(0, 2e3);
	const controlNameOf = row => plain(sheetCell(row, "Название", "Наименование контроля", "Наименование"));
	const controlIdOf = row => plain(sheetCell(row, "ID", "Control_ID", "Код"));
	const controlNames = await matchWorkbookIdentityNames(sql, "controls", controls, controlNameOf, row => controlIdOf(row) || linkCodeOf(row));
	const risksOfControl = row => plain(sheetCell(row, "Риск", "Риски")).split(/[,;]/).map(item => item.trim()).filter(Boolean);
	const sourceOfControl = row => given(row, "Источник", "Система и источник");
	const systemOfControl = row => systemName(sheetCell(row, "ИТ"), sourceOfControl(row) ?? "");
	const controlRisks = await matchWorkbookLinks(sql, "risks", controls.flatMap(risksOfControl));
	const controlSystems = await matchWorkbookNames(sql, "it_systems", controls.map(systemOfControl));
	for (const row of controls) {
		if (sheetCell(row, "ID") === "(пример)") continue;
		const name = controlNameOf(row);
		if (!name) continue;
		const rawId = controlIdOf(row);
		const code = linkCodeOf(row);
		const sys = /^[A-Z]{2,6}-\d+$/.test(rawId) ? rawId : "";
		const found = controlNames.get(name) || await mergeNamed(userId, "controls", sys || code || rawId, name);
		const goal = sheetCell(row, "Цель", "Цель контроля");
		const source = sourceOfControl(row);
		const saved = await saveControl(userId, {
			id: found || sys,
			name,
			description: given(row, "Описание") ?? (goal || void 0),
			frequency: given(row, "Периодичность"),
			executor: given(row, "Исполнитель"),
			source,
			comment: given(row, "Комментарий"),
			controlType: given(row, "Тип контроля", "Автоматизация"),
			goal: opt(goal),
			procedureText: given(row, "Порядок", "Порядок выполнения"),
			coverage: given(row, "Охват", "Охват контроля"),
			owner: given(row, "Владелец", "Владелец контроля"),
			reviewer: given(row, "Проверяющий"),
			automation: given(row, "Автоматизация"),
			actionKind: given(row, "Тип действия"),
			triggerText: given(row, "Триггер", "Триггер и срок"),
			exceptionRule: given(row, "Критерий исключения"),
			evidence: given(row, "Подтверждение", "Подтверждение выполнения"),
			evidencePlace: given(row, "Где хранится", "Где хранится подтверждение"),
			deviationAction: given(row, "Действия при отклонении"),
			implStatus: given(row, "Статус реализации"),
			basis: given(row, "Основание", "Основание контроля")
		});
		for (const token of risksOfControl(row)) {
			const riskId = controlRisks.get(token);
			if (!riskId) continue;
			await linkControlToRisk(userId, {
				riskId,
				controlId: saved.id,
				name,
				description: "",
				controlType: "",
				frequency: "",
				executor: "",
				source: "",
				comment: ""
			});
		}
		const system = systemOfControl(row);
		if (system) {
			const itId = controlSystems.get(system);
			await linkControlSystem(userId, {
				controlId: saved.id,
				itId: itId && clip(itId, 40) === itId ? itId : "",
				itName: system
			});
		}
		await rememberLink(sql, "controls", saved.id, code);
		result.controls += 1;
	}
	for (const [controlId, riskId, itName] of [
		[
			"CTRL-0001",
			"RS-0001",
			"Клиент-банк"
		],
		[
			"CTRL-0001",
			"RS-0002",
			"Клиент-банк"
		],
		[
			"CTRL-0002",
			"RS-0001",
			"Клиент-банк"
		],
		[
			"CTRL-0003",
			"RS-0002",
			"Клиент-банк"
		],
		[
			"CTRL-0004",
			"RS-0003",
			"Расчетная система"
		],
		[
			"CTRL-0005",
			"RS-0004",
			"Каталог доменных записей"
		],
		[
			"CTRL-0005",
			"RS-0007",
			"Каталог доменных записей"
		],
		[
			"CTRL-0006",
			"RS-0005",
			"Расчетная платформа"
		],
		[
			"CTRL-0007",
			"RS-0006",
			"Система резервного копирования"
		],
		[
			"CTRL-0008",
			"RS-0006",
			"Система резервного копирования"
		],
		[
			"CTRL-0009",
			"RS-0007",
			"DLP"
		]
	]) {
		if (!(await sql`
      select 1 as ok from controls c, risks r where c.id = ${controlId} and r.id = ${riskId} limit 1
    `)[0]) continue;
		await sql`
      insert into control_links (control_id, risk_id, created_by) values (${controlId}, ${riskId}, ${userId})
      on conflict (control_id, risk_id) do nothing
    `;
		await linkControlSystem(userId, {
			controlId,
			itId: "",
			itName
		});
	}
	const indicators = (sheets["Индикаторы"] ?? []).slice(0, 2e3);
	const indicatorRisks = await matchWorkbookLinks(sql, "risks", indicators.map(row => sheetCell(row, "Риск")));
	const indicatorNames = await matchWorkbookIdentityNames(sql, "kris", indicators);
	for (const row of indicators) {
		const name = sheetCell(row, "Название");
		if (!name) continue;
		const saved = await saveKri(userId, {
			id: indicatorNames.get(name) || await mergeNamed(userId, "kris", sheetCell(row, "ID"), name),
			name,
			metric: sheetCell(row, "Метрика"),
			frequency: sheetCell(row, "Периодичность"),
			owner: sheetCell(row, "Владелец"),
			source: sheetCell(row, "Источник"),
			indicators: sheetCell(row, "Пороги"),
			comment: sheetCell(row, "Комментарий"),
			kriType: sheetCell(row, "Тип индикатора")
		});
		const riskToken = sheetCell(row, "Риск");
		if (riskToken) await linkKriToRisk(userId, {
			// Предыдущая строка индикатора могла создать недостающий риск.
			riskId: indicatorRisks.get(riskToken) || await mergeNamed(userId, "risks", riskToken, riskToken) || (await saveRisk(userId, {
				id: "",
				name: riskToken,
				description: "",
				owner: "",
				levelBefore: "Не оценено",
				levelAfter: "Не оценено",
				comment: "",
				riskType: "",
				status: "Черновик"
			})).id,
			kriId: saved.id,
			name,
			metric: "",
			kriType: "",
			frequency: "",
			owner: "",
			source: "",
			indicators: "",
			comment: ""
		});
		result.kris += 1;
	}
	const processTokenOf = row => sheetCell(row, "Процесс");
	const subNameOf = row => sheetCell(row, "Подпроцесс");
	async function importAsset(kind, rows) {
		const assets = (rows ?? []).slice(0, 2e3);
		const table = kind === "it" ? "it_systems" : "outsource";
		const names = await matchWorkbookIdentityNames(sql, table, assets);
		const assetProcesses = await matchWorkbookLinks(sql, "processes", assets.map(processTokenOf), true);
		const assetSubprocesses = await matchWorkbookSubprocesses(sql, assets, assetProcesses, processTokenOf, subNameOf);
		for (const row of assets) {
			const name = sheetCell(row, "Название");
			if (!name) continue;
			const saved = await saveAsset(userId, {
				id: names.get(name) || await mergeNamed(userId, table, sheetCell(row, "ID"), name),
				kind,
				name,
				description: sheetCell(row, "Описание"),
				owner: sheetCell(row, "Владелец"),
				isPd: sheetCell(row, "ПДн") || "Нет",
				isTp: sheetCell(row, "Технологический процесс", "ТП") || "Не связан",
				comment: sheetCell(row, "Комментарий")
			});
			const processToken = processTokenOf(row);
			if (processToken) {
				const processId = await ensureProcessId(userId, processToken, assetProcesses);
				const subName = subNameOf(row);
				const subprocessId = subName ? await findWorkbookSubprocessId(sql, assetSubprocesses, processId, subName) : "";
				if (kind === "it") await sql`
            insert into it_links (it_id, process_id, subprocess_id) values (${saved.id}, ${processId}, ${subprocessId})
            on conflict do nothing
          `;
				else await sql`
            insert into os_links (os_id, process_id, subprocess_id) values (${saved.id}, ${processId}, ${subprocessId})
            on conflict do nothing
          `;
			}
			if (kind === "it") result.it += 1;
			else result.os += 1;
		}
	}
	await importAsset("it", sheets["ИТ"]);
	await importAsset("os", sheets["Аутсорс"]);
	const ai = (sheets["ИИ"] ?? []).slice(0, 2e3);
	const aiProcesses = await matchWorkbookLinks(sql, "processes", ai.map(processTokenOf), true);
	const aiNames = await matchWorkbookIdentityNames(sql, "ai_uses", ai);
	for (const row of ai) {
		const name = sheetCell(row, "Название");
		if (!name) continue;
		const id = aiNames.get(name) || await mergeNamed(userId, "ai_uses", sheetCell(row, "ID"), name);
		const processToken = processTokenOf(row);
		const processId = processToken ? await ensureProcessId(userId, processToken, aiProcesses) : "";
		await saveAi(userId, {
			id,
			name,
			goal: sheetCell(row, "Цель использования"),
			processId
		});
		result.ai += 1;
	}
	for (const row of (sheets["Справочники"] ?? []).slice(0, 2e3)) {
		const kind = kindFromLabel(sheetCell(row, "Тип"));
		const value = sheetCell(row, "Значение");
		if (!kind || !value || kind === "(пример)" || value === "(пример)") continue;
		await ensureDict(sql, kind, value);
		result.dictionaries += 1;
	}
	for (const row of (sheets["Оргструктура"] ?? []).slice(0, 2e3)) {
		const employee = sheetCell(row, "Сотрудник");
		const unit = sheetCell(row, "Подразделение");
		if (!employee || !unit) continue;
		await ensureDict(sql, "employee", employee);
		await ensureDict(sql, "unit", unit);
		await sql`insert into org_links (employee, unit) values (${employee}, ${unit}) on conflict do nothing`;
		result.org += 1;
	}
	const recommendations = (sheets["Рекомендации"] ?? []).slice(0, 2e3);
	const incidents = (sheets["Инциденты"] ?? []).slice(0, 2e3);
	const recommendationTitleOf = row => plain(sheetCell(row, "Название", "Рекомендация"));
	const incidentNameOf = row => plain(sheetCell(row, "Название", "Что произошло"));
	const recommendationNames = await matchWorkbookIdentityNames(sql, "recommendations", recommendations, recommendationTitleOf, linkCodeOf, true);
	const incidentNames = await matchWorkbookIdentityNames(sql, "incidents", incidents, incidentNameOf, linkCodeOf, true);
	const riskTokens = [...recommendations, ...incidents].map(row => plain(sheetCell(row, "Риск")));
	const [recommendationProcesses, entryRisks, incidentProcesses, incidentControls] = await Promise.all([
		matchWorkbookLinks(sql, "processes", recommendations.map(row => plain(sheetCell(row, "Процесс")))),
		matchWorkbookLinks(sql, "risks", riskTokens),
		matchWorkbookLinks(sql, "processes", incidents.map(row => plain(sheetCell(row, "Процесс"))), true),
		matchWorkbookLinks(sql, "controls", incidents.map(row => plain(sheetCell(row, "Контроль")))),
	]);
	for (const row of recommendations) {
		const title = recommendationTitleOf(row);
		if (!title || title === "(пример)") continue;
		const code = linkCodeOf(row);
		let id = code ? (await sql`select id from recommendations where lower(ref_code) = lower(${code}) and ref_code <> '' limit 1`)[0]?.id ?? "" : recommendationNames.get(title) ?? "";
		if (!id) id = (await sql`select id from recommendations where lower(title) = lower(${title}) and archived_at is null limit 1`)[0]?.id ?? "";
		const processToken = plain(sheetCell(row, "Процесс"));
		const riskToken = plain(sheetCell(row, "Риск"));
		const dueOn = sheetCell(row, "Срок");
		const riskLevel = sheetCell(row, "Уровень риска");
		try {
			validatePlanDates(dueOn, dueOn);
			if (!["Высокий", "Средний", "Низкий"].includes(riskLevel)) throw new Error("Укажите уровень риска: Высокий, Средний или Низкий");
		const saved = await saveRecommendation(userId, {
			id,
			title,
			body: sheetCell(row, "Текст", "Как исполняем"),
			owner: sheetCell(row, "Владелец", "Ответственный"),
			dueOn,
			riskLevel,
			followupNote: sheetCell(row, "Результат постконтроля"),
			dueReason: sheetCell(row, "Причина переноса срока") || `Срок обновлён загрузкой книги «${filename}»`,
			status: sheetCell(row, "Статус") || "Открыта",
			pyrusRef: sheetCell(row, "Номер Pyrus", "Pyrus"),
			processId: recommendationProcesses.get(processToken) ?? "",
			riskId: entryRisks.get(riskToken) ?? ""
		});
		await rememberLink(sql, "recommendations", saved.id, code);
		result.recommendations += 1;
		} catch (error) {
			result.notes.push(`Рекомендации, «${title}»: ${error instanceof Error ? error.message : "не записана"}`);
		}
	}
	for (const row of incidents) {
		const name = incidentNameOf(row);
		if (!name || name === "(пример)") continue;
		const riskToken = plain(sheetCell(row, "Риск"));
		if (!riskToken) {
			result.notes.push(`Инциденты, «${name}»: нет риска, строка пропущена`);
			continue;
		}
		const riskId = entryRisks.get(riskToken);
		if (!riskId) {
			result.notes.push(`Инциденты, «${name}»: риск «${riskToken}» не найден`);
			continue;
		}
		const code = linkCodeOf(row);
		let id = code ? (await sql`select id from incidents where lower(ref_code) = lower(${code}) and ref_code <> '' limit 1`)[0]?.id ?? "" : incidentNames.get(name) ?? "";
		if (!id) id = (await sql`select id from incidents where lower(name) = lower(${name}) and archived_at is null limit 1`)[0]?.id ?? "";
		const detected = columnValue(row, "Дата выявления");
		const links = [];
		const processToken = plain(sheetCell(row, "Процесс"));
		if (processToken) {
			const processId = incidentProcesses.get(processToken);
			if (processId) links.push({ kind: "process", targetId: processId });
			else result.notes.push(`Инциденты, «${name}»: процесс «${processToken}» не найден`);
		}
		const controlToken = plain(sheetCell(row, "Контроль"));
		if (controlToken) {
			const controlId = incidentControls.get(controlToken);
			if (controlId) links.push({ kind: "control", targetId: controlId });
			else result.notes.push(`Инциденты, «${name}»: контроль «${controlToken}» не найден`);
		}
		try {
			const saved = await saveIncident(userId, {
				id,
				name,
				happenedOn: sheetCell(row, "Дата события"),
				description: sheetCell(row, "Описание"),
				riskId,
				impact: sheetCell(row, "Последствия"),
				status: sheetCell(row, "Статус") || "Открыт",
				unit: sheetCell(row, "Подразделение"),
				dueOn: sheetCell(row, "Срок"),
				assignee: sheetCell(row, "Ответственный"),
				externalNo: sheetCell(row, "Номер"),
				card: detected.seen ? { detectedOn: detected.value } : {},
				links: !id && links.length ? links : void 0
			});
			await rememberLink(sql, "incidents", saved.id, code);
			result.incidents += 1;
		} catch (error) {
			result.notes.push(`Инциденты, «${name}»: ${error instanceof Error ? error.message : "не записан"}`);
		}
	}
	for (const row of (sheets["Сессии"] ?? []).slice(0, 2e3)) {
		const initiator = sheetCell(row, "Инициатор");
		if (!initiator) continue;
		const existing = sheetCell(row, "ID");
		if (existing) {
			if ((await sql`select id from assessments where id = ${existing} limit 1`)[0]) continue;
		}
		const id = await nextId(sql, "SESS");
		const actor = await actorOf(sql, userId);
		await sql`
      insert into assessments (id, initiator, direction, unit, process_id, created_by, author_label)
      values (${id}, ${initiator}, ${sheetCell(row, "Направление")}, ${sheetCell(row, "Подразделение")}, null, ${actor.id}, ${actor.label})
    `;
		result.sessions += 1;
	}
	await audit(sql, await actorOf(sql, userId), "import", "workbook", "import", "Загружен шаблон реестра");
	return result;
}
async function fetchOwnerQuality(sql, userId, access) {
	const label = access.label || "";
	const email = access.email || "";
	const processes = await sql`
    select p.id, p.owner, p.assessed_on as "assessedOn",
           coalesce((select string_agg(u.unit_name, ', ' order by u.unit_name) from process_units u where u.process_id = p.id), '') as units,
           (select count(*)::int from risk_links l where l.process_id = p.id) as risks,
           (select count(distinct cl.control_id)::int from risk_links rl join control_links cl on cl.risk_id = rl.risk_id where rl.process_id = p.id) as controls,
           (select count(*)::int from it_links l where l.process_id = p.id) as systems
    from processes p
    where p.archived_at is null and (
      p.created_by = ${userId}
      or lower(p.owner) = lower(${label})
      or (${email} <> '' and lower(p.owner) = lower(${email}))
    )
  `;
	const risks = await sql`
    select r.id,
           exists(select 1 from control_links l where l.risk_id = r.id) as controlled,
           exists(select 1 from risk_links l where l.risk_id = r.id) as linked
    from risks r
    where r.archived_at is null and (
      r.created_by = ${userId}
      or lower(r.owner) = lower(${label})
      or (${email} <> '' and lower(r.owner) = lower(${email}))
      or exists (
        select 1 from risk_links rl
        join processes p on p.id = rl.process_id
        where rl.risk_id = r.id and p.archived_at is null and (
          p.created_by = ${userId}
          or lower(p.owner) = lower(${label})
          or (${email} <> '' and lower(p.owner) = lower(${email}))
        )
      )
    )
  `;
	const incidentGap = (await sql`
    select count(*)::int as n from incidents i
    where i.archived_at is null
      and i.status <> 'Требует классификации'
      and (i.risk_id = '' or not exists (select 1 from risks r where r.id = i.risk_id and r.archived_at is null))
      and (
        i.created_by = ${userId}
        or i.risk_id in (
          select r.id from risks r
          where r.created_by = ${userId} or lower(r.owner) = lower(${label})
             or (${email} <> '' and lower(r.owner) = lower(${email}))
        )
      )
  `)[0];
	const byUnit = new Map();
	for (const row of processes) {
		const names = String(row.units || "").split(", ").filter(Boolean);
		const bucket = names.length ? names : ["без подразделения"];
		for (const unit of bucket) {
			const item = byUnit.get(unit) ?? { unit, processes: 0, risks: 0, openRisks: 0 };
			item.processes += 1;
			item.risks += num(row.risks);
			byUnit.set(unit, item);
		}
	}
	return {
		personal: true,
		tables: [
			{ label: "Ваши процессы", rows: processes.length },
			{ label: "Ваши риски", rows: risks.length },
			{ label: "Без контроля", rows: risks.filter((row) => !row.controlled).length },
			{ label: "Без самооценки", rows: processes.filter((row) => !row.assessedOn).length }
		],
		gaps: [
			{ label: "Процессы без владельца", count: processes.filter((row) => !String(row.owner || "").trim()).length, hint: "Ошибка: у процесса нет основного владельца", severity: "error", href: "/processes" },
			{ label: "Процессы без подразделения", count: processes.filter((row) => !row.units).length, hint: "Предупреждение: сводка подразделения процесс не увидит", severity: "warning", href: "/processes" },
			{ label: "Процессы без рисков", count: processes.filter((row) => !num(row.risks)).length, hint: "Рекомендация: самооценка без риска неполная", severity: "advice", href: "/processes" },
			{ label: "Процессы без контролей", count: processes.filter((row) => !num(row.controls)).length, hint: "Предупреждение, если стратегия риска — снижение. Иная согласованная стратегия это не отменяет", severity: "warning", href: "/processes" },
			{ label: "Процессы без систем", count: processes.filter((row) => !num(row.systems)).length, hint: "Рекомендация: ручной процесс без ИТ-системы ошибкой не считается", severity: "advice", href: "/assets" },
			{ label: "Процессы без самооценки", count: processes.filter((row) => !row.assessedOn).length, hint: "Предупреждение цикла, не ошибка карточки", severity: "warning", href: "/assess" },
			{ label: "Риски без контроля", count: risks.filter((row) => !row.controlled).length, hint: "Предупреждение. Для принятия или передачи снижающий контроль не обязателен", severity: "warning", href: "/risks" },
			{ label: "Инциденты без риска", count: num(incidentGap?.n), hint: "Ошибка окончательного учёта. Черновик «Требует классификации» сюда не входит", severity: "error", href: "/incidents" }
		],
		units: [...byUnit.values()],
		fill: [
			{ entity: "Ваши процессы", field: "Самооценка", filled: processes.filter((row) => row.assessedOn).length, total: processes.length },
			{ entity: "Ваши риски", field: "Есть контроль", filled: risks.filter((row) => row.controlled).length, total: risks.length }
		]
	};
}
async function fetchQuality(userId) {
	const sql = await sqlClient();
	const access = userId ? await fetchAccess(userId) : null;
	if (access && !access.isAdmin && access.role === "owner") return fetchOwnerQuality(sql, userId, access);
	const tables = [];
	for (const [label, table] of [
		["Процессы", "processes"],
		["Подпроцессы", "subprocesses"],
		["Риски", "risks"],
		["Контроли", "controls"],
		["Индикаторы", "kris"],
		["ИТ-системы", "it_systems"],
		["Аутсорс", "outsource"]
	]) tables.push({
		label,
		rows: await countOf(sql, table)
	});
	const gapRow = (await sql`
      select
        (select count(*)::int from risks r where not exists (select 1 from risk_links l where l.risk_id = r.id)) as "risksNoProcess",
        (select count(*)::int from risks r where not exists (select 1 from control_links l where l.risk_id = r.id) and (coalesce(r.treatment, '') = '' or r.treatment like '%reduce%' or r.treatment ilike '%снижен%')) as "risksNoControl",
        (select count(*)::int from risks r where not exists (select 1 from control_links l where l.risk_id = r.id) and coalesce(r.treatment, '') <> '' and r.treatment not like '%reduce%' and r.treatment not ilike '%снижен%') as "risksOtherStrategy",
        (select count(*)::int from controls c where not exists (select 1 from control_links l where l.control_id = c.id)) as "controlsNoRisk",
        (select count(*)::int from controls c where not exists (select 1 from control_it_links l where l.control_id = c.id) and lower(c.automation) like '%авто%' and lower(c.automation) not like '%ручн%') as "controlsNeedIt",
        (select count(*)::int from controls c where not exists (select 1 from control_it_links l where l.control_id = c.id) and coalesce(c.automation, '') = '') as "controlsItUnknown",
        (select count(*)::int from processes p where not exists (select 1 from subprocesses s where s.parent_id = p.id)) as "processesNoSub",
        (select count(*)::int from it_systems i where not exists (select 1 from it_links l where l.it_id = i.id)) as "itNoProcess",
        (select count(*)::int from incidents i where archived_at is null and i.card_kind <> 'on_event' and i.status <> 'Требует классификации' and (risk_id = '' or not exists (select 1 from risks r where r.id = i.risk_id and r.archived_at is null))) as "incidentsNoRisk",
        (select count(*)::int from incidents i where archived_at is null and i.status = 'Требует классификации') as "classifyPending",
        (select count(*)::int from controls where impl_status = 'Запланирован') as planned
    `)[0];
	const gaps = [
		{
			label: "Риски без процесса",
			count: num(gapRow?.risksNoProcess),
			hint: "Ошибка целостности: карточка не привязана к процессу",
			severity: "error",
			href: "/risks"
		},
		{
			label: "Риски со снижением, но без контроля",
			count: num(gapRow?.risksNoControl),
			hint: "Предупреждение только для пустой стратегии или стратегии «снижение»",
			severity: "warning",
			href: "/risks"
		},
		{
			label: "Риски с иной стратегией без снижающего контроля",
			count: num(gapRow?.risksOtherStrategy),
			hint: "Не ошибка: принятие, передача или избежание не требуют снижающего контроля",
			severity: "advice",
			href: "/risks"
		},
		{
			label: "Контроли без риска",
			count: num(gapRow?.controlsNoRisk),
			hint: "Предупреждение: мера пока ни к чему не относится",
			severity: "warning",
			href: "/controls"
		},
		{
			label: "Автоматизированные контроли без ИТ-системы",
			count: num(gapRow?.controlsNeedIt),
			hint: "Предупреждение. Ручной контроль без системы сюда не входит",
			severity: "warning",
			href: "/controls"
		},
		{
			label: "Контроли без системы и без признака автоматизации",
			count: num(gapRow?.controlsItUnknown),
			hint: "Рекомендация указать, ручная это процедура или ей нужна система",
			severity: "advice",
			href: "/controls"
		},
		{
			label: "Процессы без подпроцесса",
			count: num(gapRow?.processesNoSub),
			hint: "Рекомендация детализации. Конечный узел без детей ошибкой не считается",
			severity: "advice",
			href: "/processes"
		},
		{
			label: "ИТ без процесса",
			count: num(gapRow?.itNoProcess),
			hint: "Предупреждение: система не стоит на процессе",
			severity: "warning",
			href: "/assets"
		},
		{
			label: "Инциденты без риска",
			count: num(gapRow?.incidentsNoRisk),
			hint: "Ошибка окончательного учёта",
			severity: "error",
			href: "/incidents"
		},
		{
			label: "Сообщения требуют классификации",
			count: num(gapRow?.classifyPending),
			hint: "Очередь, не ошибка учёта и не регуляторная выгрузка",
			severity: "advice",
			href: "/incidents"
		},
		{
			label: "Контроли ещё не внедрены",
			count: num(gapRow?.planned),
			hint: "Рекомендация: статус реализации «Запланирован»",
			severity: "advice",
			href: "/controls"
		}
	];
	const units = await sql`
    select u.unit_name as unit,
           count(distinct u.process_id)::int as processes,
           count(distinct rl.risk_id)::int as risks,
           count(distinct case when cl.control_id is null then rl.risk_id end)::int as "openRisks"
    from process_units u
    left join risk_links rl on rl.process_id = u.process_id
    left join control_links cl on cl.risk_id = rl.risk_id
    group by u.unit_name
    order by u.unit_name
  `;
	const riskFill = (await sql`
      select count(*)::int as total,
             count(*) filter (where owner <> '')::int as owner,
             count(*) filter (where unit <> '')::int as unit,
             count(*) filter (where scope <> '')::int as scope,
             count(*) filter (where next_review <> '')::int as review
      from risks
    `)[0];
	const controlFill = (await sql`
      select count(*)::int as total,
             count(*) filter (where owner <> '')::int as owner,
             count(*) filter (where executor <> '')::int as executor,
             count(*) filter (where frequency <> '')::int as frequency,
             count(*) filter (where impl_status <> '')::int as impl
      from controls
    `)[0];
	return {
		tables,
		gaps,
		units,
		fill: [
			{
				entity: "Риски",
				field: "Владелец",
				filled: num(riskFill?.owner),
				total: num(riskFill?.total)
			},
			{
				entity: "Риски",
				field: "Подразделение",
				filled: num(riskFill?.unit),
				total: num(riskFill?.total)
			},
			{
				entity: "Риски",
				field: "Периметр",
				filled: num(riskFill?.scope),
				total: num(riskFill?.total)
			},
			{
				entity: "Риски",
				field: "Следующий пересмотр",
				filled: num(riskFill?.review),
				total: num(riskFill?.total)
			},
			{
				entity: "Контроли",
				field: "Владелец",
				filled: num(controlFill?.owner),
				total: num(controlFill?.total)
			},
			{
				entity: "Контроли",
				field: "Исполнитель",
				filled: num(controlFill?.executor),
				total: num(controlFill?.total)
			},
			{
				entity: "Контроли",
				field: "Периодичность",
				filled: num(controlFill?.frequency),
				total: num(controlFill?.total)
			},
			{
				entity: "Контроли",
				field: "Статус реализации",
				filled: num(controlFill?.impl),
				total: num(controlFill?.total)
			}
		],
		personal: false
	};
}
async function assignRole(userId, email, role) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const e = clip(email, 200).toLowerCase();
	if (!e || !isAppRole(role)) throw new Error("Укажите почту и роль");
	const found = await sql`select id, name from "user" where lower(email) = ${e} and "emailVerified" limit 1`;
	const id = found[0]?.id || `email:${e}`;
	const label = found[0]?.name || e;
	await sql`
    insert into app_roles (user_id, email, label, role) values (${id}, ${e}, ${label}, ${role})
    on conflict (user_id) do update set email = ${e}, label = ${label}, role = ${role}
  `;
}
async function setExpertProfile(userId, input) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const kind = input.kind === "is" ? "is" : input.kind === "it" ? "it" : "";
	if (!kind) throw new Error("Выберите профиль ИТ или ИБ");
	const e = clip(input.email, 200).toLowerCase();
	if (!e.includes("@")) throw new Error("Укажите почту коллеги");
	if (input.enabled === false) {
		await sql`delete from expert_profiles where lower(email) = ${e} and kind = ${kind}`;
		return;
	}
	const found = await sql`select id, name from "user" where lower(email) = ${e} and "emailVerified" limit 1`;
	const id = found[0]?.id || `email:${e}`;
	const label = found[0]?.name || e;
	await sql`
    insert into expert_profiles (user_id, email, label, kind) values (${id}, ${e}, ${label}, ${kind})
    on conflict (user_id, kind) do update set email = ${e}, label = ${label}
  `;
}
function canRequestExpertise(access) {
	return Boolean(access.isAdmin || access.role === "sur" || access.role === "sur_head" || access.role === "eio");
}
async function listExpertQueue(userId) {
	const access = await fetchAccess(userId);
	if (!access.allows["view.expertise"]) throw new Error("Очередь экспертизы для вашей роли недоступна");
	const sql = await sqlClient();
	const wide = canRequestExpertise(access);
	const profiles = access.profiles;
	const kinds = profiles.length ? profiles : ["__none__"];
	const rows = await sql`
    select q.id, q.kind, q.subject_kind as "subjectKind", q.subject_id as "subjectId", q.question, q.expected,
           q.reason, q.due_on as "dueOn", q.assignee_id as "assigneeId", q.assignee_label as "assigneeLabel",
           q.status, q.result, q.answer, q.author_label as "authorLabel", q.created_by as "createdBy",
           coalesce(r.name, p.name, q.subject_id) as "subjectName"
    from expert_requests q
    left join risks r on q.subject_kind = 'risk' and r.id = q.subject_id
    left join processes p on q.subject_kind = 'process' and p.id = q.subject_id
    where ${wide}
      or q.created_by = ${userId}
      or (q.kind = any(${kinds}::text[]) and (q.assignee_id = '' or q.assignee_id = ${userId}))
    order by q.due_on, q.created_at desc
  `;
	return { requests: rows, canRequest: wide, profiles };
}
async function saveExpertRequest(userId, input) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	if (!canRequestExpertise(access)) throw new Error("Запрос создаёт СУР, руководитель СУР, ЕИО или администратор. Профиль ИТ или ИБ этого права не даёт.");
	const actor = { id: userId, label: access.label };
	const kind = input.kind === "is" ? "is" : input.kind === "it" ? "it" : "";
	if (!kind) throw new Error("Выберите профиль ИТ или ИБ");
	const subjectKind = input.subjectKind === "process" ? "process" : input.subjectKind === "risk" ? "risk" : "";
	if (!subjectKind) throw new Error("Выберите риск или процесс");
	const subjectId = clip(input.subjectId, 40);
	const question = clip(input.question, 2000);
	const expected = clip(input.expected, 1000);
	const reason = clip(input.reason, 200);
	const dueOn = clip(input.dueOn, 40);
	if (!subjectId || !question || !dueOn) throw new Error("Нужны объект, вопрос и срок");
	const found = subjectKind === "risk"
		? await sql`select id from risks where id = ${subjectId} and archived_at is null`
		: await sql`select id from processes where id = ${subjectId} and archived_at is null`;
	if (!found[0]) throw new Error("Объект не найден");
	const id = await nextId(sql, "EX");
	await sql`
    insert into expert_requests (
      id, kind, subject_kind, subject_id, question, expected, reason, due_on, author_label, created_by, updated_by
    ) values (
      ${id}, ${kind}, ${subjectKind}, ${subjectId}, ${question}, ${expected}, ${reason}, ${dueOn}, ${actor.label}, ${actor.id}, ${actor.id}
    )
  `;
	await sql`
    insert into expert_request_events (request_id, action, detail, actor_id, actor_label)
    values (${id}, 'create', ${"Запрос не выдаёт право принять риск и не заменяет заключение."}, ${actor.id}, ${actor.label})
  `;
	return { id };
}
async function answerExpertRequest(userId, input) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	const id = clip(input.id, 40);
	const row = (await sql`select kind, assignee_id as "assigneeId", status from expert_requests where id = ${id}`)[0];
	if (!row) throw new Error("Назначение не найдено");
	const profile = access.profiles.includes(row.kind);
	if (!profile && !access.isAdmin) throw new Error("Заключение даёт только назначенный профиль");
	if (row.assigneeId && row.assigneeId !== userId && !access.isAdmin) throw new Error("Назначение адресовано другому специалисту");
	const result = input.result === "confirm" || input.result === "remark" || input.result === "return" ? input.result : "";
	if (!result) throw new Error("Выберите вывод: подтверждение, замечание или возврат");
	const answer = clip(input.answer, 4000);
	if (answer.length < 20) throw new Error("Нужен вывод по существу. Короткой отметки недостаточно, и она не заменяет профильное подтверждение.");
	const status = result === "return" ? "returned" : "answered";
	await sql`
    update expert_requests set status = ${status}, result = ${result}, answer = ${answer},
      assignee_id = case when assignee_id = '' then ${userId} else assignee_id end,
      assignee_label = case when assignee_label = '' then ${access.label} else assignee_label end,
      updated_by = ${userId}, updated_at = now()
    where id = ${id}
  `;
	await sql`
    insert into expert_request_events (request_id, action, detail, actor_id, actor_label)
    values (${id}, ${status}, ${"Заключение не меняет решение о принятии риска и не открывает обзор СУР."}, ${userId}, ${access.label})
  `;
	return { id };
}
async function reassignExpertRequest(userId, input) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	const id = clip(input.id, 40);
	const row = (await sql`select kind, assignee_id as "assigneeId" from expert_requests where id = ${id}`)[0];
	if (!row) throw new Error("Назначение не найдено");
	const target = clip(input.assigneeId, 200);
	const holder = (await sql`select label from expert_profiles where user_id = ${target} and kind = ${row.kind}`)[0];
	if (!holder) throw new Error("Переназначить можно только сотруднику с тем же профилем");
	const may = access.isAdmin || canRequestExpertise(access) || (access.profiles.includes(row.kind) && (!row.assigneeId || row.assigneeId === userId));
	if (!may) throw new Error("Переназначение для вашей роли закрыто");
	await sql`
    update expert_requests set assignee_id = ${target}, assignee_label = ${holder.label}, status = 'open',
      updated_by = ${userId}, updated_at = now()
    where id = ${id}
  `;
	await sql`
    insert into expert_request_events (request_id, action, detail, actor_id, actor_label)
    values (${id}, 'reassign', ${holder.label}, ${userId}, ${access.label})
  `;
	return { id };
}
async function saveRoleGrants(userId, rows) {
	const sql = await sqlClient();
	await requireAdmin(sql, userId);
	const known = new Set(defaultGrantRows().map((item) => `${item.role}:${item.key}`));
	for (const row of rows.slice(0, 200)) {
		if (!isAppRole(row.role) || !known.has(`${row.role}:${row.key}`)) continue;
		if (!isRoleGrantConfigurable(row.role, row.key)) continue;
		await sql`
      insert into role_grants (role, key, allowed) values (${row.role}, ${row.key}, ${Boolean(row.allowed)})
      on conflict (role, key) do update set allowed = ${Boolean(row.allowed)}
    `;
	}
}
const INCIDENT_LINK_KINDS = ["process", "subprocess", "it", "os", "control"];
function visibleIncidentLinkKinds(access) {
  return INCIDENT_LINK_KINDS.filter(kind => access.isAdmin || access.allows[linkedCardViews.get(kind)]);
}

async function fetchIncidents(userId) {
  const access = await fetchAccess(userId);
  if (!access.isAdmin && !access.allows["view.incidents"]) throw new Error("Для вашей роли инциденты недоступны");
  const eventScope = incidentEventAccess(access);
  const canSeeRisk = access.isAdmin || Boolean(access.allows["view.risks"]);
  const linkKinds = visibleIncidentLinkKinds(access);
  const rows = await (await sqlClient())`
    select i.id, i.name, i.happened_on as "happenedOn", i.description, case when ${canSeeRisk} then i.risk_id else '' end as "riskId",
           i.impact, i.status, i.unit, i.author_label as "authorLabel", i.updated_at::text as "updatedAt",
           i.card_kind as "cardKind", i.card, i.due_on as "dueOn", i.assignee, i.assignee_employee_id as "assigneeEmployeeId",
           i.pyrus_task_id as "pyrusTaskId", i.external_no as "externalNo",
           i.sur_assessed_on as "surAssessedOn", i.sur_prev_assessed_on as "surPrevAssessedOn",
           coalesce(r.name, '') as "riskName"
    from incidents i
    left join risks r on ${canSeeRisk} and r.id = i.risk_id
    where i.archived_at is null and (
      i.card_kind <> 'on_event' or ${eventScope.view} or (${eventScope.own} and exists
        (select 1 from incident_on_events e where e.incident_id = i.id and e.created_by = ${userId}))
    )
    order by i.updated_at desc
  `;
  const ids = rows.map((row) => row.id);
	const links = ids.length && linkKinds.length
		? await (await sqlClient())`
      select incident_id as "incidentId", kind, target_id as "targetId"
      from incident_links where incident_id = any(${ids}) and kind = any(${linkKinds}::text[])
    `
		: [];
  const linksByIncident = new Map();
  for (const { incidentId, kind, targetId } of links) {
    const incidentLinks = linksByIncident.get(incidentId);
    const link = { kind, targetId };
    if (incidentLinks) incidentLinks.push(link);
    else linksByIncident.set(incidentId, [link]);
  }
  return rows.map(row => ({ ...row, card: asRecord(row.card), links: linksByIncident.get(row.id) ?? [] }));
}
async function writeIncidentProfile(sql, id, input) {
	const current = (await sql`
    select card, card_kind as "cardKind", due_on as "dueOn", assignee, assignee_employee_id as "assigneeEmployeeId",
           pyrus_task_id as "pyrusTaskId", external_no as "externalNo",
           happened_on as "happenedOn", description,
           sur_assessed_on as "surAssessedOn", sur_prev_assessed_on as "surPrevAssessedOn"
    from incidents where id = ${id}
  `)[0] || {};
	const merged = input.card === undefined ? asRecord(current.card) : mergeTemplateValues(asRecord(current.card), input.card, "incident");
	const cardKind = input.cardKind === undefined ? current.cardKind || "" : clip(input.cardKind, 40);
	const happenedOn = typeof input.happenedOn === "string" ? clip(input.happenedOn, 40) : clip(current.happenedOn || merged.eventDate || "", 40);
	const description = typeof input.description === "string" ? clip(input.description, 4e3) : clip(current.description || merged.eventText || "", 4e3);
	const dueOn = typeof input.dueOn === "string" ? clip(input.dueOn, 40) : clip(current.dueOn || incidentDue(merged), 40);
	const assigneeText = typeof input.assignee === "string" ? clip(input.assignee, 200) : clip(current.assignee || merged.assignee || "", 200);
	let assignee = assigneeText;
	let assigneeEmployeeId = current.assigneeEmployeeId || null;
	if (Object.prototype.hasOwnProperty.call(input, "assigneeEmployeeId")) {
		const person = await assignedEmployee(sql, input.assigneeEmployeeId, assigneeText, current.assigneeEmployeeId || "");
		assignee = person.name;
		assigneeEmployeeId = person.id;
	}
	const externalNo = typeof input.externalNo === "string" ? clip(input.externalNo, 80) : clip(current.externalNo || merged.externalNo || "", 80);
	const card = syncIncidentCard(merged, { happenedOn, description, dueOn, assignee, externalNo });
	const pyrusTaskId = typeof input.pyrusTaskId === "string" ? clip(input.pyrusTaskId, 200) : current.pyrusTaskId || "";
	const prevSur = asRecord(current.card).surStatus || "";
	const surDates = (card.surStatus || "") !== prevSur
		? shiftAssessed(current.surAssessedOn || "", current.surPrevAssessedOn || "", new Date().toISOString().slice(0, 10))
		: { assessedOn: current.surAssessedOn || "", prevAssessedOn: current.surPrevAssessedOn || "" };
	await sql`
    update incidents set card = ${JSON.stringify(card)}::jsonb, card_kind = ${cardKind},
      happened_on = ${happenedOn}, description = ${description},
      due_on = ${incidentDue(card)}, assignee = ${card.assignee || ""}, assignee_employee_id = ${assigneeEmployeeId}, pyrus_task_id = ${pyrusTaskId},
      external_no = ${card.externalNo || ""},
      sur_assessed_on = ${surDates.assessedOn}, sur_prev_assessed_on = ${surDates.prevAssessedOn}
    where id = ${id}
  `;
}
async function saveIncident(userId, input) {
  const root = await sqlClient();
  const actor = await actorOf(root, userId, "act.incident");
  const access = await fetchEffectiveAccess(userId);
  if (registryTransactionSql.getStore()) return saveIncidentInTransaction(root, actor, access, input);
  return root.transaction(sql => saveIncidentInTransaction(sql, actor, access, input));
}
async function saveIncidentInTransaction(sql, actor, access, input) {
  let id = clip(input.id, 40);
  const current = id && (await sql`select card_kind as "cardKind", happened_on as "happenedOn", description, external_no as "externalNo", risk_id as "riskId"
    from incidents where id = ${id} and archived_at is null for update`)[0];
  const onEvent = current?.cardKind === "on_event" ? current : null;
  if (onEvent && !incidentEventAccess(access).manage) throw new Error("Для вашей роли изменение карточки события ОН недоступно");
  if (input.cardKind === "on_event" && !onEvent) throw new Error("Событие ОН регистрируется в отдельной форме");
  if (onEvent) {
    input = { ...input, happenedOn: onEvent.happenedOn, description: onEvent.description, externalNo: onEvent.externalNo, cardKind: "on_event" };
  }
	const name = clip(input.name, 300);
	if (!name) throw new Error("Укажите, что произошло");
  const canSeeRisk = access.isAdmin || Boolean(access.allows["view.risks"]);
  const submittedRisk = clip(input.riskId, 40);
  if (!canSeeRisk && submittedRisk) throw exchangeError(403, "Для вашей роли связанный риск недоступен");
  const riskId = canSeeRisk ? submittedRisk : current?.riskId || "";
	const requested = clip(input.status, 40) || "Открыт";
	const classifying = requested === "Требует классификации";
	if (!riskId && !onEvent && !classifying) throw new Error("Для окончательного учёта укажите связанный риск. Сообщение без риска сохраняется только как «Требует классификации» и не считается учтённым инцидентом.");
	if (canSeeRisk && riskId && !(await sql`select id from risks where id = ${riskId} and archived_at is null`)[0]) throw new Error("Риск не найден");
	const happenedOn = clip(input.happenedOn, 40);
	const description = clip(input.description, 4e3);
	const impact = clip(input.impact, 2e3);
	const status = classifying ? "Требует классификации" : requested;
	const unit = clip(input.unit, 200);
	if (status === "Закрыт") {
		if (!access.isAdmin && !access.allows["act.accept"]) throw new Error("Закрытие инцидента — это акцепт. Для роли оно закрыто");
	}
	if (!id) {
		id = await nextId(sql, "INC");
		await sql`
      insert into incidents (
        id, name, happened_on, description, risk_id, impact, status, unit, author_label, created_by, updated_by
      ) values (
        ${id}, ${name}, ${happenedOn}, ${description}, ${riskId}, ${impact}, ${status}, ${unit},
        ${actor.label}, ${actor.id}, ${actor.id}
      )
    `;
	} else if (!(await sql`
      update incidents set name = ${name}, happened_on = ${happenedOn}, description = ${description},
        risk_id = ${riskId}, impact = ${impact}, status = ${status}, unit = ${unit},
        updated_by = ${actor.id}, updated_at = now()
      where id = ${id} and archived_at is null returning id
    `)[0]) {
		if ((await sql`select id from incidents where id = ${id}`)[0]) throw new Error("Инцидент не найден");
		await sql`
        insert into incidents (
          id, name, happened_on, description, risk_id, impact, status, unit, author_label, created_by, updated_by
        ) values (
          ${id}, ${name}, ${happenedOn}, ${description}, ${riskId}, ${impact}, ${status}, ${unit},
          ${actor.label}, ${actor.id}, ${actor.id}
        )
      `;
	}
	await writeIncidentProfile(sql, id, input);
  if (Array.isArray(input.links)) await writeIncidentLinks(sql, id, input.links, actor.id, visibleIncidentLinkKinds(access));
	await audit(sql, actor, "incident", id, "save", `Инцидент «${name}» · ${status}`);
	if (status === "Закрыт") await decide(sql, actor, "incident", id, "close", `Закрыт инцидент «${name}»`);
	if (canSeeRisk && riskId && status !== "Требует классификации") {
		await queueAcceptanceSignal(sql, actor, { reason: "incident", sourceKey: `incident:${id}`, riskIds: [riskId] });
	}
	return { id };
}
async function writeIncidentLinks(sql, incidentId, links, actorId, allowedKinds) {
  const rows = [];
  for (const link of links.slice(0, 40)) {
    const kind = clip(link?.kind, 20);
    const targetId = clip(link?.targetId, 40);
    if (!INCIDENT_LINK_KINDS.includes(kind) || !targetId) continue;
    if (!allowedKinds.includes(kind)) throw exchangeError(403, "Для вашей роли связанная карточка недоступна");
    rows.push({ kind, targetId });
  }
  if (allowedKinds.length) await sql`
    delete from incident_links where incident_id = ${incidentId} and not on_managed and kind = any(${allowedKinds}::text[])
  `;
  if (rows.length) await sql`
    insert into incident_links (incident_id, kind, target_id, created_by)
    select ${incidentId}, item.kind, item."targetId", ${actorId}
    from jsonb_to_recordset(${JSON.stringify(rows)}::jsonb) as item(kind text, "targetId" text)
    on conflict (incident_id, kind, target_id) do nothing
  `;
}
async function ensureOrgUnit(sql, name) {
	const value = clip(name, 200);
	if (!value) return "";
	const found = (await sql`select id from org_units where lower(name) = lower(${value})`)[0];
	if (found) return found.id;
	const id = await nextId(sql, "OU");
	await sql`insert into org_units (id, name) values (${id}, ${value}) on conflict (name) do nothing`;
	return (await sql`select id from org_units where lower(name) = lower(${value})`)[0]?.id || "";
}
async function syncProcessUnitLinks(sql, processId, actorId) {
	const row = (await sql`select primary_unit as "primaryUnit" from processes where id = ${processId}`)[0];
	const units = await sql`select unit_name as name from process_units where process_id = ${processId}`;
	const names = [...new Set(units.map((item) => String(item.name || "").trim()).filter(Boolean))];
	const primary = String(row?.primaryUnit || "").trim();
	if (primary && !names.includes(primary)) names.push(primary);
	await sql`delete from unit_links where kind = 'process' and target_id = ${processId}`;
	for (const name of names) {
		const unitId = await ensureOrgUnit(sql, name);
		if (!unitId) continue;
		const relation = primary && name === primary ? "primary" : "member";
		await sql`
      insert into unit_links (unit_id, kind, target_id, relation, created_by)
      values (${unitId}, 'process', ${processId}, ${relation}, ${actorId})
      on conflict (unit_id, kind, target_id) do update set relation = ${relation}
    `;
	}
}
async function searchAssess(userId, input) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	if (!access.isAdmin && !access.allows["view.assess"]) throw new Error("Для вашей роли это действие закрыто");
	const units = await sql`
    select distinct u.id, u.name
    from employees e
    join org_units u on u.id = e.unit_id
    join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
    where usr.id = ${userId} and e.active and e.email <> ''
    order by u.name
  `;
	const orgWide = true;
	const processes = await sql`
    select p.id, p.name, p.owner, p.created_by as "createdBy", coalesce(p.ref_code, '') as code,
           p.primary_unit as "primaryUnit",
           p.assessed_on as "assessedOn", p.prev_assessed_on as "prevAssessedOn",
           (select count(*)::int from risk_links l where l.process_id = p.id) as "riskCount",
           (select count(distinct cl.control_id)::int from risk_links rl join control_links cl on cl.risk_id = rl.risk_id where rl.process_id = p.id) as "controlCount",
           (select count(*)::int from it_links il where il.process_id = p.id) as "systemCount"
    from processes p
    where p.archived_at is null
    order by p.name
  `;
	const subprocesses = await sql`
    select id, parent_id as "parentId", parent_sub_id as "parentSubId", name, owner,
           coalesce(ref_code, '') as code, coalesce(tech_process_code, '') as "techCode"
    from subprocesses
    where archived_at is null
    order by name
  `;
	const links = await sql`select unit_id as "unitId", kind, target_id as "targetId", relation from unit_links`;
	const namedUnits = await sql`select id, name from org_units`;
	const membership = await sql`select process_id as "processId", unit_name as name from process_units`;
	const nameToId = new Map(namedUnits.map((item) => [String(item.name || "").trim().toLowerCase(), item.id]));
	function withUnitName(relations, name, relation) {
		const unitId = nameToId.get(String(name || "").trim().toLowerCase());
		if (!unitId || relations.some((item) => item.unitId === unitId)) return relations;
		return [...relations, { unitId, relation }];
	}
	function pathOf(row) {
		const names = [row.name];
		let cursor = row.parentSubId || "";
		const guard = new Set();
		while (cursor && !guard.has(cursor)) {
			guard.add(cursor);
			const parent = subprocesses.find((item) => item.id === cursor);
			if (!parent) break;
			names.unshift(parent.name);
			cursor = parent.parentSubId || "";
		}
		const process = processes.find((item) => item.id === row.parentId);
		if (process) names.unshift(process.name);
		return names.join(" › ");
	}
	const records = [
		...processes.map((row) => ({
			kind: "process",
			id: row.id,
			parentId: "",
			name: row.name,
			code: row.code || "",
			path: row.name,
			owner: row.owner || "",
			createdBy: row.createdBy || "",
			assessedOn: row.assessedOn || "",
			prevAssessedOn: row.prevAssessedOn || "",
			riskCount: row.riskCount || 0,
			controlCount: row.controlCount || 0,
			systemCount: row.systemCount || 0,
			relations: membership
				.filter((item) => item.processId === row.id)
				.reduce((relations, item) => withUnitName(relations, item.name, "member"), withUnitName(
					links.filter((item) => item.kind === "process" && item.targetId === row.id).map((item) => ({ unitId: item.unitId, relation: item.relation })),
					row.primaryUnit,
					"primary",
				)),
		})),
		...subprocesses.map((row) => ({
			kind: "subprocess",
			id: row.id,
			parentId: row.parentId,
			name: row.name,
			code: row.code || row.techCode || "",
			path: pathOf(row),
			owner: row.owner || "",
			createdBy: "",
			assessedOn: "",
			prevAssessedOn: "",
			riskCount: 0,
			controlCount: 0,
			systemCount: 0,
			relations: links.filter((item) => item.kind === "subprocess" && item.targetId === row.id).map((item) => ({ unitId: item.unitId, relation: item.relation })),
		})),
	];
	const scope = input?.scope === "org" ? "org" : "unit";
	const unitId = clip(input?.unitId, 40);
	const organize = Boolean(access.isAdmin || access.role === "sur" || access.role === "sur_head");
	const allowed = organize || units.some((item) => item.id === unitId);
	const query = clip(input?.q, 120);
	const viewer = { id: userId, label: access.label || "", email: access.email || "", unitIds: units.map((item) => item.id) };
	const inRegistry = filterAssess({ records, user: viewer, orgWide, scope: "org", unitId, query, limit: Math.max(records.length, 1) });
	const asked = Number(input?.limit);
	const limit = Number.isFinite(asked) ? Math.min(Math.max(Math.trunc(asked), 1), 2000) : 30;
	const filtered = scope === "unit" && !allowed
		? { hits: [], truncated: false, total: 0 }
		: filterAssess({ records, user: viewer, orgWide, scope, unitId, query, limit });
	return {
		units,
		scope,
		unitId: allowed ? unitId : "",
		blocked: scope === "unit" && !allowed ? "no-unit" : "",
		canLink: Boolean(allowed && (access.isAdmin || access.allows["act.assess"] || access.allows["act.edit"])),
		canChangeOwner: Boolean(access.isAdmin || access.allows["act.assess"]),
		orgWide,
		elsewhere: scope === "unit" ? inRegistry.hits.filter((item) => item.kind === "process").length : 0,
		...filtered,
	};
}
async function linkAssessUnit(userId, input) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	if (!access.isAdmin && !access.allows["act.assess"] && !access.allows["act.edit"]) {
		throw new Error("Для вашей роли это действие закрыто");
	}
	const actor = await actorOf(sql, userId, "none");
	const kind = clip(input?.kind, 20) === "subprocess" ? "subprocess" : "process";
	const targetId = clip(input?.targetId, 40);
	const unitId = clip(input?.unitId, 40);
	if (!targetId || !unitId) throw new Error("Не выбраны объект и подразделение");
	const allowed = await sql`
    select u.id, u.name
    from employees e
    join org_units u on u.id = e.unit_id
    join "user" usr on usr.email <> '' and lower(usr.email) = lower(e.email)
    where usr.id = ${userId} and e.active and e.email <> '' and u.id = ${unitId}
    limit 1
  `;
	if (!allowed[0]) throw new Error("Подразделение вам не назначено");
	const row = kind === "subprocess"
		? (await sql`select id, name, parent_id as "parentId" from subprocesses where id = ${targetId} and archived_at is null`)[0]
		: (await sql`select id, name from processes where id = ${targetId} and archived_at is null`)[0];
	if (!row) throw new Error(kind === "subprocess" ? "Подпроцесс не найден" : "Процесс не найден");
	const existing = (await sql`
    select relation from unit_links where unit_id = ${unitId} and kind = ${kind} and target_id = ${targetId}
  `)[0];
	const linked = await linkUnitMembers(sql, {
		unitId,
		unitName: allowed[0].name,
		actorId: actor.id,
		actorLabel: actor.label,
		items: [{ kind, id: targetId }],
	});
	const assessed = kind === "process"
		? (await sql`select assessed_on as "assessedOn", owner from processes where id = ${targetId}`)[0]
		: null;
	return {
		created: linked.some((item) => item.targetId === targetId),
		relation: existing?.relation || "member",
		assessedOn: assessed?.assessedOn || "",
		owner: assessed?.owner || row.owner || "",
	};
}
async function claimRecord(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.assess");
	const id = clip(input.id, 40);
	const kind = clip(input.kind, 20) === "subprocess" ? "subprocess" : "process";
	const action = clip(input.action, 40);
	if (!id) throw new Error("Не выбрана карточка");
	if (action !== "join" && action !== "change-owner") {
		throw new Error("Укажите действие: стать участником или сменить владельца. Выбор процесса владельца не меняет.");
	}
	const row = kind === "subprocess"
		? (await sql`select name, owner from subprocesses where id = ${id} and archived_at is null`)[0]
		: (await sql`select name, owner from processes where id = ${id} and archived_at is null`)[0];
	if (!row) throw new Error(kind === "subprocess" ? "Подпроцесс не найден" : "Процесс не найден");
	if (action === "join") {
		await sql`
      insert into process_members (kind, target_id, user_id, user_label, member_role)
      values (${kind}, ${id}, ${actor.id}, ${actor.label}, 'participant')
      on conflict (kind, target_id, user_id, member_role) do nothing
    `;
		await audit(sql, actor, kind, id, "join", `Участник ${actor.label} подключён к «${row.name}». Владелец не изменён.`);
		return { id, owner: row.owner || "", changedOwner: false };
	}
	const previous = row.owner || "";
	if (previous.trim().toLowerCase() === actor.label.trim().toLowerCase()) {
		return { id, owner: previous, previousOwner: previous, changedOwner: false };
	}
	if (kind === "subprocess") {
		await sql`update subprocesses set owner = ${actor.label}, updated_by = ${actor.id}, updated_at = now() where id = ${id}`;
	} else {
		await sql`update processes set owner = ${actor.label}, updated_by = ${actor.id}, updated_at = now() where id = ${id}`;
	}
	await audit(sql, actor, kind, id, "change-owner", `Смена владельца «${row.name}»: «${previous || "не назначен"}» → «${actor.label}»`);
	return { id, owner: actor.label, previousOwner: previous, changedOwner: true };
}
async function finishProcessAssessment(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.assess");
	const id = clip(input.id, 40);
	const comment = clip(input.comment, 2e3);
	if (!id) throw new Error("Процесс не указан");
	const row = (await sql`
    select name, assessed_on as "assessedOn", prev_assessed_on as "prevAssessedOn"
    from processes where id = ${id} and archived_at is null
  `)[0];
	if (!row) throw new Error("Процесс не найден");
	const assessed = shiftAssessed(row.assessedOn || "", row.prevAssessedOn || "", new Date().toISOString().slice(0, 10));
	await sql`
    update processes set assessed_on = ${assessed.assessedOn}, prev_assessed_on = ${assessed.prevAssessedOn}, updated_by = ${actor.id}
    where id = ${id}
  `;
	await audit(sql, actor, "process", id, "assess", `Завершена самооценка «${row.name}»${comment ? `: ${comment}` : ""}`);
	return { id, assessedOn: assessed.assessedOn, prevAssessedOn: assessed.prevAssessedOn };
}
async function saveReassessment(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.reassess");
	const riskId = clip(input.riskId, 40);
	const residual = clip(input.residual, 40);
	const justification = clip(input.justification, 4e3);
	if (!riskId) throw new Error("Риск не указан");
	if (!residual) throw new Error("Укажите остаточный уровень");
	if (!justification) throw new Error("Для переоценки нужно обоснование");
	const risk = await sql`select name, level_before as "levelBefore" from risks where id = ${riskId} and archived_at is null`;
	if (!risk[0]) throw new Error("Риск не найден");
	const applied = effectiveAfter(risk[0].levelBefore || "", residual, (input.reviews ?? []).map((review) => review.result || ""));
	const stored = applied.level;
	const day = clip(input.assessedOn, 40) || new Date().toISOString().slice(0, 10);
	const priorLevel = (await sql`select level_assessed_on as "on", level_prev_assessed_on as "prev" from risks where id = ${riskId}`)[0];
	const dates = shiftAssessed(priorLevel?.on || "", priorLevel?.prev || "", day);
	const id = await nextId(sql, "SUR");
	await sql`
    insert into reassessments (id, risk_id, assessed_on, residual, justification, author_label, created_by)
    values (${id}, ${riskId}, ${clip(input.assessedOn, 40) || (/* @__PURE__ */ new Date()).toISOString().slice(0, 10)}, ${stored}, ${justification}, ${actor.label}, ${actor.id})
  `;
	for (const review of (input.reviews ?? []).slice(0, 40)) {
		const controlId = clip(review.controlId, 40);
		const result = clip(review.result, 80);
		if (!controlId || !result) continue;
		await sql`
      insert into control_reviews (reassessment_id, control_id, result, comment)
      values (${id}, ${controlId}, ${result}, ${clip(review.comment, 1e3)})
    `;
	}
	await sql`
    update risks set level_after = ${stored},
      level_assessed_on = ${dates.assessedOn}, level_prev_assessed_on = ${dates.prevAssessedOn},
      updated_by = ${actor.id}, updated_at = now()
    where id = ${riskId}
  `;
	const summary = `Переоценка СУР «${risk[0].name}»: остаточный ${stored}`;
	await audit(sql, actor, "risk", riskId, "reassess", summary);
	await decide(sql, actor, "risk", riskId, "reassess", summary);
	return { id };
}
export async function fetchVisibleUniverse(userId: string) {
  const access = await fetchAccess(userId);
  if (!access.isAdmin && access.role === "owner") throw new Error("Мониторинг процессов и контролей доступен второй линии, не владельцу риска.");
  const plan = canAccessAuditPlan(access, "view.plan");
  if (!plan && !access.allows["view.universe"]) throw new Error("Для вашей роли мониторинг недоступен");
  return fetchUniverse(null, {
    incidents: access.isAdmin || Boolean(access.allows["view.incidents"]),
    events: incidentEventAccess(access).view,
    plan,
  });
}
async function fetchUniverse(sql = null, visibility = { incidents: true, events: true, plan: true }) {
	sql ??= await sqlClient();
	const processes = await sql`
    select id, name from processes where archived_at is null order by name
  `;
	const units = await sql`
    select process_id as "processId", unit_name as unit from process_units
  `;
	const links = await sql`
    select process_id as "processId", risk_id as "riskId" from risk_links
  `;
	const risks = await sql`
    select id, level_before as "levelBefore", level_after as "levelAfter" from risks where archived_at is null
  `;
	const controlMarks = await sql`
    select cl.risk_id as "riskId", cl.control_id as "controlId", coalesce(nullif(c.audit_result, ''), c.sur_result) as mark
    from control_links cl
    join controls c on c.id = cl.control_id
    where c.archived_at is null
    union
    select i.risk_id, l.target_id, coalesce(nullif(c.audit_result, ''), c.sur_result)
    from incident_links l
    join incidents i on i.id = l.incident_id
    join controls c on c.id = l.target_id
    where l.kind = 'control' and i.archived_at is null and c.archived_at is null and i.risk_id <> ''
      and ${visibility.incidents} and (i.card_kind <> 'on_event' or ${visibility.events})
  `;
	const openRecs = await sql`
    select process_id as "processId", count(*)::int as n
    from recommendations
    where archived_at is null and process_id <> '' and status not in ('Подтверждена', 'Отклонена')
    group by process_id
  `;
	const planRows = visibility.plan ? await sql`
    select i.process_id as "processId", p.name, p.status
    from audit_plan_items i
    join audit_plans p on p.id = i.plan_id
    where p.archived_at is null and coalesce(i.control_id, '') = ''
    order by p.updated_at desc
  ` : [];
	const latest = await sql`
    select distinct on (risk_id) risk_id as "riskId", residual
    from reassessments
    order by risk_id, created_at desc
  `;
	const incidents = await sql`
    select id, risk_id as "riskId", status from incidents where archived_at is null and status <> 'Требует классификации'
      and ${visibility.incidents} and (card_kind <> 'on_event' or ${visibility.events})
  `;
	const marks = new Map();
	const seenMark = new Set();
	for (const row of controlMarks) {
		const key = `${row.riskId}:${row.controlId}`;
		if (seenMark.has(key) || !row.controlId) continue;
		seenMark.add(key);
		const list = marks.get(row.riskId) ?? [];
		list.push({ controlId: row.controlId, mark: row.mark || "" });
		marks.set(row.riskId, list);
	}
	const incidentTies = await sql`
    select i.id as "incidentId", i.risk_id as "riskId", i.status,
           case when l.kind = 'subprocess' then coalesce(s.parent_id, '') else l.target_id end as "processId"
    from incident_links l
    join incidents i on i.id = l.incident_id
    left join subprocesses s on l.kind = 'subprocess' and s.id = l.target_id and s.archived_at is null
    where i.archived_at is null and i.status <> 'Требует классификации' and (l.kind = 'process' or s.id is not null)
      and ${visibility.incidents} and (i.card_kind <> 'on_event' or ${visibility.events})
  `;
  const tiesByProcess = Map.groupBy(incidentTies, row => row.processId);
  const unitsByProcess = Map.groupBy(units, row => row.processId);
  const linksByProcess = Map.groupBy(links, row => row.processId);
  const incidentsByRisk = Map.groupBy(incidents, row => row.riskId);
  const incidentsById = new Map(incidents.map((row, position) => [row.id, { row, position }]));
	const rawRisk = new Map(risks.map((item) => [item.id, item]));
	const reassessed = new Map(latest.map((item) => [item.riskId, item.residual]));
	const recCount = new Map(openRecs.map((item) => [item.processId, num(item.n)]));
	const planOf = new Map();
	for (const row of planRows) if (!planOf.has(row.processId)) planOf.set(row.processId, row);
	return processes.map((process) => {
		const linkRiskIds = (linksByProcess.get(process.id) ?? []).map(item => item.riskId);
		const ties = tiesByProcess.get(process.id) ?? [];
		const liveLinks = [...new Set(linkRiskIds.filter((id) => rawRisk.has(id)))];
		const extraRiskIds = [...new Set(ties.map((item) => item.riskId).filter((id) => id && rawRisk.has(id) && !liveLinks.includes(id)))];
		const riskIds = [...liveLinks, ...extraRiskIds];
		let residual = "";
		let source = "Нет оценки";
		let rank = 0;
		for (const riskId of riskIds) {
			const row = rawRisk.get(riskId);
			const fromSur = reassessed.get(riskId);
			const before = row?.levelBefore || "";
			const claimed = fromSur || row?.levelAfter || "";
			const applied = claimed || before ? effectiveAfter(before || claimed, claimed || before, (marks.get(riskId) ?? []).map((item) => item.mark)) : { level: "", note: "" };
			const level = applied.level;
			const next = levelRank(level);
			if (next >= rank) {
				rank = next;
				residual = level;
				source = applied.note.startsWith("Снижение не принято")
					? "Контроль не снижает"
					: fromSur ? "Переоценка СУР" : level ? "Карточка риска" : "Нет оценки";
			}
		}
    const relatedIds = new Set([
      ...liveLinks.flatMap(id => (incidentsByRisk.get(id) ?? []).map(item => item.id)),
      ...ties.map(item => item.incidentId),
    ]);
    const related = [...relatedIds].map(id => incidentsById.get(id)).filter(Boolean);
    const openIncidentIds = related.filter(({ row }) => row.status !== "Закрыт")
      .sort((a, b) => a.position - b.position).map(({ row }) => row.id);
    const unitNames = (unitsByProcess.get(process.id) ?? []).map(item => item.unit);
		const plan = planOf.get(process.id);
		const seenControl = new Set();
		const grades = [];
		for (const riskId of riskIds) {
			for (const item of marks.get(riskId) ?? []) {
				if (seenControl.has(item.controlId)) continue;
				seenControl.add(item.controlId);
				grades.push(gradeOf(item.mark));
			}
		}
		return {
			processId: process.id,
			processName: process.name,
			unitNames,
			units: unitNames.join(", "),
			residual,
			rank,
			source,
			incidentCount: related.length,
			openIncidentCount: openIncidentIds.length,
			openIncidentIds,
			riskCount: riskIds.length,
			controlCount: seenControl.size,
			works: grades.filter((grade) => grade === "works").length,
			partial: grades.filter((grade) => grade === "partial").length,
			failed: grades.filter((grade) => grade === "failed").length,
			openRecommendations: recCount.get(process.id) ?? 0,
			planName: plan ? `${plan.name} · ${plan.status}` : ""
		};
	}).sort((a, b) => b.rank - a.rank || b.openIncidentCount - a.openIncidentCount || a.processName.localeCompare(b.processName, "ru"));
}
async function fetchAuditPlans() {
	const sql = await sqlClient();
	const plans = await sql`
    select id, name, period, status, comment, author_label as "authorLabel", updated_at::text as "updatedAt",
           planned_start_on::text as "plannedStartOn", started_on::text as "startedOn", is_unplanned as "isUnplanned", due_on::text as "dueOn", completed_on::text as "completedOn", schedule_history as "scheduleHistory", submitted_on::text as "submittedOn", review_note as "reviewNote",
           program_id as "programId", kind, trigger_reason as "triggerReason",
           (select coalesce(jsonb_agg(jsonb_build_object('id', l.id::int, 'code', l.code, 'name', l.name, 'startMonth', l.start_month, 'endMonth', l.end_month) order by l.position, l.id), '[]'::jsonb)
              from audit_line_links k join audit_plan_lines l on l.id = k.line_id where k.audit_id = audit_plans.id) as lines
    from audit_plans where archived_at is null order by updated_at desc
  `;
	const items = await sql`
    select id, plan_id as "planId", process_id as "processId", process_name as "processName", unit, residual,
           source, incident_count as "incidentCount", reason, checked, result,
           control_id as "controlId", control_name as "controlName", test_name as "testName", included, method, score, critical,
           objective, methods, sources, sample, performer_id as "performerId", performer_label as "performerLabel",
           evidence, result_by_label as "resultByLabel", result_at::text as "resultAt", partial_scope as "partialScope"
    from audit_plan_items order by id
  `;
	return plans.map((plan) => ({
		...plan,
		items: items.filter((item) => item.planId === plan.id).map(({ planId: _plan, ...item }) => item)
	}));
}
function validatePlanDates(start, due) {
	const valid = (value) => typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) &&
		Number.isFinite(Date.parse(value)) && new Date(value).toISOString().slice(0, 10) === value;
	if (!valid(start) || !valid(due)) throw new Error("Укажите корректные даты начала и завершения проверки");
	if (due < start) throw new Error("Завершение проверки не может быть раньше начала");
}
/**
 * Тематическая проверка из утверждённых строк годового плана: точные даты, название, область — все процессы
 * и контроли выбранных строк или их часть. Состав строк и правила — в `audit/thematic.ts`.
 */
async function createAuditPlan(userId, input) {
	validatePlanDates(input.plannedStartOn, input.dueOn);
	const root = await sqlClient();
	const actor = await actorOf(root, userId, "act.plan", true);
	// Повтор той же формы (двойное нажатие, обрыв сети) возвращает уже созданную проверку.
	const requestKey = requestKeyOf(input.requestKey);
	const repeated = await auditByRequest(root, actor.id, requestKey);
	if (repeated) return repeated;
	return root.transaction(async (sql) => {
		const created = await planThematicAudit(sql, actor, { ...input, requestKey }, { nextId, universe: (db) => fetchUniverse(db) });
		await decide(sql, actor, "plan", created.id, "plan", `Запланирована тематическая проверка «${clip(input.name, 300)}»`);
		return created;
	}).catch(async (error) => {
		// Параллельный повтор с тем же ключом упирается в уникальный индекс — отдаём проверку первого запроса.
		const again = await auditByRequest(root, actor.id, requestKey);
		if (again) return again;
		throw error;
	});
}

async function refillPlanControls(userId, input) {
	const root = await sqlClient();
	const actor = await actorOf(root, userId, "act.plan", true);
	return root.transaction(async (sql) => {
	const planId = clip(input.planId, 40);
	const processId = clip(input.processId, 40);
	const plan = (await sql`select id from audit_plans where id = ${planId} and archived_at is null and status = 'Черновик' for update`)[0];
	if (!plan) throw new Error("План не найден");
	const head = (await sql`
    select process_name as "processName", unit, residual, source, incident_count as "incidentCount"
    from audit_plan_items
    where plan_id = ${planId} and process_id = ${processId} and coalesce(control_id, '') = ''
    limit 1
  `)[0];
	if (!head) throw new Error("Этого процесса в плане нет");
	const have = new Set((await sql`
    select control_id as "controlId" from audit_plan_items
    where plan_id = ${planId} and process_id = ${processId} and coalesce(control_id, '') <> ''
  `).map((row) => row.controlId));
	const controls = await sql`
    select distinct c.id as id, c.name as name
    from risk_links rl
    join control_links cl on cl.risk_id = rl.risk_id
    join controls c on c.id = cl.control_id and c.archived_at is null
    where rl.process_id = ${processId}
    order by c.name
  `;
	// Проверка из строк плана берёт контроли только из утверждённой области этих строк.
	const allowed = await auditAllowedScope(sql, planId);
	let added = 0;
	for (const control of controls) {
		if (have.has(control.id)) continue;
		if (allowed && !allowed.get(processId)?.has(control.id)) continue;
		await sql`
      insert into audit_plan_items (
        plan_id, process_id, process_name, unit, residual, source, incident_count, reason, control_id, control_name
      ) values (
        ${planId}, ${processId}, ${head.processName}, ${head.unit}, ${head.residual}, ${head.source}, ${head.incidentCount},
        ${`Состав восстановлен из текущих связей: ${control.name}`}, ${control.id}, ${control.name}
      )
    `;
		added += 1;
	}
	if (added) await decide(sql, actor, "plan", planId, "refill", `План тестирования: восстановлено контролей по процессу «${head.processName}» — ${added}`);
	return { added };
	});
}
async function approveAuditPlan(userId, id) {
	const root = await sqlClient();
	const actor = await actorOf(root, userId, "act.review", true);
	return root.transaction(async (sql) => {
	const planId = clip(id, 40);
	await sql`select id from audit_plans where id = ${planId} for update`;
	// У каждого включённого теста должны быть задача проверки, метод и исполнитель.
	const gaps = await testPlanGaps(sql, planId);
	if (gaps.length) throw new Error(`Заполните тесты перед утверждением: ${gaps.slice(0, 5).join("; ")}${gaps.length > 5 ? ` и ещё ${gaps.length - 5}` : ""}`);
	const rows = await sql`
    update audit_plans set status = 'Утверждён', updated_at = now()
    where id = ${planId} and archived_at is null and status = 'Черновик'
      and planned_start_on is not null and due_on is not null and due_on >= planned_start_on
      and exists (select 1 from audit_plan_items i where i.plan_id = audit_plans.id and i.included and (i.control_id <> '' or i.test_name <> ''))
      and not exists (
        select 1 from audit_plan_items head where head.plan_id = audit_plans.id and head.control_id = '' and head.test_name = ''
          and not exists (select 1 from audit_plan_items t where t.plan_id = head.plan_id and t.process_id = head.process_id
            and t.included and (t.control_id <> '' or t.test_name <> ''))
      ) returning name
  `;
	if (!rows[0]) throw new Error("Утвердить можно черновик с датами и хотя бы одним включённым тестом для каждого процесса");
	await decide(sql, actor, "plan", planId, "approve", `Утверждён план тестирования проверки «${rows[0].name}»`);
	await audit(sql, actor, "plan", planId, "approve", `Утверждён план «${rows[0].name}». Это карта проверок на период, отдельный файл не формируется.`);
	});
}
async function startAuditPlan(userId, id) {
	const root = await sqlClient();
	const actor = await actorOf(root, userId, "act.plan", true);
	return root.transaction(async (sql) => {
	await assertAuditMayStart(sql, id);
	const rows = await sql`
    update audit_plans set started_on = (now() at time zone 'Europe/Moscow')::date, updated_at = now()
    where id = ${id} and status = 'Утверждён' and archived_at is null and started_on is null
    returning name, started_on::text as "startedOn"
  `;
	if (!rows[0]) throw new Error("Начать можно только утверждённую проверку без даты старта");
	await decide(sql, actor, "plan", id, "start", `Начата проверка «${rows[0].name}» (${rows[0].startedOn})`);
	await audit(sql, actor, "plan", id, "start", `Начата проверка «${rows[0].name}»`);
	});
}
async function changeAuditPlan(userId, input) {
	const root = await sqlClient();
	const actor = await actorOf(root, userId, ["complete", "return"].includes(input.action) ? "act.review" : "act.plan", true);
	return root.transaction(async (sql) => {
	const id = clip(input.planId, 40);
	const note = clip(input.note, 2000).trim();
	await sql`select id from audit_plans where id = ${id} for update`;
	let rows;
	let inProgram = false;
	let summary = "";
	switch (input.action) {
		case "design":
			summary = (await saveTestDesign(sql, input)).summary;
			rows = [{ id }];
			break;
		case "add-control":
			summary = (await addBaseControl(sql, input)).summary;
			rows = [{ id }];
			break;
		case "reschedule":
			validatePlanDates(input.start, input.due);
			if (!note || !input.start || !input.due) throw new Error("Укажите обе даты и причину переноса");
			// Проверка годового плана: перенос пишется в журнал плана (его видно и на странице проверки).
			inProgram = await noteAuditChange(sql, actor, id, note, `Перенос дат тематической проверки ${id} на ${input.start} — ${input.due}`);
			rows = await sql`
        update audit_plans set planned_start_on = ${input.start}::date, due_on = ${input.due}::date,
          schedule_history = schedule_history || jsonb_build_array(jsonb_build_object(
            'start', planned_start_on, 'due', due_on, 'newStart', ${input.start}::text,
            'newDue', ${input.due}::text, 'note', ${note}::text, 'actor', ${actor.label}::text, 'at', now())),
          updated_at = now()
        where id = ${id} and archived_at is null and completed_on is null returning id`;
			break;
		case "add-test":
			if (!note) throw new Error("Укажите название теста");
			if (!clip(input.processId, 40)) throw new Error("Произвольный тест добавляют к процессу проверки");
			rows = await sql`
        insert into audit_plan_items (plan_id, process_id, process_name, test_name)
        select i.plan_id, i.process_id, i.process_name, ${note}
        from audit_plan_items i join audit_plans p on p.id = i.plan_id
        where p.id = ${id} and p.archived_at is null and p.status = 'Черновик'
          and i.process_id = ${input.processId} and i.control_id = '' and i.test_name = ''
        limit 1 returning id`;
			break;
		case "critical":
		case "include":
			rows = await sql`
        update audit_plan_items i set included = case when ${input.action} = 'include' then ${input.included === true} else included end,
          critical = case when ${input.action} = 'critical' then ${input.included === true} else critical end
        from audit_plans p where i.plan_id = p.id and p.id = ${id} and i.id = ${input.itemId}
          and p.archived_at is null and p.status = 'Черновик'
          and (i.control_id <> '' or i.test_name <> '') returning i.id`;
			break;
		case "return":
			if (!note) throw new Error("Укажите замечания для доработки");
			rows = await sql`update audit_plans set submitted_on = null, submitted_by = '', review_note = ${note}, updated_at = now()
        where id = ${id} and submitted_on is not null and completed_on is null and archived_at is null returning id`;
			break;
		case "submit":
		case "complete":
			rows = await sql`
        update audit_plans p set
          completed_on = case when ${input.action} = 'complete' then (now() at time zone 'Europe/Moscow')::date else null end,
          submitted_on = case when ${input.action} = 'submit' then now() else submitted_on end,
          submitted_by = case when ${input.action} = 'submit' then ${actor.id} else submitted_by end,
          review_note = '', updated_at = now()
        where p.id = ${id} and p.archived_at is null and p.started_on is not null and p.completed_on is null and p.status = 'Утверждён'
          and ((${input.action} = 'submit' and p.submitted_on is null)
            or (${input.action} = 'complete' and p.submitted_on is not null))
          and exists (select 1 from audit_plan_items i where i.plan_id = p.id and i.included and (i.control_id <> '' or i.test_name <> ''))
          and not exists (select 1 from audit_plan_items i where i.plan_id = p.id and i.included
            and (i.control_id <> '' or i.test_name <> '')
            and (i.checked not in ('Проверен', 'Не проверялся') or trim(i.result) = ''
              or (i.checked = 'Проверен' and (i.score is null or trim(i.method) = ''))))
        returning id`;
			break;
		default: throw new Error("Неизвестное действие");
	}
	if (!rows.length) throw new Error("Действие недоступно. Проверьте статус и заполнение тестов");
	if (input.action === "complete") {
		// Оценка контрольной среды фиксируется вместе с согласованием результатов.
		await storeAuditScores(sql, id);
		const marks = await sql`
      select i.control_id as id, max(i.score)::int as score
      from audit_plan_items i join controls c on c.id = i.control_id and c.archived_at is null
      where i.plan_id = ${id} and i.included and i.checked = 'Проверен' and i.score is not null
      group by i.control_id order by i.control_id`;
		for (const mark of marks) {
			await applyControlMarks(sql, actor, { id: mark.id,
				surResult: ["Результативный", "Частично результативный", "Нерезультативный"][mark.score] });
		}
	}
	if (["submit", "return", "complete"].includes(input.action)) await decide(sql, actor, "plan", id, input.action,
		({ submit: "Результаты проверки переданы руководителю СУРиВК", return: `Результаты возвращены на доработку: ${note}`, complete: "Результаты проверки согласованы руководителем СУРиВК" })[input.action]);
	else if (summary) await decide(sql, actor, "plan", id, input.action, summary);
	else if (!inProgram) await decide(sql, actor, "plan", id, input.action, await planChangeSummary(sql, input, note));
	await audit(sql, actor, "plan", id, input.action, note || ({ submit: "Результаты переданы руководителю СУРиВК", complete: "Результаты согласованы руководителем СУРиВК; проверка завершена" }[input.action] ?? "Обновлена проверка"));
	});
}
/** Текст записи журнала решений для правки плана тестирования и переноса сроков. */
async function planChangeSummary(sql, input, note) {
	if (input.action === "reschedule") return `Сроки проверки перенесены на ${input.start} — ${input.due}. Причина: ${note}`;
	if (input.action === "add-test") return `В план тестирования добавлен тест «${note}»`;
	const item = (await sql`
    select coalesce(nullif(test_name, ''), control_name) as name from audit_plan_items where id = ${input.itemId}
  `)[0]?.name || `строка ${input.itemId}`;
	if (input.action === "include") return `${input.included === true ? "Включён в план тестирования" : "Исключён из плана тестирования"}: «${item}»`;
	return `${input.included === true ? "Отмечен как критичный" : "Снята отметка критичного"}: «${item}»`;
}
async function recordPlanCheck(userId, input) {
	const root = await sqlClient();
	const actor = await actorOf(root, userId, "act.plan", true);
	return root.transaction(async (sql) => {
	const itemId = Number(input.itemId);
	const checked = clip(input.checked, 40);
	const result = clip(input.result, 2000).trim();
	const method = clip(input.method, 2000).trim();
	const score = [0, 1, 2].includes(input.score) ? input.score : null;
	const evidence = clip(input.evidence, 4000).trim();
	if (!result || (checked === "Проверен" && (!method || score === null)) ||
		!["Проверен", "Не проверялся"].includes(checked)) throw new Error("Заполните оценку, как проверяли и результат либо укажите причину пропуска");
	await sql`select p.id from audit_plans p join audit_plan_items i on i.plan_id = p.id
    where i.id = ${itemId} for update of p`;
	const rows = await sql`
    update audit_plan_items i set checked = ${checked}, result = ${result}, method = ${method},
      score = ${checked === "Проверен" ? score : null},
      evidence = case when ${input.evidence !== undefined} then ${evidence} else i.evidence end,
      result_by = ${actor.id}, result_by_label = ${actor.label}, result_at = now()
    from audit_plans p
    where i.id = ${itemId} and i.plan_id = p.id and i.included and (i.control_id <> '' or i.test_name <> '')
      and p.archived_at is null and p.started_on is not null and p.completed_on is null and p.submitted_on is null and p.status = 'Утверждён'
    returning i.process_name as "processName", coalesce(nullif(i.test_name, ''), i.control_name) as "controlName", p.id as "planId"
  `;
	if (!rows[0]) throw new Error("Строка плана не найдена");
	const what = rows[0].controlName || rows[0].processName;
	await decide(sql, actor, "plan", rows[0].planId, "check", `Записан результат теста «${what}»: ${checked || "без отметки"}${checked === "Проверен" ? `, оценка ${score}` : ""}`);
	await audit(sql, actor, "plan", String(itemId), "check", `Проверка «${what}»: ${checked || "без отметки"}`);
	});
}
async function fetchRecommendations() {
	return (await sqlClient())`
    select r.id, r.title, r.body, r.owner, r.owner_employee_id as "ownerEmployeeId", r.due_on as "dueOn", r.status, r.pyrus_ref as "pyrusRef",
           r.process_id as "processId", r.risk_id as "riskId", r.risk_level as "riskLevel", r.test_id as "testId",
           r.followup_note as "followupNote", r.verified_on::text as "verifiedOn",
           coalesce(p.name, '') as "processName", coalesce(k.name, '') as "riskName",
           r.audit_id as "auditId", coalesce(a.name, '') as "auditName",
           r.continuity_line_id::int as "continuityLineId",
           r.author_label as "authorLabel", r.updated_at::text as "updatedAt"
    from recommendations r
    left join processes p on p.id = r.process_id
    left join risks k on k.id = r.risk_id
    left join audit_plans a on a.id = r.audit_id
    where r.archived_at is null order by r.updated_at desc
  `;
}
async function saveRecommendation(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.plan");
	const title = clip(input.title, 300);
	if (!title) throw new Error("Укажите рекомендацию");
	let id = clip(input.id, 40);
	const body = clip(input.body, 4000);
	const ownerText = clip(input.owner, 200);
	const dueOn = clip(input.dueOn, 40);
	const riskLevel = clip(input.riskLevel, 40);
	const followupNote = clip(input.followupNote, 2000).trim();
	const testId = Number.isInteger(input.testId) && input.testId > 0 ? input.testId : null;
	if (!dueOn || !["Высокий", "Средний", "Низкий"].includes(riskLevel)) {
		throw new Error("Укажите срок и уровень риска рекомендации");
	}
	validatePlanDates(dueOn, dueOn);
	const status = clip(input.status, 80) || "Открыта";
	if (!["Открыта", "В работе", "Выполнена", "Подтверждена", "Отклонена"].includes(status)) throw new Error("Неизвестный статус рекомендации");
	const before = id ? (await sql`
    select status, due_on as "dueOn", followup_note as "followupNote", created_by as "createdBy", audit_id as "auditId", continuity_line_id::int as "continuityLineId"
    from recommendations where id = ${id} and archived_at is null
  `)[0] ?? null : null;
	// Закрытие рекомендации (подтверждение исполнения или отклонение) — решение руководителя СУРиВК.
	const CLOSED = ["Подтверждена", "Отклонена"];
	const closing = CLOSED.includes(status) && before?.status !== status;
	if (closing || CLOSED.includes(before?.status ?? "")) await actorOf(sql, userId, "act.review");
	// Руководитель СУРиВК может закрыть и свою рекомендацию; решение пишется в историю с его именем.
	if (closing && !before) throw new Error("Сначала сохраните рекомендацию, затем закройте её");
	if (status === "Подтверждена" && (!id || !followupNote)) throw new Error("Для постконтроля укажите результат проверки исполнения");
	if (status === "Отклонена" && closing && !followupNote) throw new Error("Укажите, почему рекомендация отклонена");
	if (status === "Подтверждена" && closing && before?.status !== "Выполнена") throw new Error("Подтвердить можно выполненную рекомендацию: сначала переведите её в статус «Выполнена» для постконтроля");
	const dueReason = clip(input.dueReason, 2000).trim();
	if (before && before.dueOn !== dueOn && !dueReason) throw new Error("Укажите причину переноса срока рекомендации");
	const pyrusRef = clip(input.pyrusRef, 200);
	let owner = ownerText;
	let ownerEmployeeId = null;
	if (Object.prototype.hasOwnProperty.call(input, "ownerEmployeeId")) {
		const previous = id ? (await sql`select owner_employee_id as id from recommendations where id = ${id}`)[0]?.id || "" : "";
		const person = await assignedEmployee(sql, input.ownerEmployeeId, ownerText, previous);
		owner = person.name;
		ownerEmployeeId = person.id;
	} else if (id) ownerEmployeeId = (await sql`select owner_employee_id as id from recommendations where id = ${id}`)[0]?.id || null;
	const current = id ? (await sql`select process_id as "processId", risk_id as "riskId" from recommendations where id = ${id}`)[0] : null;
	const linkedTest = testId ? (await sql`
    select i.process_id as "processId", i.plan_id as "auditId" from audit_plan_items i join audit_plans p on p.id = i.plan_id
    where i.id = ${testId} and p.archived_at is null and i.included and i.checked = 'Проверен' and i.score > 0
  `)[0] : null;
	if (testId && !linkedTest) throw new Error("Тест с замечанием не найден");
	const processId = linkedTest?.processId ?? (input.processId === undefined ? current?.processId ?? "" : clip(input.processId, 40));
	const riskId = input.riskId === undefined ? current?.riskId ?? "" : clip(input.riskId, 40);
	const askedAudit = clip(input.auditId, 40);
	if (askedAudit && !(await sql`select id from audit_plans where id = ${askedAudit} and archived_at is null`)[0]) throw new Error("Проверка не найдена");
	const auditId = linkedTest?.auditId ?? (askedAudit || before?.auditId || null);
  const continuityLineId = before?.continuityLineId ?? input.continuityLineId ?? null;
  if (input.continuityLineId != null && !before?.continuityLineId) {
    if (!continuityAccess(await fetchEffectiveAccess(userId)).exercise) {
      throw new Error("Для вашей роли работа с испытаниями непрерывности недоступна");
    }
    if (id || auditId || testId || !Number.isSafeInteger(continuityLineId) || continuityLineId < 1 ||
      !(await sql`select l.id from audit_plan_lines l join continuity_exercise_results e on e.line_id = l.id and e.completed_on is not null
        join audit_programs p on p.id = l.program_id and p.archived_at is null
        join continuity_plans c on c.id = l.continuity_plan_id and c.status <> 'archived'
        where l.id = ${continuityLineId} and l.archived_at is null
          and (${processId} = '' or exists (select 1 from audit_plan_line_scope s where s.line_id = l.id and s.process_id = ${processId}))`).length) {
      throw new Error("Выберите завершённое испытание и процесс из его области");
    }
  }
	if (!id) {
		id = await nextId(sql, "REC");
		await sql`
      insert into recommendations (id, title, body, owner, owner_employee_id, due_on, status, pyrus_ref, process_id, risk_id, author_label, created_by, risk_level, test_id, audit_id, continuity_line_id)
      values (${id}, ${title}, ${body}, ${owner}, ${ownerEmployeeId}, ${dueOn}, ${status}, ${pyrusRef}, ${processId}, ${riskId}, ${actor.label}, ${actor.id}, ${riskLevel}, ${testId}, ${auditId}, ${continuityLineId})
    `;
	} else {
		await sql`
      update recommendations set title = ${title}, body = ${body}, owner = ${owner}, owner_employee_id = ${ownerEmployeeId}, due_on = ${dueOn},
        status = ${status}, pyrus_ref = coalesce((select nullif(task_id, '') from pyrus_recommendation_sync where recommendation_id = ${id}), ${pyrusRef}), process_id = ${processId}, risk_id = ${riskId}, risk_level = coalesce(nullif(${riskLevel}, ''), risk_level),
        followup_note = case when ${input.followupNote !== undefined} then ${followupNote} else followup_note end,
        verified_on = case when ${status} = 'Подтверждена' then coalesce(verified_on, current_date) else null end,
        audit_id = ${auditId}, updated_at = now()
      where id = ${id} and archived_at is null
    `;
	}
	const followupAfter = input.followupNote !== undefined ? followupNote : before?.followupNote ?? "";
	await recordRecommendationEvents(sql, actor, id, before, { status, dueOn, followupNote: followupAfter, dueReason });
	if (closing) await decide(sql, actor, "recommendation", id, "close", `Рекомендация «${title}»: ${status}${followupNote ? `. ${followupNote}` : ""}`);
	else await decide(sql, actor, "recommendation", id, before ? "update" : "create", recommendationChangeSummary(title, before, { status, dueOn, followupNote: followupAfter }));
	if (followupNote) await audit(sql, actor, "recommendation", id, "followup", followupNote);
	return { id };
}
function recommendationChangeSummary(title, before, after) {
	if (!before) return `Создана рекомендация «${title}»: ${after.status}, срок ${after.dueOn}`;
	const parts = [];
	if (before.status !== after.status) parts.push(`статус ${before.status} → ${after.status}`);
	if (before.dueOn !== after.dueOn) parts.push(`срок ${before.dueOn} → ${after.dueOn}`);
	if (after.followupNote && after.followupNote !== before.followupNote) parts.push(`постконтроль: ${clip(after.followupNote, 300)}`);
	return `Рекомендация «${title}» изменена${parts.length ? `: ${parts.join("; ")}` : ""}`;
}
async function saveControlMarks(userId, input) {
	const sql = await sqlClient();
	const actor = await actorOf(sql, userId, "act.mark");
	return applyControlMarks(sql, actor, input);
}
async function applyControlMarks(sql, actor, input) {
	const id = clip(input.id, 40);
	const current = (await sql`
    select name, sur_result as "surResult", audit_result as "auditResult",
           sur_assessed_on as "surAssessedOn", sur_prev_assessed_on as "surPrevAssessedOn",
           audit_assessed_on as "auditAssessedOn", audit_prev_assessed_on as "auditPrevAssessedOn"
    from controls where id = ${id} and archived_at is null for update
  `)[0];
	if (!current) throw new Error("Контроль не найден");
	const surResult = input.surResult === undefined ? current.surResult || "" : clip(input.surResult, 2000);
	const auditResult = input.auditResult === undefined ? current.auditResult || "" : clip(input.auditResult, 2000);
	const today = new Date().toISOString().slice(0, 10);
	const surDates = surResult !== (current.surResult || "")
		? shiftAssessed(current.surAssessedOn || "", current.surPrevAssessedOn || "", today)
		: { assessedOn: current.surAssessedOn || "", prevAssessedOn: current.surPrevAssessedOn || "" };
	const auditDates = auditResult !== (current.auditResult || "")
		? shiftAssessed(current.auditAssessedOn || "", current.auditPrevAssessedOn || "", today)
		: { assessedOn: current.auditAssessedOn || "", prevAssessedOn: current.auditPrevAssessedOn || "" };
	await sql`
    update controls set sur_result = ${surResult}, audit_result = ${auditResult},
      sur_assessed_on = ${surDates.assessedOn}, sur_prev_assessed_on = ${surDates.prevAssessedOn},
      audit_assessed_on = ${auditDates.assessedOn}, audit_prev_assessed_on = ${auditDates.prevAssessedOn},
      updated_by = ${actor.id}, updated_at = now()
    where id = ${id}
  `;
	const linked = await sql`
    select r.id, r.level_before as "levelBefore", r.level_after as "levelAfter"
    from control_links l join risks r on r.id = l.risk_id
    where l.control_id = ${id} and r.archived_at is null
  `;
	for (const risk of linked) {
		const marks = await sql`
      select coalesce(nullif(c.audit_result, ''), c.sur_result) as mark
      from control_links l join controls c on c.id = l.control_id
      where l.risk_id = ${risk.id} and c.archived_at is null
    `;
		const next = effectiveAfter(risk.levelBefore || "", risk.levelAfter || "", marks.map((row) => row.mark || "")).level;
		if (next && next !== risk.levelAfter) {
			const prior = (await sql`select level_assessed_on as "on", level_prev_assessed_on as "prev" from risks where id = ${risk.id}`)[0];
			const dates = shiftAssessed(prior?.on || "", prior?.prev || "", today);
			await sql`
        update risks set level_after = ${next}, level_assessed_on = ${dates.assessedOn},
          level_prev_assessed_on = ${dates.prevAssessedOn}, updated_by = ${actor.id}, updated_at = now()
        where id = ${risk.id}
      `;
		}
	}
	await audit(sql, actor, "control", id, "assess", `Оценка контроля «${current.name}»`);
	if (surResult !== (current.surResult || "") || auditResult !== (current.auditResult || "")) {
		await queueAcceptanceSignal(sql, actor, {
			reason: "control",
			sourceKey: `control:${id}:${surResult}:${auditResult}`,
			riskIds: linked.map((risk) => risk.id),
		});
	}
}
async function fetchDecisions(userId) {
	const access = await fetchEffectiveAccess(userId);
	return (await sqlClient())`
    select id, entity, entity_id as "entityId", kind, summary, actor_label as "actorLabel", created_at::text as "createdAt"
    from decision_log where ${access.isAdmin} or (
      entity = any(${visibleJournalEntities(access)}::text[])
      and (${access.role !== "owner"} or actor_id = ${userId})
      and (${Boolean(access.allows["view.transfers"])} or kind <> 'transfer')
      and (${canReadLinkHistory(access)} or kind not in ('link', 'unlink'))
      and kind not in ('accept', 'sign')
      and (kind not like 'bia-%' or ${Boolean(access.allows["view.bia"])})
    )
    order by id desc limit 30
  `;
}
async function fetchArchive(userId) {
	const sql = await sqlClient();
	if (!(await fetchAccess(userId)).isAdmin) return [];
	const chunks = [];
	for (const item of [
		{
			kind: "subprocess",
			table: "subprocesses"
		},
		{
			kind: "process",
			table: "processes"
		},
		{
			kind: "risk",
			table: "risks"
		},
		{
			kind: "control",
			table: "controls"
		},
		{
			kind: "kri",
			table: "kris"
		},
		{
			kind: "it",
			table: "it_systems"
		},
		{
			kind: "os",
			table: "outsource"
		},
		{
			kind: "ai",
			table: "ai_uses"
		},
		{
			kind: "incident",
			table: "incidents"
		},
		{
			kind: "plan",
			table: "audit_plans"
		}
	]) {
		const rows = await sql.query(`select id, name, archived_at::text as "archivedAt" from ${item.table} where archived_at is not null order by archived_at desc`);
		chunks.push(...rows.map((row) => ({
			kind: item.kind,
			id: row.id,
			name: row.name,
			archivedAt: row.archivedAt
		})));
	}
	const transfers = await sql`
    select id, contract as name, archived_at::text as "archivedAt"
    from transfers where archived_at is not null order by archived_at desc
  `;
	chunks.push(...transfers.map((row) => ({
		kind: "transfer",
		id: row.id,
		name: row.name,
		archivedAt: row.archivedAt
	})));
	return chunks;
}
async function restoreEntity(userId, kind, id) {
	const sql = await sqlClient();
	if (!(await fetchAccess(userId)).isAdmin) throw new Error("Вернуть из архива может администратор");
	const table = ARCHIVE_TABLE[kind];
	if (!table) throw new Error("Неизвестный тип записи");
	const actor = await actorOf(sql, userId, "none");
	const restore = async db => {
    await db.query(`update ${table} set archived_at = null, archived_by = '' where id = $1`, [id]);
    const summary = `Возвращено из архива: ${await rowName(db, kind, id) || id}`;
    await audit(db, actor, kind, id, "restore", summary);
    await decide(db, actor, kind, id, "restore", summary);
  };
  if (kind === "incident") {
    const { checkEventRestore } = await import("@/lib/registry/on/events-data");
    return sql.transaction(async tx => {
      await checkEventRestore(tx, id);
      await restore(tx);
    });
  }
  await restore(sql);
}

async function fetchAssessWindow(userId) {
	const sql = await sqlClient();
	const access = await fetchAccess(userId);
	const rows = await sql`select key, value from app_settings where key in ('assess_from', 'assess_due')`;
	const map = Object.fromEntries(rows.map((row) => [row.key, row.value]));
	return {
		from: map.assess_from || "",
		due: map.assess_due || "",
		canSet: Boolean(access.isAdmin || ["sur", "sur_head"].includes(access.role))
	};
}
async function saveAssessWindow(userId, input) {
	const access = await fetchAccess(userId);
	if (!access.isAdmin && !["sur", "sur_head"].includes(access.role)) throw new Error("Срок самооценки ставит администратор или сотрудник СУР");
	const from = clip(input.from, 40);
	const due = clip(input.due, 40);
	if (due && !/^\d{4}-\d{2}-\d{2}$/.test(due)) throw new Error("Срок укажите как ГГГГ-ММ-ДД");
	if (from && !/^\d{4}-\d{2}-\d{2}$/.test(from)) throw new Error("Начало цикла укажите как ГГГГ-ММ-ДД");
	const sql = await sqlClient();
	await sql`
    insert into app_settings (key, value) values ('assess_from', ${from})
    on conflict (key) do update set value = ${from}
  `;
	await sql`
    insert into app_settings (key, value) values ('assess_due', ${due})
    on conflict (key) do update set value = ${due}
  `;
}
async function clearRegistry(userId, phrase) {
	const access = await fetchAccess(userId);
	if (!access.isAdmin) throw new Error("Очистить реестр может только администратор");
	if (phrase !== "ОЧИСТИТЬ") throw new Error("Чтобы очистить реестр, напишите ОЧИСТИТЬ");
	const sql = await sqlClient();
	await sql`delete from audit_plan_lines where continuity_plan_id is not null`;
	const tables = [
		"assess_work_rows", "assess_tasks", "assess_campaigns",
		"assess_history", "assess_results", "assess_rows", "assess_registries", "assess_periods",
    "stress_findings", "stress_protocols", "stress_runs", "continuity_plans", "report_packs", "stress_scenarios",
		"control_reviews", "reassessments", "acceptance_acts", "acceptances", "transfers", "incident_links", "incidents",
		"audit_plan_items", "audit_plans", "recommendations", "decision_log", "framework_tag_batches", "work_drafts", "ai_uses",
		"continuity_impact_tasks", "continuity_consolidations",
		"expert_request_events", "expert_requests",
		"route_events", "route_participants", "route_cases",
		"acceptance_review_signals", "acceptance_signers", "acceptance_document_links",
		"acceptance_review_tasks", "acceptance_document_events", "acceptance_document_risks", "acceptance_documents",
		"control_it_links", "control_process_links", "control_links", "kri_links", "risk_links", "it_links", "os_links", "process_members", "process_units",
		"assessments", "subprocesses", "process_tech_codes", "process_dependencies", "processes", "risks", "controls", "kris", "it_systems", "outsource", "pyrus_links",
		"public_endpoints", "cloud_solutions", "tech_process_profiles", "on_thresholds", "on_level_determinations", "appetite_plan_signals", "risk_appetite_versions",
		"contracts", "counterparties", "unit_links"
	];
	for (const table of tables) await sql.query(`delete from ${table}`);
	await audit(sql, await actorOf(sql, userId), "import", "registry", "clear", "Администратор очистил реестр для теста");
}

export { changeAuditPlan, readWorkbook, workbookFile, addAdmin, addDictionary, addOrg, approveAuditPlan, archiveEntity, assignRole, setExpertProfile, listExpertQueue, saveExpertRequest, answerExpertRequest, reassignExpertRequest, saveEmployee, setEmployeeActive, saveCounterparty, saveContract, buildRegistryFile, buildTemplateFile, clearRegistry, createAuditPlan, deleteAi, deleteAsset, deleteControl, deleteKri, deleteProcess, deleteRisk, deleteSubprocess, deleteTransfer, fetchAccess, fetchAi, fetchArchive, fetchAssessWindow, fetchAssets, fetchAuditPlans, fetchCatalogs, fetchControls, fetchDecisions, fetchDraft, fetchIncidents, fetchKris, fetchOverview, fetchProcess, fetchProcesses, fetchQuality, listAcceptanceDocuments, listAcceptanceRegistry, saveAcceptanceDocument, openAcceptanceReview, closeAcceptanceReview, fetchRecommendations, fetchReports, fetchRisk, fetchRisks, fetchUniverse, importProcesses, importWorkbookFile, linkAsset, linkControlProcess, unlinkControlProcess, linkControlSystem, linkControlToRisk, linkKriToRisk, linkRiskProcess, listTransfers, purgeEntity, recordAcceptanceAct, recordPlanCheck, refillPlanControls, removeAdmin, removeDictionary, removeOrg, renameDictionary, restoreEntity, saveAcceptance, saveAi, saveAssessWindow, saveAsset, saveControl, saveControlMarks, saveDraft, saveIncident, saveKri, saveProcess, saveProcessCard, saveReassessment, saveRecommendation, saveRisk, saveRiskCard, saveAnchoredCard, saveControlCard, saveKriCard, saveAssetCard, saveRoleGrants, saveSubprocess, saveTransfer, setRiskStatus, searchAssess, linkAssessUnit, startAuditPlan, submitAssessment, unlinkAsset, unlinkControl, unlinkControlSystem, unlinkKri, unlinkRiskProcess, claimRecord, finishProcessAssessment };




export async function listReferenceRows(bound = undefined, includeEmployees = true): Promise<ReferenceRow[]> {
	const sql = bound ?? await sqlClient();
	const kinds = REFERENCE_GROUPS.filter(group => group.kind !== "employee").map(group => group.kind);
	const dictionaries = await sql`
		select d.id::text as id, d.kind,
			case when d.kind = 'risk_subtype' and strpos(d.value, '|') > 0
				then substr(d.value, strpos(d.value, '|') + 1) else d.value end as name,
			coalesce(d.ref_parent_id::text, '') as parent,
			d.ref_active as active, d.ref_version as version,
			d.ref_changed_at::text as "changedAt", d.ref_changed_by as "changedBy"
		from dictionaries d
		where d.kind = any(${kinds}::text[])
		order by d.kind, d.value
	`;
	if (!includeEmployees) return dictionaries;
	const employees = await sql`
		select e.id, 'employee' as kind, e.name, coalesce(d.id::text, '') as parent,
			not e.local_block as active, e.ref_version as version,
			e.ref_changed_at::text as "changedAt", e.ref_changed_by as "changedBy",
			jsonb_build_object('email', e.email, 'title', e.title, 'unitName', e.unit,
				'provider', e.provider, 'externalId', coalesce(x.external_id, e.external_key),
				'state', e.source_state, 'available', e.active) as employee
		from employees e left join dictionaries d on d.kind = 'unit' and d.value = e.unit
		left join lateral (
			select external_id from employee_external_identities where employee_id = e.id
			order by (connection_id = ${process.env.EMPLOYEE_SOURCE_ID ?? ""}) desc, connection_id, external_id limit 1
		) x on true
		order by e.name, e.id
	`;
	return [...employees, ...dictionaries];
}

export async function editReferenceRows(userId: string, input: ReferenceInput[], origin: "table" | "xlsx", confirmation?: string) {
	const access = await fetchAccess(userId);
	if (!access.isAdmin && (!access.allows["view.refs"] || !["sur", "sur_head"].includes(access.role))) {
		throw new Error("Нет права изменять один из справочников в пакете");
	}
	const root = await sqlClient();
	const run = async (sql) => {
		const employeeRows = input.some(row => row.kind === "employee");
		if (employeeRows && !access.isAdmin) throw new Error("Сотрудников изменяет администратор");
		const current = await listReferenceRows(sql, employeeRows);
		const allowLocal = !process.env.EMPLOYEE_SOURCE || process.env.EMPLOYEE_DIRECTORY_MODE !== "centralized";
		const plan = planReferences(current, input, allowLocal);
		for (const change of plan.changes) {
			if (!canEditReference(access.role, access.isAdmin, change.after.kind)) {
				plan.errors.push(`${change.line} · Справочник · Для вашей роли доступен только просмотр.`);
			}
		}
		const confirmationKey = createHash("sha256").update(JSON.stringify({ userId, input, plan })).digest("hex");
		if (origin === "xlsx" && confirmation === undefined) return { ...plan, confirmationKey, applied: false };
		if (origin === "xlsx" && confirmation !== confirmationKey) throw new Error("Данные изменились. Повторите предпросмотр.");
		if (plan.errors.length || !plan.changes.length) return { ...plan, confirmationKey, applied: false };

		const latest = new Map(current.map(row => [row.id, row]));
		for (const { after } of plan.changes) latest.set(after.id, after);
		const movedTypes = new Map<string, string>();
		const movedSubtypes = new Map<string, [string, string]>();
		const parentName = (rows, id) => rows.get(id)?.name ?? "";
		// Batch simple inserts/status changes. Renames retain ordered propagation to linked records.
		const hasRenames = plan.changes.some(({ before, after }) => before && before.name !== after.name);
		const simple = hasRenames ? [] : plan.changes.filter(({ before, after }) => after.kind !== "employee" && after.kind !== "risk_subtype" && (!before || before.name === after.name));
		const simpleSet = new Set(simple.map(change => change.after));
		for (let offset = 0; offset < simple.length; offset += 500) {
			const batch = simple.slice(offset, offset + 500);
			const inserts = batch.filter(change => !change.before).map(({ after }) => ({ kind: after.kind, name: after.name, active: after.active }));
			const updates = batch.filter(change => change.before).map(({ before, after }) => ({ id: before.id, active: after.active }));
			if (inserts.length) {
				const created = await sql`insert into dictionaries (kind, value, ref_active, ref_changed_by)
					select x.kind, x.name, x.active, ${userId} from jsonb_to_recordset(${JSON.stringify(inserts)}::jsonb)
					as x(kind text, name text, active boolean) returning id::text as id, kind, value`;
				const ids = new Map(created.map(row => [JSON.stringify([row.kind, row.value]), row.id]));
				for (const { before, after } of batch) if (!before) after.id = ids.get(JSON.stringify([after.kind, after.name]));
			}
			if (updates.length) await sql`update dictionaries d set ref_active = x.active, ref_changed_by = ${userId}
				from jsonb_to_recordset(${JSON.stringify(updates)}::jsonb) as x(id int, active boolean) where d.id = x.id`;
		}

		for (const { before, after } of plan.changes) {
			if (simpleSet.has(after)) continue;
			if (after.kind === "risk_type" && before && before.name !== after.name) movedTypes.set(before.name, after.name);
			if (after.kind === "risk_subtype" && before?.parent && (before.name !== after.name || before.parent !== after.parent)) {
				const previousParent = current.find(row => row.id === before.parent)?.name ?? "";
				movedSubtypes.set(JSON.stringify([previousParent, before.name]), [parentName(latest, after.parent), after.name]);
			}
			if (after.kind === "risk_subtype" || after.kind === "employee") continue;
			if (before) {
				await sql`update dictionaries set value = ${after.name}, ref_active = ${after.active}, ref_changed_by = ${userId}
					where id = ${before.id}::int`;
				if (before.name !== after.name && after.kind !== "risk_type") {
					for (const [table, column] of RENAMES[after.kind] ?? []) {
						await sql.query(`update ${table} set ${column} = $1 where ${column} = $2`, [after.name, before.name]);
					}
					if (after.kind === "unit") {
						await sql`update org_units set name = ${after.name} where name = ${before.name}`;
						await sql`update processes set primary_unit = ${after.name} where primary_unit = ${before.name}`;
						await sql`update risks set unit = ${after.name} where unit = ${before.name}`;
						await sql`update employees set unit = ${after.name} where unit = ${before.name} and provider = 'local'`;
					}
					if (after.kind === "frequency") {
						await sql`update dict_aliases set canonical = ${after.name} where kind = 'frequency' and canonical = ${before.name}`;
					}
				}
			} else {
				const [created] = await sql`insert into dictionaries (kind, value, ref_active, ref_changed_by)
					values (${after.kind}, ${after.name}, ${after.active}, ${userId}) returning id::text as id`;
				after.id = created.id;
			}
		}

		const changedSubtypes = new Map(plan.changes.filter(change => change.after.kind === "risk_subtype" && change.before).map(change => [change.before.id, change]));
		for (const before of current.filter(row => row.kind === "risk_subtype" && row.parent)) {
			const after = changedSubtypes.get(before.id)?.after ?? before;
			const parent = parentName(latest, after.parent);
			const previousParent = current.find(row => row.id === before.parent)?.name ?? "";
			const value = `${parent}|${after.name}`;
			if (value === `${previousParent}|${before.name}` && after.active === before.active) continue;
			if (value.length > 300) throw new Error("Сократите имя типа риска: связанный подтип превышает 300 символов");
			await sql`update dictionaries set value = ${value}, ref_active = ${after.active}, ref_changed_by = ${userId}
				where id = ${before.id}::int`;
		}
		for (const { before, after } of plan.changes.filter(change => change.after.kind === "risk_subtype" && !change.before?.parent)) {
			const value = `${parentName(latest, after.parent)}|${after.name}`;
			if (before) {
				await sql`update dictionaries set value = ${value}, ref_active = ${after.active}, ref_changed_by = ${userId}
					where id = ${before.id}::int`;
			} else {
				const [created] = await sql`insert into dictionaries (kind, value, ref_active, ref_changed_by)
					values ('risk_subtype', ${value}, ${after.active}, ${userId}) returning id::text as id`;
				after.id = created.id;
			}
		}

		for (const { before, after } of plan.changes.filter(change => change.after.kind === "employee")) {
			const data = after.employee;
			const unitChange = !before || before.parent !== after.parent;
			const unit = unitChange ? parentName(latest, after.parent) : before.employee.unitName;
			const unitId = unitChange && unit ? await ensureOrgUnit(sql, unit) : null;
			if (before) {
				await sql`update employees set name = ${after.name}, email = ${data.email}, title = ${data.title},
					unit = case when ${unitChange} then ${unit} else unit end,
					unit_id = case when ${unitChange} then ${unitId} else unit_id end,
					local_block = ${!after.active}, ref_changed_by = ${userId} where id = ${before.id}`;
			} else {
				after.id = await nextId(sql, "EMP");
				await sql`insert into employees (id, name, email, title, unit, unit_id, local_block, ref_changed_by)
					values (${after.id}, ${after.name}, ${data.email}, ${data.title}, ${unit}, ${unitId}, ${!after.active}, ${userId})`;
			}
		}
		for (const [previous, next] of movedTypes) {
			await sql`update risk_appetite_limits set target_id = ${next}
				where scope = 'risk_type' and target_id = ${previous}`;
		}
		if (movedTypes.size || movedSubtypes.size) {
			const risks = await sql`select id, risk_type as value from risks where risk_type <> '' for update`;
			for (const risk of risks) {
				const next = risk.value.split(";").map(token => {
					const [type = "", subtype = ""] = token.split("›").map(part => part.trim());
					const changed = movedSubtypes.get(JSON.stringify([type, subtype]));
					if (changed) return changed.join(" › ");
					const newType = movedTypes.get(type);
					if (!newType) return token.trim();
					return subtype ? `${newType} › ${subtype}` : newType;
				}).join("; ");
				if (risk.value !== next && risk.value.split(";").map(token => token.trim()).join("; ") !== next) {
					await sql`update risks set risk_type = ${next} where id = ${risk.id}`;
				}
			}
		}
		await sql`insert into reference_operations (actor_id, origin, changes)
			values (${userId}, ${origin}, ${JSON.stringify(plan.changes)}::jsonb)`;
		return { ...plan, confirmationKey, applied: true };
	};
	if (origin === "xlsx" && confirmation === undefined) return run(root);
	return root.transaction(async sql => {
		await sql`lock table dictionaries in share row exclusive mode`;
		if (input.some(row => row.kind === "employee" || row.kind === "unit")) await sql`lock table employees in share row exclusive mode`;
		return run(sql);
	});
}



export async function fetchProcessesPage(userId, input) {
  const page = normalizePage(input);
  return pageResult<ProcessRow>(await fetchProcesses(userId, input.filter, page), page);
}
export async function fetchRisksPage(userId, input) {
  const page = normalizePage(input);
  return pageResult<RiskRow>(await fetchRisks(userId, input.filter, page), page);
}
