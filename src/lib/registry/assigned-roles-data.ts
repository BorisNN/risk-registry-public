import type { Sql } from "../db";

export async function identityOf(sql: Sql, userId: string) {
  const [row] = await sql<{ name: string; email: string; emailVerified: boolean }>`
    select name, email, "emailVerified" from "user" where id = ${userId} limit 1
  `;
  return {
    email: (row?.email || "").trim().toLowerCase(),
    emailVerified: row?.emailVerified === true,
    label: row?.name || row?.email || "Коллега",
  };
}

/** RR-153: учётная запись, связанная по почте только с неактивными сотрудниками, доступа не имеет. */
export async function deactivatedInDirectory(sql: Sql, email: string) {
  if (!email) return false;
  const [row] = await sql<{ n: number; active: boolean }>`
    select count(*)::int as n, coalesce(bool_or(active), false) as active
    from employees where email <> '' and lower(email) = ${email}
  `;
  return Number(row?.n ?? 0) > 0 && !row.active;
}

export async function bindPendingRoles(root: Sql, userId: string) {
  await root.transaction(async (sql: Sql) => {
    const who = await identityOf(sql, userId);
    if (!who.emailVerified || !who.email || (await deactivatedInDirectory(sql, who.email))) return;
    const pendingId = `email:${who.email}`;
    await sql`
      update app_admins set user_id = ${userId}, label = ${who.label}
      where user_id = ${pendingId}
        and not exists (select 1 from app_admins where user_id = ${userId})
    `;
    await sql`
      update app_roles set user_id = ${userId}, label = ${who.label}
      where user_id = ${pendingId}
        and not exists (select 1 from app_roles where user_id = ${userId})
    `;
    await sql`
      update expert_profiles pending set user_id = ${userId}, label = ${who.label}
      where pending.user_id = ${pendingId}
        and not exists (
          select 1 from expert_profiles current_profile
          where current_profile.user_id = ${userId} and current_profile.kind = pending.kind
        )
    `;
  });
}
