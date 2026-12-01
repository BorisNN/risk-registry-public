import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { evaluateLevel, higherLevel, thresholdProblems } from "./evaluate.ts";
import type { BiaReference, Calendar, CapSeed, Determination, LevelInput, LevelSnapshot, Pack, Proposal } from "./model.ts";

const COLUMNS = `id,revision,state,author_id as "authorId",author_label as "authorLabel",contributor_ids as "contributorIds",approved_by as "approvedBy",
  approved_label as "approvedLabel",approved_at::text as "approvedAt",review_note as "reviewNote",snapshot`;
export const SEED_PACK = "2026.11.06";

export function listLevels(sql: Sql) {
  return sql.query<Determination>(`select ${COLUMNS} from on_level_determinations order by as_of desc,id desc limit 100`);
}

export async function getLevel(sql: Sql, id: number, lock = false) {
  const [row] = await sql.query<Determination>(`select ${COLUMNS} from on_level_determinations where id = $1 ${lock ? "for update" : ""}`, [id]);
  if (!row) throw exchangeError(404, "Заключение не найдено");
  return row;
}

export function listPacks(sql: Sql) {
  return sql<Pack>`select version,rules,verified_by as "verifiedBy",verified_at::text as "verifiedAt"
    from on_level_rulepacks order by created_at desc,version desc`;
}

export async function buildLevel(sql: Sql, input: LevelInput, version: string): Promise<LevelSnapshot> {
  const [pack] = await sql<Pack>`select version,rules,verified_by as "verifiedBy",verified_at::text as "verifiedAt"
    from on_level_rulepacks where version = ${version}`;
  if (!pack) throw exchangeError(404, "Версия пакета правил не найдена");
  if (!pack.verifiedAt && !input.scenario) throw exchangeError(409, "Выберите проверенную версию правил");
  const [seeds, calendars, processes] = await Promise.all([
    sql<CapSeed>`select code,appendix_row as "appendixRow",short_name as "shortName",standard_minutes as "standardMinutes",
      minimal_minutes as "minimalMinutes" from on_level_caps where pack_version = ${version} order by appendix_row`,
    sql<Calendar>`select version,year,array(select d::text from unnest(working_days) d order by d) as "workingDays"
      from on_level_calendars order by created_at desc,version desc`,
    sql<{ id: string; code: string | null }>`select id,tech_process_code as code from processes
      where id = any(${input.processIds}::text[]) and archived_at is null`,
  ]);
  if (processes.length !== input.processIds.length) throw exchangeError(422, "В контуре есть недоступный процесс");
  const processCodes = processes.flatMap(row => row.code ? [row.code] : []);
  if (input.proposals.some(p => !processCodes.includes(p.code))) throw exchangeError(422, "Для порога выберите процесс контура с таким кодом ТПр");
  const bia = await sql<BiaReference>`select distinct on (b.process_id) b.process_id as "processId", b.tech_process_code as code,
    b.assessed_on::text as "assessedOn",b.rto_minutes as rto,b.rpo_minutes as rpo from bia_assessments b
    join processes p on p.id = b.process_id and p.tech_process_code = b.tech_process_code
    where b.process_id = any(${input.processIds}::text[]) and b.status = 'approved' and b.assessed_on <= ${input.asOf}::date
    order by b.process_id,b.version desc`;
  return { input, packVersion: pack.version, bia, evaluation: evaluateLevel(input, pack, seeds, processCodes, calendars) };
}

