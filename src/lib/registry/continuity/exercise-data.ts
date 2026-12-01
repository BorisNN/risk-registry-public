import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import type { ExerciseInput, ExerciseResult, PlanRow } from "./model.ts";

export function exerciseResult(sql: Sql, lineId: number) {
  return sql<ExerciseResult>`
    select line_id::int as "lineId", started_on::text as "startedOn", coalesce(completed_on::text, '') as "completedOn",
      coalesce(outcome, '') as outcome, summary, evidence, recorded_label as "recordedBy", updated_at::text as "updatedAt"
    from continuity_exercise_results where line_id = ${lineId}
  `;
}

export function listExercises(sql: Sql) {
  return sql<{ lineId: number; year: number; code: string; name: string; planTitle: string; planId: number;
    kind: PlanRow["kind"]; startMonth: number; endMonth: number; startedOn: string | null; completedOn: string | null;
    outcome: string | null; approved: boolean; planArchived: boolean }>`
    with approved_lines as materialized (
      select distinct on (p.id, j.item->>'id') p.id as program_id, j.item->>'id' as line_id, j.item
      from audit_programs p join audit_program_versions a on a.program_id = p.id and a.version = p.current_version
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(a.line_snapshot) = 'array' then a.line_snapshot else '[]'::jsonb end
      ) with ordinality j(item, ord)
      where p.archived_at is null and exists (
        select 1 from audit_plan_lines e where e.program_id = p.id and e.continuity_plan_id is not null
      )
      order by p.id, j.item->>'id', j.ord
    )
    select l.id::int as "lineId", p.year, coalesce(v.item->>'code', l.code) as code,
      coalesce(v.item->>'name', l.name) as name, c.title as "planTitle", c.id as "planId", c.kind,
      coalesce((v.item->>'startMonth')::int, l.start_month) as "startMonth",
      coalesce((v.item->>'endMonth')::int, l.end_month) as "endMonth",
      e.started_on::text as "startedOn", e.completed_on::text as "completedOn", e.outcome, (v.item is not null) as approved,
      (c.status = 'archived') as "planArchived"
    from audit_plan_lines l join audit_programs p on p.id = l.program_id and p.archived_at is null
    join continuity_plans c on c.id = l.continuity_plan_id left join continuity_exercise_results e on e.line_id = l.id
    left join approved_lines v on v.program_id = p.id and v.line_id = l.id::text
    where l.archived_at is null or v.item is not null order by p.year desc, "startMonth", l.position, l.id
  `;
}

async function activeExerciseLine(sql: Sql, lineId: number, lock: boolean) {
  const [line] = await sql.query<{ planId: number; approved: boolean }>(`
    select l.continuity_plan_id as "planId", exists (
      select 1 from audit_program_versions v
      cross join lateral jsonb_array_elements(
        case when jsonb_typeof(v.line_snapshot) = 'array' then v.line_snapshot else '[]'::jsonb end
      ) snapshot(item)
      where v.program_id = p.id and v.version = p.current_version
        and snapshot.item->'id' = to_jsonb(l.id)
        and snapshot.item->'continuityPlanId' = to_jsonb(l.continuity_plan_id)
    ) as approved
    from audit_plan_lines l join audit_programs p on p.id = l.program_id and p.archived_at is null
    join continuity_plans c on c.id = l.continuity_plan_id and c.status <> 'archived'
    where l.id = $1 and l.archived_at is null
    ${lock ? "for update of l for share of c" : ""}
  `, [lineId]);
  return line;
}

export async function canEditExercise(sql: Sql, lineId: number) {
  return (await activeExerciseLine(sql, lineId, false))?.approved ?? false;
}

export async function saveExercise(sql: Sql, actor: Actor, row: ExerciseInput) {
  const [hint] = await sql<{ id: string }>`select program_id as id from audit_plan_lines where id = ${row.lineId}`;
  if (!hint) throw exchangeError(404, "Испытание не найдено");
  await sql`select id from audit_programs where id = ${hint.id} and archived_at is null for update`;
  const line = await activeExerciseLine(sql, row.lineId, true);
  if (!line) throw exchangeError(404, "Испытание не найдено");
  if (!line.approved) throw exchangeError(409, "Сначала утвердите строку испытания в годовом плане");
  const [prior] = await sql<{ outcome: string | null }>`
    select outcome from continuity_exercise_results where line_id = ${row.lineId}
  `;
  if (prior?.outcome && !row.outcome) throw exchangeError(409, "Для проведённого испытания сохраните результат");
  await sql`
    insert into continuity_exercise_results (line_id, started_on, completed_on, outcome, summary, evidence, recorded_by, recorded_label)
    values (${row.lineId}, ${row.startedOn}::date, ${row.completedOn || null}::date, ${row.outcome || null}, ${row.summary},
      ${JSON.stringify(row.evidence)}::jsonb, ${actor.id}, ${actor.label})
    on conflict (line_id) do update set started_on = excluded.started_on, completed_on = excluded.completed_on, outcome = excluded.outcome,
      summary = excluded.summary, evidence = excluded.evidence, recorded_by = excluded.recorded_by, recorded_label = excluded.recorded_label, updated_at = now()
  `;
  await logDecision(sql, actor, "program", hint.id, "continuity-exercise", row.outcome ? "Сохранён результат испытания непрерывности" : "Зафиксировано начало испытания",
    { lineId: row.lineId, continuityPlanId: line.planId, outcome: row.outcome, previousOutcome: prior?.outcome ?? "", startedOn: row.startedOn, completedOn: row.completedOn });
  return { id: row.lineId };
}
