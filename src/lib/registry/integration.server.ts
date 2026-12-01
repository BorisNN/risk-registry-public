import { getSql } from "@/lib/db";
import { incidentEventAccess, isAppRole } from "@/lib/registry/access";
import { collectAlerts, keycloakPlan, pyrusPlan, type DueSource } from "@/lib/integrations/plan";

async function isAdmin(userId: string): Promise<boolean> {
  const store = await import("./store");
  const access = await store.fetchAccess(userId);
  return Boolean(access.isAdmin);
}

export async function integrationBrief(userId: string) {
  const store = await import("./store");
  const eventScope = incidentEventAccess(await store.fetchAccess(userId));
  const sql = await getSql();
  const rows = await sql<DueSource>`
    select 'incident' as entity, id, name as title, due_on as "dueOn", 'инцидент' as purpose, '' as "hrefId"
    from incidents i where archived_at is null and due_on <> '' and (
      i.card_kind <> 'on_event' or ${eventScope.view} or (${eventScope.own} and exists
        (select 1 from incident_on_events e where e.incident_id = i.id and e.created_by = ${userId}))
    )
    union all
    select 'recommendation', id, title, due_on, 'задача', ''
    from recommendations where archived_at is null and due_on <> '' and status not in ('Подтверждена', 'Отклонена')
    union all
    select 'transfer', id, contract, due_on, 'договор', risk_id
    from transfers where archived_at is null and due_on <> ''
  `;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
  return {
    keycloak: keycloakPlan(process.env),
    pyrus: pyrusPlan(process.env),
    alerts: collectAlerts(rows, today),
  };
}

export async function listSsoGroups(userId: string) {
  if (!(await isAdmin(userId))) return [];
  const sql = await getSql();
  return sql<{ groupName: string; role: string }>`
    select group_name as "groupName", role from sso_group_roles order by group_name
  `;
}

export async function saveSsoGroup(userId: string, groupName: string, role: string) {
  if (!(await isAdmin(userId))) throw new Error("Группы Keycloak назначает администратор");
  const name = groupName.trim().slice(0, 200);
  if (!name) throw new Error("Укажите группу Keycloak");
  if (!isAppRole(role)) throw new Error("Такой роли в реестре нет");
  const sql = await getSql();
  await sql`
    insert into sso_group_roles (group_name, role) values (${name}, ${role})
    on conflict (group_name) do update set role = ${role}
  `;
}

export async function removeSsoGroup(userId: string, groupName: string) {
  if (!(await isAdmin(userId))) throw new Error("Группы Keycloak назначает администратор");
  const sql = await getSql();
  await sql`delete from sso_group_roles where group_name = ${groupName.trim().slice(0, 200)}`;
}

