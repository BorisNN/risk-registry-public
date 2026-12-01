import type { Sql } from "./programs.ts";
import type { ProcessAuditResult, ProcessAuditResultMember } from "../types.ts";

export function processAuditResults(sql: Sql, processId: string, userId: string, canSeePlan: boolean) {
  return sql<ProcessAuditResult>`
    select a.completed_on::text as "completedOn",
           s.score, s.scored, s.tests, s.critical_failure as "criticalFailure",
           exists (
             select 1 from audit_plan_items i
             where i.plan_id = a.id and i.process_id = p.id and i.control_id = '' and i.test_name = '' and i.partial_scope <> ''
           ) as partial
    from processes p
    join audit_scores s on s.process_id = p.id
    join audit_plans a on a.id = s.audit_id
    where p.id = ${processId} and p.archived_at is null
      and a.completed_on is not null and a.archived_at is null and s.scored > 0
      and (${canSeePlan} or exists (
        select 1 from process_audit_result_access g where g.process_id = p.id and g.user_id = ${userId}
      ))
    order by a.completed_on desc, s.computed_at desc, s.audit_id
  `;
}

export function listProcessAuditResultMembers(sql: Sql, processId: string) {
  return sql<ProcessAuditResultMember>`
    select u.id, u.email, u.name
    from process_audit_result_access g
    join "user" u on u.id = g.user_id
    where g.process_id = ${processId}
    order by u.name, u.email
  `;
}

export async function addProcessAuditResultMember(sql: Sql, processId: string, email: string) {
  const accounts = await sql<{ id: string }>`
    select id from "user" where lower(email) = ${email} order by id limit 2
  `;
  if (accounts.length !== 1) throw new Error("Не найден единственный пользователь с таким адресом");
  const [process] = await sql`select id from processes where id = ${processId} and archived_at is null for update`;
  if (!process) throw new Error("Действующий процесс не найден");
  return (await sql`
    insert into process_audit_result_access (process_id, user_id) values (${processId}, ${accounts[0].id})
    on conflict do nothing returning user_id
  `).length > 0;
}

export async function removeProcessAuditResultMember(sql: Sql, processId: string, userId: string) {
  return (await sql`
    delete from process_audit_result_access where process_id = ${processId} and user_id = ${userId} returning user_id
  `).length > 0;
}
