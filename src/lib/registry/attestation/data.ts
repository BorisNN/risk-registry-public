import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import type { Attestation, AttestationInput, AttestationSummary } from "./model.ts";

const ACTIVE_PAIRS = `
  select distinct c.id as control_id, c.created_by, c.name as control_name, p.id as process_id, p.name as process_name
  from controls c join control_links cl on cl.control_id = c.id
  join risks r on r.id = cl.risk_id and r.archived_at is null
  join risk_links rl on rl.risk_id = r.id
  join processes p on p.id = rl.process_id and p.archived_at is null
  where c.archived_at is null
`;

const COLUMNS = `a.id, a.control_id as "controlId", a.process_id as "processId", a.result, a.comment,
  a.attested_label as "attestedLabel", a.attested_on::text as "attestedOn",
  a.next_due_on::text as "nextDueOn", a.period_months as "periodMonths"`;

export async function readAttestations(sql: Sql, controlId: string, ownerId: string | null, today: string) {
  const allowed = await sql`select id from controls where id = ${controlId} and archived_at is null
    and (${ownerId}::text is null or created_by = ${ownerId})`;
  if (!allowed.length) return null;
  const [processes, rows] = await Promise.all([
    sql.query<{ id: string; name: string }>(`select process_id as id, process_name as name from (${ACTIVE_PAIRS}) p
      where control_id = $1 and ($2::text is null or created_by = $2) order by name, id`, [controlId, ownerId]),
    sql.query<Attestation>(`select ${COLUMNS}, p.name as "processName", (a.next_due_on < $3::date) as overdue
      from control_attestations a join processes p on p.id = a.process_id and p.archived_at is null
      join controls c on c.id = a.control_id and c.archived_at is null
      where a.control_id = $1 and ($2::text is null or c.created_by = $2)
      order by a.attested_on desc, a.id desc limit 30`, [controlId, ownerId, today]),
  ]);
  return { processes, rows };
}

export async function writeAttestation(
  sql: Sql, actor: Actor, input: AttestationInput,
): Promise<{ id: number; nextDueOn: string } | "conflict" | null> {
  const [pair] = await sql`
    select c.id from controls c join control_links cl on cl.control_id = c.id
    join risks r on r.id = cl.risk_id and r.archived_at is null
    join risk_links rl on rl.risk_id = r.id
    join processes p on p.id = rl.process_id and p.archived_at is null
    where c.id = ${input.controlId} and c.created_by = ${actor.id} and c.archived_at is null
      and p.id = ${input.processId}
    order by r.id limit 1 for share of c, cl, r, rl, p
  `;
  if (!pair) return null;
  const [saved] = await sql<{ id: number; nextDueOn: string }>`
    insert into control_attestations (control_id, process_id, attested_by_owner, attested_label, request_key,
      result, comment, attested_on, next_due_on, period_months)
    values (${input.controlId}, ${input.processId}, ${actor.id}, ${actor.label}, ${input.requestKey}::uuid,
      ${input.result}, ${input.comment}, ${input.attestedOn}::date,
      (${input.attestedOn}::date + make_interval(months => ${input.periodMonths}))::date, ${input.periodMonths})
    on conflict (attested_by_owner, request_key) do nothing
    returning id, next_due_on::text as "nextDueOn"
  `;
  if (!saved) {
    const [existing] = await sql<{ id: number; nextDueOn: string }>`
      select id, next_due_on::text as "nextDueOn" from control_attestations
      where attested_by_owner = ${actor.id} and request_key = ${input.requestKey}::uuid
        and control_id = ${input.controlId} and process_id = ${input.processId}
        and result = ${input.result} and comment = ${input.comment} and attested_on = ${input.attestedOn}::date
        and period_months = ${input.periodMonths}
    `;
    return existing ?? "conflict";
  }
  await logDecision(sql, actor, "control", input.controlId, "control-attestation",
    input.result === "works" ? "Аттестация владельца: контроль работает" : "Аттестация владельца: контроль не работает",
    { attestationId: saved.id, processId: input.processId, attestedOn: input.attestedOn, nextDueOn: saved.nextDueOn });
  return saved;
}

export async function attestationSignals(sql: Sql, ownerId: string | null, today: string) {
  const [summary] = await sql.query<AttestationSummary>(`
    with latest as (
      select distinct on (a.control_id, a.process_id) ${COLUMNS},
        p.process_name as "processName", p.control_name as "controlName", (a.next_due_on < $2::date) as overdue
      from control_attestations a join (${ACTIVE_PAIRS}) p
        on p.control_id = a.control_id and p.process_id = a.process_id
      where ($1::text is null or p.created_by = $1)
      order by a.control_id, a.process_id, a.attested_on desc, a.id desc
    ), signals as (
      select * from latest where overdue or result = 'not_works'
      order by overdue desc, "nextDueOn", "controlName", "processName", id limit 25
    )
    select count(*)::int as total,
      count(*) filter (where overdue)::int as overdue,
      count(*) filter (where result = 'not_works')::int as "notWorks",
      count(*) filter (where overdue or result = 'not_works')::int as "signalCount",
      coalesce((select jsonb_agg(to_jsonb(s) order by s.overdue desc, s."nextDueOn", s."controlName", s."processName", s.id)
        from signals s), '[]'::jsonb) as rows
    from latest`, [ownerId, today]);
  return summary;
}
