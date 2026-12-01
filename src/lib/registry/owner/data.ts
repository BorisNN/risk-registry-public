import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { ownerReportRows } from "../reporting/confirm-data.ts";
import type { OwnerRecommendation, OwnerTask, RemediationInput } from "./model.ts";

const PROCESSES_OWNED = `select p.id, p.name, p.tech_process_code as code from processes p
  where p.archived_at is null and coalesce(p.on_event_owner_id,p.created_by) = $1`;
const RECOMMENDATION_SCOPE = `
  r.archived_at is null and (
    (r.process_id <> '' and exists (select 1 from owned p where p.id = r.process_id))
    or (r.process_id = '' and exists (select 1 from risks k where k.id = r.risk_id and k.archived_at is null and (
      k.created_by = $1 or exists (select 1 from risk_links l join owned p on p.id = l.process_id
        where l.risk_id = k.id and l.created_by in (select user_id from trusted))
    )))
  )`;
const RECOMMENDATION_CTE = `with owned as (${PROCESSES_OWNED}), trusted as (
  select user_id from app_admins union select user_id from app_roles where role in ('sur','sur_head')
)`;

export async function ownRecommendations(sql: Sql, userId: string, id?: string) {
  const rows = await sql.query<Omit<OwnerRecommendation, "history">>(`
    ${RECOMMENDATION_CTE}
    select r.id, r.title, r.body, r.owner, r.due_on as "dueOn", r.status, r.risk_level as "riskLevel", coalesce(p.name, '') as process
    from recommendations r left join owned p on p.id = r.process_id
    where ${RECOMMENDATION_SCOPE} and ($2::text is null or r.id = $2)
    order by (r.status in ('Открыта','В работе')) desc, nullif(r.due_on,'') nulls last, r.id limit 100
  `, [userId, id ?? null]);
  return rows;
}

export async function ownRecommendation(sql: Sql, userId: string, id: string): Promise<OwnerRecommendation | null> {
  const [row] = await ownRecommendations(sql, userId, id);
  if (!row) return null;
  const history = await sql<OwnerRecommendation["history"][number]>`
    select e.id::int, e.to_status as status, e.note, e.actor_label as author, e.created_at::text as "createdAt"
    from recommendation_events e where e.recommendation_id = ${id} and e.kind = 'owner-remediation'
    order by e.id desc limit 50
  `;
  return { ...row, history };
}

export async function updateRemediation(sql: Sql, actor: Actor, input: RemediationInput) {
  const [row] = await sql.query<{ status: string; due: string }>(`
    ${RECOMMENDATION_CTE}
    select r.status, r.due_on as due from recommendations r where ${RECOMMENDATION_SCOPE} and r.id = $2 for update of r
  `, [actor.id, input.id]);
  if (!row) throw exchangeError(404, "Рекомендация недоступна");
  if (row.status === input.status) {
    const [last] = await sql<{ note: string; status: string; actor: string }>`
      select note, to_status as status, actor_id as actor from recommendation_events
      where recommendation_id = ${input.id} and kind = 'owner-remediation' order by id desc limit 1
    `;
    if (last?.status === input.status && last.note === input.note && last.actor === actor.id) return { id: input.id };
  }
  if (!["Открыта", "В работе"].includes(row.status)) throw exchangeError(409, "Рекомендация уже передана на постконтроль или закрыта");
  await sql`update recommendations set status = ${input.status}, updated_at = now() where id = ${input.id}`;
  await sql`insert into recommendation_events (recommendation_id, kind, from_status, to_status, from_due, to_due, note, actor_id, actor_label)
    values (${input.id}, 'owner-remediation', ${row.status}, ${input.status}, ${row.due}, ${row.due}, ${input.note}, ${actor.id}, ${actor.label})`;
  await logDecision(sql, actor, "recommendation", input.id, "owner-remediation", "Владелец обновил исполнение рекомендации",
    { before: row.status, after: input.status, note: input.note });
  return { id: input.id };
}

type Flags = { bia: boolean; bcp: boolean; remediation: boolean; confirm: boolean; attestation: boolean };
const FRESHNESS_MONTHS = 12;
const OWNED_BCP = `c.kind = 'BCP' and not c.is_template
  and not exists (select 1 from continuity_plan_processes x where x.plan_id = c.id
    and not exists (select 1 from owned o where o.id = x.process_id))`;

