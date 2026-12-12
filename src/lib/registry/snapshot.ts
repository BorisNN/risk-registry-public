import { addDictionary } from "./dictionary.server";
import { addOrg } from "./org-link.server";
import { orgLinkSchema } from "./org-link";
import { getSql, type Sql } from "@/lib/db";
import { code, optionalText, parseRegistryDocument, text, type RegistryDocument } from "@/lib/registry/document";
import { exchangeError } from "@/lib/registry/exchange-error";
import { asRecord } from "@/lib/registry/template-profile";
import {
  linkAsset,
  linkControlSystem,
  linkControlToRisk,
  linkKriToRisk,
  linkRiskProcess,
  saveAcceptance,
  saveAi,
  saveAsset,
  saveControl,
  saveIncident,
  saveKri,
  saveProcess,
  saveRisk,
  saveSubprocess,
  saveTransfer,
  withRegistryImportTransaction,
} from "@/lib/registry/store";
import type { AcceptanceInput, ProcessInput } from "@/lib/registry/types";

export type { RegistryDocument };
export { parseRegistryDocument };

export type ImportReport = {
  version: 1;
  processes: number;
  subprocesses: number;
  risks: number;
  controls: number;
  kris: number;
  assets: number;
  ai: number;
  transfers: number;
  incidents: number;
  acceptances: number;
  links: number;
  dictionaries: number;
  org: number;
};

const NAMED_TABLES = ["processes", "subprocesses", "risks", "controls", "kris", "it_systems", "outsource", "ai_uses", "incidents"] as const;
type NamedTable = (typeof NAMED_TABLES)[number];
type RegistryRows = RegistryDocument["processes"];

async function matchId(sql: Sql, table: NamedTable, id: string, name: string, rowPath: string): Promise<string> {
  // Явный ID определяет карточку. Если его ещё нет, запись создаётся с этим ID.
  if (id || !name) return id;

  const matches = await sql.query<{ id: string }>(
    `select id from ${table} where lower(name) = lower($1) and archived_at is null order by id limit 2`,
    [name],
  );
  if (matches.length > 1) {
    throw exchangeError(400, `${rowPath}: найдено несколько карточек с таким названием. Укажите ID нужной карточки.`);
  }
  return matches[0]?.id ?? "";
}

async function matchNames(sql: Sql, table: NamedTable, rows: RegistryRows) {
  // Явный ID может переименовать карточку. Длинное имя может измениться при
  // обрезке при сохранении. Для таких списков используем поиск по порядку строк.
  if (rows.length < 2 || rows.some(row => code(row.id) || text(row.name).trim().length > 300)) {
    return new Map<string, string>();
  }
  const names = [...new Set(rows.map(row => text(row.name).trim()).filter(Boolean))];
  if (!names.length) return new Map<string, string>();

  const matches = await sql.query<{ name: string; id: string }>(`
    with import_names as (
      select value, lower(value) as folded from unnest($1::text[]) as input(value)
    ),
    locked as (
      select entity.id, lower(entity.name) as folded
      from ${table} entity
      join (select distinct folded from import_names) n on n.folded = lower(entity.name)
      where entity.archived_at is null
      order by entity.id
      for update of entity
    )
    select n.value as name, min(l.id) as id
    from import_names n
    join locked l on l.folded = n.folded
    group by n.value
    having count(*) = 1
  `, [names]);
  return new Map(matches.map(({ name, id }) => [name, id]));
}

async function* matchedRows(sql: Sql, table: NamedTable, rows: RegistryRows, path: string = table) {
  const matches = await matchNames(sql, table, rows);
  for (const [index, row] of rows.entries()) {
    const name = text(row.name).trim();
    // Пропуски и неоднозначные совпадения проверяем в порядке строк: более
    // ранняя строка могла создать карточку с таким же названием.
    const id = matches.get(name) || await matchId(sql, table, code(row.id), name, `${path}[${index + 1}]`);
    yield { row, name, id };
  }
}

export async function exportRegistry(): Promise<RegistryDocument> {
  const root = await getSql();
  return root.transaction(async (sql) => {
    await sql`set transaction isolation level repeatable read read only`;
    return readRegistrySnapshot(sql);
  });
}