export async function saveLevel(sql: Sql, actor: Actor, input: LevelInput, version: string, id?: number, revision?: number) {
  const existing = id === undefined ? null : await getLevel(sql, id, true);
  if (existing && (!["draft", "needs_info", "scenario"].includes(existing.state) || revision !== existing.revision)) {
    throw exchangeError(409, "Заключение изменилось или закрыто для редактирования");
  }
  const snapshot = await buildLevel(sql, input, version);
  const floor = snapshot.evaluation.floor;
  if (!input.scenario && floor && input.adopted && higherLevel(floor, input.adopted) !== input.adopted) {
    throw exchangeError(422, "Утверждаемый уровень ниже обязательного минимума");
  }
  const state = input.scenario ? "scenario" : snapshot.evaluation.status === "ok" ? "draft" : "needs_info";
  const [saved] = existing ? await sql<{ id: number }>`
    update on_level_determinations set organization = ${input.organization},scope = ${input.scope},as_of = ${input.asOf}::date,
      pack_version = ${version},input = ${JSON.stringify(input)}::jsonb,snapshot = ${JSON.stringify(snapshot)}::jsonb,
      state = ${state},contributor_ids = case when ${actor.id} = any(contributor_ids) then contributor_ids else array_append(contributor_ids,${actor.id}) end,revision = revision+1,updated_at = now() where id = ${id} returning id`
    : await sql<{ id: number }>`insert into on_level_determinations (organization,scope,as_of,pack_version,input,snapshot,state,author_id,author_label,contributor_ids)
      values (${input.organization},${input.scope},${input.asOf}::date,${version},${JSON.stringify(input)}::jsonb,${JSON.stringify(snapshot)}::jsonb,
      ${state},${actor.id},${actor.label},array[${actor.id}]::text[]) returning id`;
  await logDecision(sql, actor, "on", String(saved.id), "level-save", "Сохранено определение уровня ЗИ", { state, version, asOf: input.asOf });
  return getLevel(sql, saved.id);
}

export async function stepLevel(sql: Sql, actor: Actor, rights: { edit: boolean; approve: boolean; allowSelf: boolean },
  id: number, revision: number, action: string, note: string, today: string) {
  // Serialize approvals so replacements of the same scope have a single current version.
  await sql`lock table on_level_determinations in share row exclusive mode`;
  const current = await getLevel(sql, id, true);
  if (action === "approve" && rights.approve && current.state === "approved" && current.approvedBy === actor.id) return current;
  if (revision !== current.revision) throw exchangeError(409, "Заключение изменилось. Обновите страницу");
  const { input, packVersion } = current.snapshot;
  let snapshot = current.snapshot;
  let next: Determination["state"];
  if (action === "submit" && rights.edit && current.state === "draft") {
    snapshot = await buildLevel(sql, input, packVersion);
    if (snapshot.evaluation.status !== "ok" || input.scenario) throw exchangeError(422, "Устраните замечания расчёта перед согласованием");
    next = "review";
  } else if (action === "return" && (rights.approve || rights.edit) && current.state === "review" && note) next = "needs_info";
  else if (action === "approve" && rights.approve && current.state === "review" && (rights.allowSelf || !current.contributorIds.includes(actor.id))) {
    if (input.asOf > today || input.scenario || snapshot.evaluation.status !== "ok") throw exchangeError(422, "Заключение не готово к утверждению");
    const otherOrganization = await sql`select id from on_level_determinations where state = 'approved'
      and lower(organization) <> lower(${input.organization}) and input->'processIds' ?| ${input.processIds}::text[] limit 1`;
    if (otherOrganization.length) throw exchangeError(422, "Процесс уже входит в утверждённое заключение другой организации");
    const newer = await sql`select id from on_level_determinations where lower(organization) = lower(${input.organization})
      and lower(scope) = lower(${input.scope}) and state = 'approved' and as_of > ${input.asOf}::date`;
    if (newer.length) throw exchangeError(409, "Для контура уже утверждено более позднее заключение");
    const previous = await sql<{ id: number }>`update on_level_determinations set state = 'superseded',revision = revision+1,updated_at = now()
      where lower(organization) = lower(${input.organization}) and lower(scope) = lower(${input.scope}) and state = 'approved' returning id`;
    for (const row of previous) await logDecision(sql, actor, "on", String(row.id), "level-supersede", "Заключение заменено новой версией", { replacedBy: id });
    next = "approved";
  } else throw exchangeError(403, "Действие недоступно для роли, автора или текущего статуса");
  await sql`update on_level_determinations set state = ${next},revision = revision+1,snapshot = ${JSON.stringify(snapshot)}::jsonb,
    review_note = ${note},updated_at = now(),approved_by = ${next === "approved" ? actor.id : null},
    approved_label = ${next === "approved" ? actor.label : null},approved_at = case when ${next === "approved"} then now() else null end
    where id = ${id}`;
  await logDecision(sql, actor, "on", String(id), `level-${action}`, "Изменён статус заключения об уровне ЗИ",
    { before: current.state, after: next, asOf: input.asOf, packVersion, note });
  return getLevel(sql, id);
}