export async function ownerInbox(sql: Sql, userId: string, today: string, flags: Flags): Promise<OwnerTask[]> {
  const [bia, bcp, recs, packs, attest] = await Promise.all([
    flags.bia ? sql.query<{ id: string; name: string; due: string | null }>(`
      with owned as (${PROCESSES_OWNED})
      select p.id,p.name,(b.assessed_on + make_interval(months => $3::int))::date::text as due
      from owned p left join lateral (
        select assessed_on from bia_assessments b where b.process_id = p.id and b.tech_process_code = p.code and b.status = 'approved'
        order by version desc limit 1
      ) b on true where p.code is not null and exists (select 1 from tech_process_codes c where c.code = p.code and c.is_active)
      and (b.assessed_on is null or b.assessed_on + make_interval(months => $3::int) < $2::date)
      and not exists (select 1 from bia_assessments x where x.process_id = p.id and x.status in ('pending_sur','pending_eio'))
    `, [userId, today, FRESHNESS_MONTHS]) : [],
    flags.bcp ? sql.query<{ id: string; name: string; planId: number | null; due: string | null }>(`
      with owned as (${PROCESSES_OWNED})
      select p.id,p.name,b.id as "planId",((b.approved_at at time zone 'Europe/Moscow')::date + make_interval(months => $3::int))::date::text as due
      from owned p left join lateral (
        select c.id,c.approved_at from continuity_plan_processes q join continuity_plans c on c.id = q.plan_id
        where q.process_id = p.id and c.status = 'approved' and ${OWNED_BCP}
        order by c.approved_at desc, c.id desc limit 1
      ) b on true
      where (b.approved_at is null or (b.approved_at at time zone 'Europe/Moscow')::date + make_interval(months => $3::int) < $2::date)
      and not exists (select 1 from continuity_plan_processes q join continuity_plans c on c.id = q.plan_id
        where q.process_id = p.id and c.status = 'pending' and ${OWNED_BCP})
    `, [userId, today, FRESHNESS_MONTHS]) : [],
    flags.remediation ? sql.query<Pick<OwnerRecommendation, "id" | "title" | "dueOn" | "status" | "process">>(`
      ${RECOMMENDATION_CTE}
      select r.id, r.title, r.due_on as "dueOn", r.status, coalesce(p.name, '') as process
      from recommendations r left join owned p on p.id = r.process_id
      where ${RECOMMENDATION_SCOPE} and r.status in ('Открыта', 'В работе')
    `, [userId]) : [],
    flags.confirm ? ownerReportRows(sql, userId) : [],
    flags.attestation ? sql.query<{ controlId: string; processId: string; title: string; process: string; due: string }>(`
      with owned as (${PROCESSES_OWNED}), latest as (
        select distinct on (a.control_id,a.process_id) a.control_id as "controlId", a.process_id as "processId", c.name as title,
          p.name as process, a.next_due_on::text as due from control_attestations a join owned p on p.id = a.process_id
          join controls c on c.id = a.control_id and c.archived_at is null and c.created_by = $1
          where exists (select 1 from control_links l join risks r on r.id = l.risk_id and r.archived_at is null
            join risk_links k on k.risk_id = r.id and k.process_id = p.id where l.control_id = c.id)
        order by a.control_id,a.process_id,a.attested_on desc,a.id desc
      ) select * from latest where due < $2 order by due, title
    `, [userId, today]) : [],
  ]);
  const tasks: OwnerTask[] = [
    ...bia.map(row => ({ key: `bia:${row.id}`, kind: "bia" as const, target: row.id, title: row.name,
      detail: row.due ? "Обновите оценку влияния на бизнес" : "Подготовьте оценку влияния на бизнес", due: row.due, overdue: !!row.due })),
    ...bcp.map(row => ({ key: `bcp:${row.id}`, kind: "bcp" as const, target: row.planId ? String(row.planId) : row.id, title: row.name,
      detail: row.planId ? "Обновите план непрерывности" : "Подготовьте план непрерывности", due: row.due, overdue: !!row.due })),
    ...recs.map(row => ({
      key: `recommendation:${row.id}`, kind: "recommendation" as const, target: row.id, title: row.title, detail: row.process || row.status,
      due: row.dueOn || null, overdue: !!row.dueOn && row.dueOn < today,
    })),
    ...packs.flatMap(pack => {
      const count = pack.rows.filter(row => !row.confirmed).length;
      return count ? [{ key: `report:${pack.id}`, kind: "report" as const, target: String(pack.id), title: `${pack.organization} · ${pack.asOf}`,
        detail: `Строк к подтверждению · ${count}`, due: null, overdue: false }] : [];
    }),
    ...attest.map(row => ({ key: `attest:${row.controlId}:${row.processId}`, kind: "attestation" as const,
      target: row.controlId, title: row.title, detail: row.process, due: row.due, overdue: true })),
  ];
  return tasks.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.key.localeCompare(b.key));
}
