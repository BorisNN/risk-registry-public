import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { TAG_JOURNAL_SIZE, TAG_PAGE_SIZE, TAG_RULES, type TagBatch, type TagKind, type TagProposal, type TagSelection } from "./tagging.ts";

const SOURCES = {
  process: { table: "processes", predicate: "(e.tech_process_code is not null or lower(trim(e.is_tp)) not in ('', 'не связан', 'нет'))" },
  control: { table: "controls", predicate: "lower(trim(e.control_type)) ~ '^(иб|информационная безопасность|защита информации)($|[[:space:]:/–-])'" },
  risk: { table: "risks", predicate: "e.status <> 'Закрыт' and regexp_split_to_array(lower(e.treatment), '[,;[:space:]]+') && array['accept', 'принятие']" },
} as const;

function suggestions(kinds: TagKind[], apply: boolean) {
  // All interpolated SQL fragments and measure codes are from fixed rules.
  const entities = kinds.map(kind => {
    const { table, predicate } = SOURCES[kind];
    return `e_${kind} as (
      select '${kind}' as entity_kind, e.id as entity_id, e.name as entity_name
      from ${table} e where e.archived_at is null and ${predicate}
      ${apply ? `and exists (select 1 from selected s where s."entityKind" = '${kind}' and s."entityId" = e.id)
        order by e.id for share of e` : ""}
    )`;
  });
  const rules = kinds.flatMap(kind => TAG_RULES[kind].measures.map(([code, clause]) => `('${kind}', '${code}', '${clause}')`));
  return `with
    ${apply ? `selected as (
      select * from jsonb_to_recordset($1::jsonb) as s("entityKind" text, "entityId" text, "measureId" int)
    ),` : ""}
    ${entities.join(",\n")},
    entities as (${kinds.map(kind => `select * from e_${kind}`).join(" union all ")}),
    rules(entity_kind, framework_code, clause_code) as (values ${rules.join(", ")}),
    candidates as (
      select e.*, m.id as measure_id, m.framework_code, m.clause_code, m.title_ru, m.applicability_hint, m.sort_order
      from entities e join rules r on r.entity_kind = e.entity_kind
      join framework_measures m on m.framework_code = r.framework_code and m.clause_code = r.clause_code and m.is_active
      ${apply ? 'join selected s on s."entityKind" = e.entity_kind and s."entityId" = e.entity_id and s."measureId" = m.id' : ""}
      where not exists (select 1 from framework_coverage c where c.measure_id = m.id and c.entity_kind = e.entity_kind and c.entity_id = e.entity_id)
    )`;
}

export async function previewTags(sql: Sql, kinds: TagKind[], page: number) {
  if (!kinds.length) return { rows: [], hasNext: false };
  const rows = await sql.query<TagProposal>(`${suggestions(kinds, false)}
    select entity_kind as "entityKind", entity_id as "entityId", entity_name as "entityName", measure_id as "measureId",
      framework_code as "frameworkCode", clause_code as "clauseCode", title_ru as title, applicability_hint as applicability
    from candidates order by entity_kind, entity_name, entity_id, framework_code, sort_order, measure_id limit $1 offset $2`,
  [TAG_PAGE_SIZE + 1, page * TAG_PAGE_SIZE]);
  return { rows: rows.slice(0, TAG_PAGE_SIZE), hasNext: rows.length > TAG_PAGE_SIZE };
}

export async function applyTags(sql: Sql, actor: Actor, selected: TagSelection[]) {
  const kinds = [...new Set(selected.map(row => row.entityKind))].sort();
  const [{ id }] = await sql<{ id: number }>`
    insert into framework_tag_batches (created_by, created_label) values (${actor.id}, ${actor.label}) returning id
  `;
  const rows = await sql.query<{ entityKind: TagKind }>(`${suggestions(kinds, true)}
    insert into framework_coverage (measure_id, entity_kind, entity_id, status, assessed_by, tag_batch_id)
    select measure_id, entity_kind, entity_id, 'planned', $2, $3 from candidates
    order by entity_kind, entity_id, measure_id
    on conflict (measure_id, entity_kind, entity_id) do nothing returning entity_kind as "entityKind"`,
  [JSON.stringify(selected), actor.id, id]);
  const saved = rows.length;
  if (!saved) {
    await sql`delete from framework_tag_batches where id = ${id}`;
    return { id: null, saved, skipped: selected.length };
  }
  const savedKinds = [...new Set(rows.map(row => row.entityKind))];
  await sql.query("update framework_tag_batches set saved_count = $1, kinds = $2::text[] where id = $3", [saved, savedKinds, id]);
  await logDecision(sql, actor, "framework", String(id), "coverage-tag-batch", `Массовая разметка: добавлено связей — ${saved}`, { saved });
  return { id, saved, skipped: selected.length - saved };
}

export async function listTagBatches(sql: Sql, kinds: TagKind[], page: number) {
  const rows = await sql.query<TagBatch>(`select id, created_label as "createdLabel", created_at::text as "createdAt",
      saved_count as "savedCount", rolled_back_at::text as "rolledBackAt", rolled_back_label as "rolledBackLabel",
      removed_count as "removedCount"
    from framework_tag_batches where kinds <@ $1::text[] order by id desc limit $2 offset $3`,
  [kinds, TAG_JOURNAL_SIZE + 1, page * TAG_JOURNAL_SIZE]);
  return { rows: rows.slice(0, TAG_JOURNAL_SIZE), hasNext: rows.length > TAG_JOURNAL_SIZE };
}

export async function rollbackTags(sql: Sql, actor: Actor, kinds: TagKind[], id: number) {
  const [batch] = await sql.query<{ saved: number; removed: number; rolledBackAt: string | null }>(`
    select saved_count as saved, removed_count as removed, rolled_back_at::text as "rolledBackAt"
    from framework_tag_batches where id = $1 and kinds <@ $2::text[] for update`, [id, kinds]);
  if (!batch) return null;
  if (batch.rolledBackAt) return { removed: batch.removed, skipped: batch.saved - batch.removed };
  // An ordinary edit detaches the link from its batch in the same row update.
  const deleted = await sql<{ id: number }>`delete from framework_coverage where tag_batch_id = ${id} returning id`;
  const removed = deleted.length;
  await sql`update framework_tag_batches set rolled_back_at = now(), rolled_back_label = ${actor.label},
    removed_count = ${removed} where id = ${id}`;
  const skipped = batch.saved - removed;
  await logDecision(sql, actor, "framework", String(id), "coverage-tag-rollback", `Откат разметки: удалено связей — ${removed}`, { removed, skipped });
  return { removed, skipped };
}
