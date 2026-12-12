/**
 * RR-153: снятие доступа сотрудника, деактивированного в источнике.
 *
 * Для сотрудников из списка, которые после синхронизации неактивны и у которых нет
 * другой активной записи с той же почтой, снимаются роли, права администратора,
 * профили экспертов и выдачи правил сопоставления, удаляются сессии и отзываются
 * ключи API. Каждое снятие пишется в audit_events (entity = access_revoke).
 * Вызывается внутри транзакции синхронизации: при ошибке откатывается вся синхронизация.
 */
import type { Sql } from "@/lib/db";
import { writeAccessAudit, type AccessActor } from "./access-audit.server";

export type RevokeSummary = { users: number; roles: number; admins: number; profiles: number; sessions: number; keys: number };

export async function revokeAccessOfInactiveEmployees(sql: Sql, employeeIds: string[], actor: AccessActor): Promise<RevokeSummary> {
  const summary: RevokeSummary = { users: 0, roles: 0, admins: 0, profiles: 0, sessions: 0, keys: 0 };
  const ids = [...new Set(employeeIds.filter(Boolean))];
  if (!ids.length) return summary;
  const emailRows = await sql<{ email: string }>`
    select distinct lower(e.email) as email from employees e
    where e.id = any(${ids}::text[]) and e.email <> '' and not e.active
      and not exists (
        select 1 from employees other
        where other.active and other.email <> '' and lower(other.email) = lower(e.email)
      )
  `;
  for (const { email } of emailRows) {
    const users = await sql<{ id: string }>`select id from "user" where lower(email) = ${email}`;
    const targets = [...users.map((row) => row.id), `email:${email}`];
    const roles = await sql<{ userId: string; role: string }>`
      delete from app_roles where user_id = any(${targets}::text[]) or lower(email) = ${email}
      returning user_id as "userId", role`;
    const admins = await sql<{ userId: string }>`
      delete from app_admins where user_id = any(${targets}::text[]) or lower(email) = ${email}
      returning user_id as "userId"`;
    const profiles = await sql<{ userId: string; kind: string }>`
      delete from expert_profiles where user_id = any(${targets}::text[]) or lower(email) = ${email}
      returning user_id as "userId", kind`;
    await sql`delete from role_mapping_grants where user_id = any(${targets}::text[])`;
    const userIds = users.map((row) => row.id);
    const sessions = userIds.length
      ? await sql<{ id: string }>`delete from "session" where "userId" = any(${userIds}::text[]) returning id`
      : [];
    const keys = userIds.length
      ? await sql<{ id: string; label: string }>`
          update api_keys set revoked_at = now()
          where created_by = any(${userIds}::text[]) and revoked_at is null
          returning id, label`
      : [];
    summary.roles += roles.length;
    summary.admins += admins.length;
    summary.profiles += profiles.length;
    summary.sessions += sessions.length;
    summary.keys += keys.length;
    if (!roles.length && !admins.length && !profiles.length && !sessions.length && !keys.length) continue;
    summary.users += 1;
    await writeAccessAudit(sql, actor, {
      entity: "access_revoke",
      entityId: userIds[0] ?? `email:${email}`,
      action: "deactivated",
      summary: `Доступ закрыт: сотрудник ${email} неактивен в источнике`,
      before: {
        email,
        admin: admins.length > 0,
        roles: roles.map((row) => row.role),
        profiles: profiles.map((row) => row.kind),
        sessions: sessions.length,
        apiKeys: keys.map((row) => ({ id: row.id, label: row.label })),
      },
      after: { admin: false, roles: [], profiles: [], sessions: 0, apiKeys: [] },
    });
  }
  return summary;
}
