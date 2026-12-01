import type { Sql } from "../audit/programs.ts";
import type { DecisionRow } from "../types.ts";

export const JOURNAL_FILTERS = {
  all: "Все действия",
  approval: "Утверждения",
  export: "Выгрузки",
  coverage: "Покрытие стандартов",
  events: "Инциденты ОН",
} as const;
export type JournalFilter = keyof typeof JOURNAL_FILTERS;
export type JournalRow = DecisionRow & { actorRole: string; detail: Record<string, unknown> };

export async function readJournal(sql: Sql, filter: JournalFilter, before: number | null, rights: {
  plan: boolean; appetite: boolean; bia: boolean; continuity: boolean; consolidation: boolean;
  incidents: boolean; coverageEntities: string[];
}) {
  const rows = await sql<JournalRow>`
    select id, entity, entity_id as "entityId", kind, summary, actor_label as "actorLabel", created_at::text as "createdAt",
      coalesce(detail->>'actorRole', '') as "actorRole",
      case when ${rights.appetite} then detail - 'actorRole' else detail - 'actorRole' - 'appetiteVersionId' end as detail
    from decision_log
    where (entity in ('on','framework','appetite','bcp','report_pack')
      or kind ~ '^(coverage-|bia-|on-|tech-|threshold-|kri-fact-|control-attest|continuity-)')
      and (${rights.plan} or entity not in ('plan','program'))
      and (${rights.appetite} or entity <> 'appetite')
      and (${rights.bia} or (entity <> 'bia' and kind !~ '^(bia-|threshold-)'))
      and (${rights.continuity} or (entity not in ('bcp', 'continuity') and kind !~ '^(bcp-|continuity-)'))
      and (${rights.consolidation} or entity <> 'continuity')
      and (${rights.incidents} or entity <> 'incident')
      and (kind not like 'coverage-%' or entity = any(${rights.coverageEntities}::text[]))
      and (${before}::bigint is null or id < ${before})
      and case ${filter}
        when 'approval' then kind in ('bia-approve','threshold-approve','appetite-approve','bcp-approve','report-approve','level-approve')
          or (kind = 'bia-review' and detail->>'after' = 'approved')
        when 'export' then kind = 'report-export'
        when 'coverage' then kind like 'coverage-%'
        when 'events' then entity = 'incident'
        else true
      end
    order by id desc limit 51
  `;
  const page = rows.slice(0, 50);
  return { rows: page, next: rows.length > page.length ? Number(page.at(-1)!.id) : null };
}
