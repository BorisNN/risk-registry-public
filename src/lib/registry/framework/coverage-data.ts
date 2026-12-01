import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { coverageEntity, type CoverageFilter, type CoverageInput, type CoverageKind, type CoverageRow, type CoverageTarget } from "./coverage.ts";

// Asset keys include the subtype so an IT system and a vendor can have the same registry ID.
type TargetTable = { name: string; prefix?: string; active?: string; label?: string; id?: string; creator?: string };
const TABLES: Record<CoverageKind, TargetTable[]> = {
  process: [{ name: "processes" }], subprocess: [{ name: "subprocesses" }], risk: [{ name: "risks" }],
  control: [{ name: "controls" }], kri: [{ name: "kris" }], incident: [{ name: "incidents" }],
  bia: [{ name: "bia_assessments", label: "process_id || ' · BIA v' || version", creator: "author_owner_id",
    active: "exists (select 1 from processes p where p.id = bia_assessments.process_id and p.archived_at is null)" }],
  appetite: [{ name: "risk_appetite_versions", label: "title || ' · v' || version", creator: "author_id", active: "status <> 'archived'" }],
  tech_process: [{ name: "tech_process_codes", id: "code", label: "code || ' · ' || title", creator: "null::text", active: "is_active" }],
  vendor_cloud: [{ name: "cloud_solutions", label: "title", creator: "null::text" }],
  report_pack: [{ name: "report_packs", label: "organization || ' · ' || as_of::text", creator: "author_id", active: "true" }],
  plan_line: [{ name: "audit_plan_lines" }], bcp: [{ name: "continuity_plans", label: "title", active: "status <> 'archived' and not is_template" }], asset: [{ name: "it_systems", prefix: "it:" }, { name: "outsource", prefix: "os:" }],
};

export function activeEntities(kinds: CoverageKind[]) {
  return kinds.flatMap(kind => TABLES[kind].map(table =>
    `select '${kind}' as kind, '${table.prefix ?? ""}' || ${table.id ?? "id"}::text as id, ${table.label ?? "name"} as name, ${table.creator ?? "created_by"} as created_by from ${table.name} where ${table.active ?? "archived_at is null"}`
  )).join(" union all ");
}

// Legacy rows keep their recorded status. Review flags distinguish them from verified coverage.
export const coverageReviewSql = `case when c.status in ('covered', 'partial') then
  case when btrim(c.assessed_by) = ''
    or (c.evidence_text !~ '[^[:space:]]' and not exists (
      select 1 from jsonb_array_elements_text(c.evidence_refs) ref(value) where value ~ '^https?://[^[:space:]]+$'
    )) then 'evidence'
    when c.next_review_on < (now() at time zone 'Europe/Moscow')::date then 'overdue' end
  end`;

export async function listCoverage(sql: Sql, filter: CoverageFilter, kinds: CoverageKind[], ownerId: string | null) {
  if (!kinds.length || (filter.entityKind && !kinds.includes(filter.entityKind))) return [];
  const entities = activeEntities(filter.entityKind ? [filter.entityKind] : kinds);
  return sql.query<CoverageRow>(`
    with entities as (${entities})
    select c.id, c.entity_kind as "entityKind", c.entity_id as "entityId", e.name as "entityName",
      m.framework_code as "frameworkCode", m.clause_code as "clauseCode", m.title_ru as "measureTitle",
      m.is_active as "measureActive", c.measure_id as "measureId", c.status,
      c.evidence_text as "evidenceText", c.evidence_refs as "evidenceRefs",
      c.assessed_at::text as "assessedAt", coalesce(u.name, '') as "assessedLabel",
      c.next_review_on::text as "nextReviewOn", ${coverageReviewSql} as review
    from framework_coverage c
    join entities e on e.kind = c.entity_kind and e.id = c.entity_id
    join framework_measures m on m.id = c.measure_id
    left join "user" u on u.id = c.assessed_by
    where ($1::text is null or e.id = $1) and ($2::text is null or m.framework_code = $2)
      and ($3::text is null or c.status = $3) and ($4::text is null or e.created_by = $4)
      and ($5::int is null or c.measure_id = $5)
    order by m.framework_code, m.sort_order, m.clause_code, e.name, c.id
  `, [filter.entityId ?? null, filter.framework ?? null, filter.status ?? null, ownerId, filter.measureId ?? null]);
}

async function lockTarget(sql: Sql, target: CoverageTarget) {
  // Lock the target against concurrent deletion. Table names come from the fixed map above.
  for (const table of TABLES[target.entityKind]) {
    const prefix = table.prefix ?? "";
    if (!target.entityId.startsWith(prefix)) continue;
    const id = table.id ?? "id";
    const rows = await sql.query(`select ${id} from ${table.name} where ${id}::text = $1 and ${table.active ?? "archived_at is null"} for share`, [target.entityId.slice(prefix.length)]);
    if (rows.length) return true;
  }
  return false;
}

const coverageFields = `id, measure_id as "measureId", status, evidence_text as "evidenceText",
  evidence_refs as "evidenceRefs", next_review_on::text as "nextReviewOn"`;

export async function createCoverage(sql: Sql, actor: Actor, input: CoverageInput) {
  if (!await lockTarget(sql, input)) return null;
  const rows = await sql<{ id: number }>`
    insert into framework_coverage (measure_id, entity_kind, entity_id, status, evidence_text, evidence_refs, next_review_on, assessed_by)
    select id, ${input.entityKind}, ${input.entityId}, ${input.status}, ${input.evidenceText},
      ${JSON.stringify(input.evidenceRefs)}::jsonb, ${input.nextReviewOn}::date, ${actor.id}
    from framework_measures where id = ${input.measureId} and is_active
    on conflict (measure_id, entity_kind, entity_id) do nothing returning id
  `;
  const [saved] = rows;
  if (saved) await logDecision(sql, actor, coverageEntity(input.entityKind), input.entityId, "coverage-add",
    "Добавлена связь с мерой стандарта", { after: { ...input, id: saved.id } });
  return saved ?? null;
}

export async function updateCoverage(sql: Sql, actor: Actor, id: number, input: CoverageInput) {
  if (!await lockTarget(sql, input)) return null;
  const [before] = await sql.query(`select ${coverageFields} from framework_coverage
    where id = $1 and entity_kind = $2 and entity_id = $3 and measure_id = $4 for update`,
    [id, input.entityKind, input.entityId, input.measureId]);
  if (!before) return null;
  await sql`
    update framework_coverage set status = ${input.status}, evidence_text = ${input.evidenceText},
      evidence_refs = ${JSON.stringify(input.evidenceRefs)}::jsonb, next_review_on = ${input.nextReviewOn}::date,
      assessed_by = ${actor.id}, assessed_at = now(), tag_batch_id = null
    where id = ${id}
  `;
  await logDecision(sql, actor, coverageEntity(input.entityKind), input.entityId, "coverage-update",
    "Обновлено покрытие меры стандарта", { before, after: { ...input, id } });
  return { id };
}

export async function removeCoverage(sql: Sql, actor: Actor, id: number, target: CoverageTarget) {
  const [row] = await sql.query(`delete from framework_coverage
    where id = $1 and entity_kind = $2 and entity_id = $3 returning ${coverageFields}`, [id, target.entityKind, target.entityId]);
  if (!row) return false;
  await logDecision(sql, actor, coverageEntity(target.entityKind), target.entityId, "coverage-remove",
    "Удалена связь с мерой стандарта", { before: row });
  return true;
}