async function readRegistrySnapshot(sql: Sql): Promise<RegistryDocument> {
  const processes = await sql<Record<string, unknown> & { id: string }>`
    select p.id, p.name, p.description, p.owner, p.direction, p.is_pd as "isPd", p.is_tp as "isTp", p.comment
    from processes p where p.archived_at is null order by p.id
  `;
  const units = await sql<{ processId: string; unit: string }>`
    select process_id as "processId", unit_name as unit from process_units order by unit_name
  `;
  const unitsByProcess = new Map<string, string[]>();
  for (const { processId, unit } of units) {
    const group = unitsByProcess.get(processId);
    if (group) group.push(unit);
    else unitsByProcess.set(processId, [unit]);
  }
  const subprocesses = await sql`
    select id, parent_id as "parentId", parent_sub_id as "parentSubId", name, description, owner, is_pd as "isPd", is_tp as "isTp", comment
    from subprocesses where archived_at is null order by id
  `;
  const risks = await sql`
    select id, name, description, owner, level_before as "levelBefore", level_after as "levelAfter", comment,
           risk_type as "riskType", status, unit, scope, causes, event_text as "eventText", consequences,
           source, basis, next_review as "nextReview", treatment
    from risks where archived_at is null order by id
  `;
  const controls = await sql`
    select id, name, description, frequency, executor, source, comment, control_type as "controlType",
           goal, procedure_text as "procedureText", coverage, owner, reviewer, automation, action_kind as "actionKind",
           trigger_text as "triggerText", exception_rule as "exceptionRule", evidence, evidence_place as "evidencePlace",
           deviation_action as "deviationAction", impl_status as "implStatus", basis
    from controls where archived_at is null order by id
  `;
  const kris = await sql`
    select id, name, metric, frequency, owner, source, indicators, comment, kri_type as "kriType"
    from kris where archived_at is null order by id
  `;
  const it = (await sql`
    select 'it' as kind, id, name, description, owner, is_pd as "isPd", is_tp as "isTp", comment,
           object_kind as "objectKind", attrs as attributes
    from it_systems where archived_at is null order by id
  `).map((row) => ({ ...row, attributes: asRecord(row.attributes) }));
  const os = await sql`
    select 'os' as kind, id, name, description, owner, is_pd as "isPd", is_tp as "isTp", comment
    from outsource where archived_at is null order by id
  `;
  const ai = await sql`
    select id, name, goal, process_id as "processId" from ai_uses where archived_at is null order by id
  `;
  const transfers = await sql`
    select id, risk_id as "riskId", kind, counterparty, contract, description,
           due_on as "dueOn", pyrus_task_id as "pyrusTaskId"
    from transfers where archived_at is null order by id
  `;
  const incidents = (await sql`
    select id, name, happened_on as "happenedOn", description, risk_id as "riskId", impact, status, unit,
           card_kind as "cardKind", card, due_on as "dueOn", assignee, pyrus_task_id as "pyrusTaskId",
           external_no as "externalNo"
    from incidents where archived_at is null order by id
  `).map((row) => ({ ...row, card: asRecord(row.card) }));
  const acceptances = await sql`
    select risk_id as "riskId", compiled_on as "compiledOn", identified_on as "identifiedOn", initiator, owner,
           category, affected, source, existing_controls as "existingControls", probability, impact,
           justification, review_on as "reviewOn", rejected
    from acceptances order by risk_id
  `;
  const acceptanceActs = await sql`
    select id, risk_id as "riskId", role, person, action, actor_label as "actorLabel", created_at::text as "createdAt"
    from acceptance_acts order by id
  `;
  const riskProcesses = await sql`
    select l.risk_id as "riskId", l.process_id as "processId", l.subprocess_id as "subprocessId"
    from risk_links l
    join risks r on r.id = l.risk_id and r.archived_at is null
    join processes p on p.id = l.process_id and p.archived_at is null
  `;
  const controlRisks = await sql`
    select l.control_id as "controlId", l.risk_id as "riskId"
    from control_links l
    join controls c on c.id = l.control_id and c.archived_at is null
    join risks r on r.id = l.risk_id and r.archived_at is null
  `;
  const kriRisks = await sql`
    select l.kri_id as "kriId", l.risk_id as "riskId"
    from kri_links l
    join kris k on k.id = l.kri_id and k.archived_at is null
    join risks r on r.id = l.risk_id and r.archived_at is null
  `;
  const controlSystems = await sql`
    select l.control_id as "controlId", l.it_id as "itId"
    from control_it_links l
    join controls c on c.id = l.control_id and c.archived_at is null
    join it_systems i on i.id = l.it_id and i.archived_at is null
  `;
  const assetProcesses = await sql`
    select 'it' as kind, l.it_id as "assetId", l.process_id as "processId", l.subprocess_id as "subprocessId"
    from it_links l
    join it_systems i on i.id = l.it_id and i.archived_at is null
    join processes p on p.id = l.process_id and p.archived_at is null
    union all
    select 'os', l.os_id, l.process_id, l.subprocess_id
    from os_links l
    join outsource o on o.id = l.os_id and o.archived_at is null
    join processes p on p.id = l.process_id and p.archived_at is null
  `;
  const dictionaries = await sql<{ kind: string; value: string }>`select kind, value from dictionaries order by kind, value`;
  const org = await sql<{ employee: string; unit: string }>`select employee, unit from org_links order by employee, unit`;
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    processes: processes.map((row) => ({
      ...row,
      units: unitsByProcess.get(row.id) ?? [],
    })),
    subprocesses,
    risks,
    controls,
    kris,
    assets: [...it, ...os],
    ai,
    transfers,
    incidents,
    acceptances: acceptances.map((row) => {
      let rejected: unknown = [];
      if (Array.isArray(row.rejected)) rejected = row.rejected;
      else if (typeof row.rejected === "string" && row.rejected) {
        try {
          rejected = JSON.parse(row.rejected);
        } catch {
          rejected = [];
        }
      }
      return { ...row, rejected };
    }),
    acceptanceActs,
    links: { riskProcesses, controlRisks, kriRisks, controlSystems, assetProcesses },
    dictionaries,
    org,
  };
}

