import type { Actor, Sql } from "./audit/programs.ts";

export async function latestRouteApproved(sql: Sql, kind: "common" | "stress_run", id: number) {
  const [latest] = await sql<{ status: string }>`
    select status from route_cases where subject_kind = ${kind} and subject_id = ${String(id)}
    order by created_at desc, id desc limit 1 for share
  `;
  return latest?.status === "approved";
}

export async function markRouteMaterial(sql: Sql, actor: Actor, subjectKind: string, subjectId: string, detail: string) {
  const row = (await sql<{ id: string; status: string }>`
    select id, status from route_cases
    where subject_kind = ${subjectKind} and subject_id = ${subjectId}
      and (${subjectKind === "common"} or status in ('running', 'returned', 'approved'))
    order by created_at desc, id desc limit 1 for update
  `)[0];
  if (!row || !["running", "returned", "approved"].includes(row.status)) return;
  await sql`update route_cases set status = 'returned', updated_by = ${actor.id}, updated_at = now() where id = ${row.id}`;
  await sql`update route_participants set status = 'needs_review' where case_id = ${row.id} and status = 'approved'`;
  await sql`
    insert into route_events (case_id, action, detail, actor_id, actor_label)
    values (${row.id}, 'material-change', ${detail.slice(0, 500)}, ${actor.id}, ${actor.label})
  `;
}
