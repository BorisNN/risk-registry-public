import type { Sql } from "../audit/programs.ts";
import { activeEntities, coverageReviewSql } from "./coverage-data.ts";
import type { CoverageKind } from "./coverage.ts";
import { MISSING_PAGE_SIZE, type CoverageGap, type MissingObject, type OwnedCoverage, type SummaryData, type SummaryFilter, type SummaryRow } from "./coverage-summary.ts";

type Scope = { kinds: CoverageKind[]; mode: SummaryData["scope"]; ownerId: string | null; processFilters: boolean };

const RELATIONS: Record<CoverageKind, string> = {
  process: "select 'process' as kind, id as entity_id, id as process_id from processes",
  subprocess: "select 'subprocess', id, parent_id from subprocesses",
  risk: "select 'risk', risk_id, process_id from risk_links",
  control: `select 'control', c.control_id, r.process_id from control_links c
    join risk_links r on r.risk_id = c.risk_id join risks k on k.id = r.risk_id and k.archived_at is null
    union all select 'control', c.control_id, c.process_id from control_process_links c
    where c.subprocess_id = '' or exists (
      select 1 from subprocesses s where s.id = c.subprocess_id and s.parent_id = c.process_id and s.archived_at is null
    )`,
  kri: "select 'kri', k.kri_id, r.process_id from kri_links k join risk_links r on r.risk_id = k.risk_id join risks x on x.id = r.risk_id and x.archived_at is null",
  asset: "select 'asset', 'it:' || it_id, process_id from it_links union all select 'asset', 'os:' || os_id, process_id from os_links",
  incident: `select 'incident', i.incident_id, i.target_id from incident_links i where i.kind = 'process'
    union all select 'incident', i.incident_id, s.parent_id from incident_links i join subprocesses s on s.id = i.target_id and s.archived_at is null where i.kind = 'subprocess'
    union all select 'incident', i.id, r.process_id from incidents i join risk_links r on r.risk_id = i.risk_id
      join risks k on k.id = r.risk_id and k.archived_at is null`,
  bia: "select 'bia', id::text, process_id from bia_assessments",
  appetite: `select 'appetite', version_id::text, target_id from risk_appetite_limits where scope = 'process'
    union all select 'appetite', l.version_id::text, p.id from risk_appetite_limits l join processes p on p.tech_process_code = l.target_id where l.scope = 'tech_process'`,
  tech_process: `select 'tech_process', tech_process_code, id from processes where tech_process_code is not null
    union all select 'tech_process', code, process_id from process_tech_codes`,
  vendor_cloud: "select 'vendor_cloud', c.cloud_id::text, p.id from on_cloud_tech_codes c join processes p on p.tech_process_code = c.code",
  report_pack: "select 'report_pack', r.id::text, p.id from report_packs r join tech_process_codes t on t.operator_family = any(r.families) join processes p on p.tech_process_code = t.code",
  bcp: "select 'bcp', plan_id::text, process_id from continuity_plan_processes",
  plan_line: "select 'plan_line', line_id::text, process_id from audit_plan_line_scope where included and control_id = ''",
};

function entityScope(kinds: CoverageKind[]) {
  const relations = ["process", ...kinds.filter(kind => kind !== "process")] as CoverageKind[];
  return `
    with entities as (${activeEntities(kinds)}),
    authorized_entities as (select * from entities where ($1::text is null or created_by = $1)),
    relations as (${relations.map(kind => RELATIONS[kind]).join(" union all ")}),
    process_scope as (
      select id, coalesce(tech_process_code, is_tp) as is_tp from processes p where archived_at is null and $2::boolean
        and ($1::text is null or p.created_by = $1)
    ),
    visible_processes as (
      select distinct p.id, p.is_tp from process_scope p
      join relations r on r.process_id = p.id
      join authorized_entities e on e.kind = r.kind and e.id = r.entity_id
    ),
    visible_process_codes as (
      select id, is_tp as code from visible_processes where is_tp not in ('', 'Не связан')
      union
      select p.id, j.code from visible_processes p join process_tech_codes j on j.process_id = p.id
    ),
    filtered_entities as (
      select e.* from authorized_entities e
      where ($3::text is null and $4::text is null) or exists (
        select 1 from relations r join visible_processes p on p.id = r.process_id
        where r.kind = e.kind and r.entity_id = e.id
          and ($3::text is null or exists (select 1 from process_units u where u.process_id = p.id and u.unit_name = $3))
          and ($4::text is null or exists (select 1 from visible_process_codes c where c.id = p.id and c.code = $4))
      )
    )`;
}