export async function thresholdLevel(sql: Sql, id: number | null, code: string, effective: string,
  values: { downtime: number; degradationPct: number; total: number; reason: string; signalValue?: number | null; controlValue?: number | null }) {
  const seeded = await sql`select code from on_level_caps where code = ${code}`;
  if (id === null) {
    if (seeded.length) throw exchangeError(422, "Выберите утверждённое заключение для этого ТПр");
    return null;
  }
  const [level] = await sql.query<Determination>(`select ${COLUMNS} from on_level_determinations where id = $1 for share`, [id]);
  if (!level) throw exchangeError(422, "Заключение для порога не найдено");
  const { evaluation, input, bia, packVersion } = level.snapshot;
  const proposal: Proposal | undefined = input.proposals.find(item => item.code === code);
  const cap = evaluation.caps.find(item => item.code === code && item.scope === input.scope);
  if (level.state !== "approved" || !proposal || !cap || (seeded.length > 0 && cap.status === "no_row") ||
      effective < input.asOf || effective.slice(0, 4) !== input.asOf.slice(0, 4) ||
      evaluation.trace.some(rule => rule.outcome === "matched" && rule.effectiveTo && effective > rule.effectiveTo)) throw exchangeError(422, "Заключение не действует для этого кода и даты");
  const conflict = await sql`select 1 from on_thresholds t join on_level_determinations d on d.id=t.level_determination_id
    where t.tech_process_code=${code} and t.status='approved'
      and (lower(d.organization)<>lower(${input.organization}) or lower(d.scope)<>lower(${input.scope})) limit 1`;
  if (conflict.length) throw exchangeError(422, "Для кода уже действует порог другого контура. Согласуйте раздельный код ТПр перед переносом.");
  const problems = thresholdProblems({ ...proposal, ...values,
    signalValue: values.signalValue === undefined ? proposal.signalValue : values.signalValue,
    controlValue: values.controlValue === undefined ? proposal.controlValue : values.controlValue }, cap);
  if (problems.length) throw exchangeError(422, problems[0]);
  return { cap, packVersion, asOf: input.asOf, scope: input.scope, quarterlyReview: evaluation.quarterlyReview,
    totalScope: evaluation.quarterlyReview ? "calendar_year" as const : "rolling_12_months" as const, bia: bia.filter(item => item.code === code),
    signalValue: values.signalValue === undefined ? proposal.signalValue : values.signalValue,
    controlValue: values.controlValue === undefined ? proposal.controlValue : values.controlValue };
}

export function dueLevelFacts(sql: Sql, userId: string, today: string) {
  return sql<{ key: string; target: string; title: string; detail: string; due: string; overdue: boolean }>`
    select 'level:' || d.id || ':' || p.id || ':' || c."ruleId" as key, p.id as target, p.name as title, c.label as detail,
      c.due, c.due::date < ${today}::date as overdue
    from on_level_determinations d
    cross join lateral jsonb_to_recordset(d.snapshot->'evaluation'->'cadence') as c("ruleId" text, label text, due text)
    join processes p on d.input->'processIds' ? p.id and p.archived_at is null and coalesce(p.on_event_owner_id,p.created_by) = ${userId}
    left join on_level_facts f on f.process_id=p.id and f.author_id=${userId}
    where d.state='approved' and c.due::date <= ${today}::date + 30 and (f.updated_at is null or f.updated_at < d.approved_at)
    order by c.due,p.name,d.id`;
}
