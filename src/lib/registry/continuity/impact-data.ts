import { logDecision, type Actor, type Sql } from "../audit/programs.ts";

/** Записывает задачу влияния только для затронутого утверждённого снимка. */
export async function noteContinuityImpact(
  sql: Sql, actor: Actor, affected: { processIds: string[] } | { planId: number }, sourceKey: string, detail: string,
) {
  const processIds = "processIds" in affected ? affected.processIds : [];
  const planId = "planId" in affected ? affected.planId : null;
  const [inserted] = await sql<{ consolidationId: number }>`
    with current_snapshot as (
      select id, composition from continuity_consolidations where status = 'approved' order by id desc limit 1
    )
    insert into continuity_impact_tasks (consolidation_id, reason, source_key, detail)
    select s.id, 'local-change', ${sourceKey.slice(0, 200)}, ${detail.slice(0, 500)} from current_snapshot s
    where exists (
      select 1 from jsonb_array_elements(case when jsonb_typeof(s.composition) = 'array' then s.composition else '[]'::jsonb end) item
      where item->>'processId' = any(${processIds}::text[])
        or item->'planId' = to_jsonb(${planId}::int)
    )
    on conflict (consolidation_id, source_key) do nothing
    returning consolidation_id as "consolidationId"
  `;
  if (!inserted) return;
  await logDecision(sql, actor, "continuity", String(inserted.consolidationId), "continuity-impact", "Локальное изменение не переписало утверждённый общий план", { sourceKey });
}