export async function importRegistry(userId: string, body: unknown, isAdmin: boolean): Promise<ImportReport> {
  const doc = parseRegistryDocument(body);
  if ((doc.dictionaries.length > 0 || doc.org.length > 0) && !isAdmin) {
    throw exchangeError(403, "Справочники и оргструктуру по API меняет администратор");
  }
  return withRegistryImportTransaction((sql) => applyRegistryDocument(sql, userId, doc));
}

async function applyRegistryDocument(sql: Sql, userId: string, doc: RegistryDocument): Promise<ImportReport> {
  const report: ImportReport = {
    version: 1,
    processes: 0,
    subprocesses: 0,
    risks: 0,
    controls: 0,
    kris: 0,
    assets: 0,
    ai: 0,
    transfers: 0,
    incidents: 0,
    acceptances: 0,
    links: 0,
    dictionaries: 0,
    org: 0,
  };
  for (const row of doc.dictionaries) {
    if (!row.kind || !row.value) continue;
    await addDictionary(userId, { kind: row.kind, value: row.value }, sql);
    report.dictionaries += 1;
  }
  for (const row of doc.org) {
    if (!row.employee || !row.unit) continue;
    await addOrg(userId, orgLinkSchema.parse({ employee: row.employee, unit: row.unit }), sql);
    report.org += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "processes", doc.processes)) {
    if (!name && !id) continue;
    const units = Array.isArray(row.units) ? row.units.filter((item): item is string => typeof item === "string") : undefined;
    const input: ProcessInput = {
      id,
      name: name || text(row.name),
      description: text(row.description),
      owner: text(row.owner),
      direction: text(row.direction),
      isPd: text(row.isPd) || "Нет",
      isTp: text(row.isTp) || "Не связан",
      comment: text(row.comment),
      units: units ?? [],
    };
    if (!units && id) {
      const current = await sql<{ unit_name: string }>`select unit_name from process_units where process_id = ${id}`;
      input.units = current.map((item) => item.unit_name);
    }
    await saveProcess(userId, input);
    report.processes += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "subprocesses", doc.subprocesses)) {
    const parentId = code(row.parentId);
    if (!name || !parentId) continue;
    await saveSubprocess(userId, {
      id,
      parentId,
      parentSubId: row.parentSubId === undefined || row.parentSubId === null ? undefined : code(row.parentSubId),
      name,
      description: text(row.description),
      owner: text(row.owner),
      isPd: text(row.isPd) || "Нет",
      isTp: text(row.isTp) || "Не связан",
      comment: text(row.comment),
    });
    report.subprocesses += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "risks", doc.risks)) {
    if (!name && !id) continue;
    await saveRisk(userId, {
      id,
      name: name || text(row.name),
      description: optionalText(row.description),
      owner: optionalText(row.owner),
      levelBefore: optionalText(row.levelBefore),
      levelAfter: optionalText(row.levelAfter),
      comment: optionalText(row.comment),
      riskType: optionalText(row.riskType),
      status: optionalText(row.status),
      unit: optionalText(row.unit),
      scope: optionalText(row.scope),
      causes: optionalText(row.causes),
      eventText: optionalText(row.eventText),
      consequences: optionalText(row.consequences),
      source: optionalText(row.source),
      basis: optionalText(row.basis),
      nextReview: optionalText(row.nextReview),
      treatment: optionalText(row.treatment),
    });
    report.risks += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "controls", doc.controls)) {
    if (!name && !id) continue;
    await saveControl(userId, {
      id,
      name: name || text(row.name),
      description: optionalText(row.description),
      frequency: optionalText(row.frequency),
      executor: optionalText(row.executor),
      source: optionalText(row.source),
      comment: optionalText(row.comment),
      controlType: optionalText(row.controlType),
      goal: optionalText(row.goal),
      procedureText: optionalText(row.procedureText),
      coverage: optionalText(row.coverage),
      owner: optionalText(row.owner),
      reviewer: optionalText(row.reviewer),
      automation: optionalText(row.automation),
      actionKind: optionalText(row.actionKind),
      triggerText: optionalText(row.triggerText),
      exceptionRule: optionalText(row.exceptionRule),
      evidence: optionalText(row.evidence),
      evidencePlace: optionalText(row.evidencePlace),
      deviationAction: optionalText(row.deviationAction),
      implStatus: optionalText(row.implStatus),
      basis: optionalText(row.basis),
    });
    report.controls += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "kris", doc.kris)) {
    if (!name && !id) continue;
    await saveKri(userId, {
      id,
      name: name || text(row.name),
      metric: text(row.metric),
      frequency: text(row.frequency),
      owner: text(row.owner),
      source: text(row.source),
      indicators: text(row.indicators),
      comment: text(row.comment),
      kriType: text(row.kriType),
    });
    report.kris += 1;
  }
  const itMatches = await matchNames(sql, "it_systems", doc.assets.filter(row => row.kind !== "os"));
  const outsourceMatches = await matchNames(sql, "outsource", doc.assets.filter(row => row.kind === "os"));
  for (const [index, row] of doc.assets.entries()) {
    const kind = row.kind === "os" ? "os" : "it";
    const table = kind === "os" ? "outsource" : "it_systems";
    const name = text(row.name).trim();
    const matches = kind === "os" ? outsourceMatches : itMatches;
    const id = matches.get(name) || await matchId(sql, table, code(row.id), name, `assets[${index + 1}]`);
    if (!name && !id) continue;
    await saveAsset(userId, {
      id,
      kind,
      name: name || text(row.name),
      description: text(row.description),
      owner: text(row.owner),
      isPd: text(row.isPd) || "Нет",
      isTp: text(row.isTp) || "Не связан",
      comment: text(row.comment),
      ...(typeof row.objectKind === "string" ? { objectKind: text(row.objectKind) } : {}),
      ...(row.attributes !== undefined ? { attributes: row.attributes } : {}),
    });
    report.assets += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "ai_uses", doc.ai, "ai")) {
    if (!name && !id) continue;
    await saveAi(userId, { id, name: name || text(row.name), goal: text(row.goal), processId: code(row.processId) });
    report.ai += 1;
  }
  for (const row of doc.links.riskProcesses) {
    const riskId = code(row.riskId);
    const processId = code(row.processId);
    if (!riskId || !processId) continue;
    await linkRiskProcess(userId, { riskId, processId, subprocessId: code(row.subprocessId) });
    report.links += 1;
  }
  for (const row of doc.links.controlRisks) {
    const riskId = code(row.riskId);
    const controlId = code(row.controlId);
    if (!riskId || !controlId) continue;
    await linkControlToRisk(userId, {
      riskId,
      controlId,
      name: "",
      description: "",
      controlType: "",
      frequency: "",
      executor: "",
      source: "",
      comment: "",
    });
    report.links += 1;
  }
  for (const row of doc.links.kriRisks) {
    const riskId = code(row.riskId);
    const kriId = code(row.kriId);
    if (!riskId || !kriId) continue;
    await linkKriToRisk(userId, {
      riskId,
      kriId,
      name: "",
      metric: "",
      kriType: "",
      frequency: "",
      owner: "",
      source: "",
      indicators: "",
      comment: "",
    });
    report.links += 1;
  }
  for (const row of doc.links.controlSystems) {
    const controlId = code(row.controlId);
    const itId = code(row.itId);
    if (!controlId || !itId) continue;
    await linkControlSystem(userId, { controlId, itId, itName: "" });
    report.links += 1;
  }
  for (const row of doc.links.assetProcesses) {
    const assetId = code(row.assetId);
    const processId = code(row.processId);
    if (!assetId || !processId) continue;
    await linkAsset(userId, {
      kind: row.kind === "os" ? "os" : "it",
      assetId,
      name: "",
      processId,
      subprocessId: code(row.subprocessId),
    });
    report.links += 1;
  }
  for (const row of doc.transfers) {
    const riskId = code(row.riskId);
    if (!riskId || !text(row.counterparty) || !text(row.contract) || !text(row.description)) continue;
    await saveTransfer(userId, {
      id: code(row.id),
      riskId,
      kind: text(row.kind),
      counterparty: text(row.counterparty),
      contract: text(row.contract),
      description: text(row.description),
      ...(typeof row.dueOn === "string" ? { dueOn: text(row.dueOn) } : {}),
      ...(typeof row.pyrusTaskId === "string" ? { pyrusTaskId: text(row.pyrusTaskId) } : {}),
    });
    report.transfers += 1;
  }
  for await (const { row, name, id } of matchedRows(sql, "incidents", doc.incidents)) {
    const riskId = code(row.riskId);
    if (!name || !riskId) continue;
    await saveIncident(userId, {
      id,
      name,
      happenedOn: text(row.happenedOn),
      description: text(row.description),
      riskId,
      impact: text(row.impact),
      status: text(row.status) || "Открыт",
      unit: text(row.unit),
      ...(row.card !== undefined ? { card: asRecord(row.card) } : {}),
      ...(typeof row.cardKind === "string" ? { cardKind: text(row.cardKind) } : {}),
      ...(typeof row.dueOn === "string" ? { dueOn: text(row.dueOn) } : {}),
      ...(typeof row.assignee === "string" ? { assignee: text(row.assignee) } : {}),
      ...(typeof row.pyrusTaskId === "string" ? { pyrusTaskId: text(row.pyrusTaskId) } : {}),
      ...(typeof row.externalNo === "string" ? { externalNo: text(row.externalNo) } : {}),
    });
    report.incidents += 1;
  }
  for (const row of doc.acceptances) {
    const riskId = code(row.riskId);
    if (!riskId) continue;
    const input: AcceptanceInput = {
      riskId,
      compiledOn: text(row.compiledOn),
      identifiedOn: text(row.identifiedOn),
      initiator: text(row.initiator),
      owner: text(row.owner),
      category: text(row.category),
      affected: text(row.affected),
      source: text(row.source),
      existingControls: text(row.existingControls),
      probability: Number(row.probability) || 0,
      impact: Number(row.impact) || 0,
      justification: text(row.justification),
      reviewOn: text(row.reviewOn),
      rejected: Array.isArray(row.rejected)
        ? row.rejected
            .filter((item): item is Record<string, unknown> => Boolean(item) && typeof item === "object")
            .map((item) => ({ option: text(item.option), reason: text(item.reason) }))
        : [],
    };
    await saveAcceptance(userId, input);
    report.acceptances += 1;
  }
  return report;
}