export async function coverageSummary(sql: Sql, filter: SummaryFilter, scope: Scope): Promise<SummaryData> {
  const { kinds, mode, ownerId, processFilters } = scope;
  const result: SummaryData = { rows: [], missing: [], own: [], units: [], techProcessCodes: [], kinds, scope: mode };
  if (!kinds.length) return result;
  const entities = entityScope(kinds);
  const base = [ownerId, processFilters, filter.unit ?? null, filter.techProcessCode ?? null];
  const framework = filter.framework ?? null;
  const status = filter.status ?? null;
  const stats = sql.query<SummaryRow>(`${entities}
    select m.framework_code as "frameworkCode", count(*)::int as total,
      count(*) filter (where c.status = 'covered' and review.state is null)::int as covered,
      count(*) filter (where c.status = 'partial' and review.state is null)::int as partial,
      count(*) filter (where c.status = 'planned')::int as planned,
      count(*) filter (where c.status = 'n/a')::int as "n/a",
      count(*) filter (where review.state is not null)::int as review
    from filtered_entities e
    join framework_coverage c on c.entity_kind = e.kind and c.entity_id = e.id
    join framework_measures m on m.id = c.measure_id and m.is_active
    cross join lateral (select ${coverageReviewSql} as state) review
    where ($5::text is null or m.framework_code = $5)
    group by m.framework_code
    having $6::text is null or bool_or(c.status = $6 and review.state is null)
    order by m.framework_code`, [...base, framework, status]);
  const facets = sql.query<{ units: string[]; tech: string[] }>(`${entities}
    select array(select distinct u.unit_name from visible_processes p join process_units u on u.process_id = p.id
                  where u.unit_name <> '' order by u.unit_name) as units,
      array(select distinct code from visible_process_codes order by code) as tech
    from (select count(*) from filtered_entities) scoped`, base);
  const missing = mode === "registry" && filter.missingKind && kinds.includes(filter.missingKind)
    ? sql.query<MissingObject>(`${entities}
      select e.kind, e.id, e.name, s.parent_id as "parentId", count(*) over()::int as total
      from filtered_entities e
      left join subprocesses s on e.kind = 'subprocess' and s.id = e.id
        and exists (select 1 from process_scope p where p.id = s.parent_id)
      where e.kind = $5 and not exists (
        select 1 from framework_coverage c join framework_measures m on m.id = c.measure_id and m.is_active
        where c.entity_kind = e.kind and c.entity_id = e.id and ($6::text is null or m.framework_code = $6)
      )
      order by e.name, e.id limit $7 offset $8`,
      [...base, filter.missingKind, framework, MISSING_PAGE_SIZE, (filter.page ?? 0) * MISSING_PAGE_SIZE]) : [];
  const own = mode === "owner" ? sql.query<OwnedCoverage>(`${entities}
    select m.framework_code as "frameworkCode", m.clause_code as "clauseCode", m.title_ru as title,
      c.status, ${coverageReviewSql} as review, e.kind, e.id, e.name, m.id as "measureId"
    from filtered_entities e join framework_coverage c on c.entity_kind = e.kind and c.entity_id = e.id
    join framework_measures m on m.id = c.measure_id and m.is_active
    where ($5::text is null or m.framework_code = $5) and ($6::text is null or c.status = $6)
    order by e.kind, e.name, e.id, m.framework_code, m.sort_order, m.clause_code`, [...base, framework, status]) : [];
  const [rows, [choices], missingRows, ownRows] = await Promise.all([stats, facets, missing, own]);
  return { ...result, rows, missing: missingRows, own: ownRows, units: choices?.units ?? [], techProcessCodes: choices?.tech ?? [] };
}

export function criticalCoverageGaps(sql: Sql) {
  return sql.query<CoverageGap>(`
    with critical_processes as (
      select distinct p.id from processes p join risk_links l on l.process_id = p.id
      join risks r on r.id = l.risk_id and r.archived_at is null
      where p.archived_at is null and r.status <> 'Закрыт'
        and (lower(r.level_after) like 'высок%' or lower(r.level_after) like 'критич%')
    )
    select m.id as "measureId", m.framework_code as "frameworkCode", m.clause_code as "clauseCode", m.title_ru as title,
      count(*) filter (where c.status = 'planned')::int as planned,
      count(*) filter (where c.status = 'n/a')::int as "n/a"
    from critical_processes p join framework_coverage c on c.entity_kind = 'process' and c.entity_id = p.id
    join framework_measures m on m.id = c.measure_id and m.is_active
    where c.status in ('planned', 'n/a')
    group by m.id, m.framework_code, m.clause_code, m.title_ru, m.sort_order
    order by count(*) desc, m.framework_code, m.sort_order, m.id limit 10
  `);
}
