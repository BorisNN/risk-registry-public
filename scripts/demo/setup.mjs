import { readFile } from "node:fs/promises";
import { hashPassword, verifyPassword } from "better-auth/crypto";
import pg from "pg";

const ownerUrl = process.env.DEMO_DATABASE_OWNER_URL?.trim();
const password = process.env.DEMO_LOGIN_PASSWORD;
const userId = "demo-nfo";
const email = "demo-nfo@example.com";

async function configureDemo() {
  const url = new URL(ownerUrl ?? "file:///");
  if (!["postgres:", "postgresql:"].includes(url.protocol) || url.pathname !== "/risk_registry_demo") {
    throw new Error("Укажите отдельную базу risk_registry_demo в DEMO_DATABASE_OWNER_URL.");
  }
  if (!password || password.length < 20 || password.length > 128) {
    throw new Error("Задайте случайный пароль длиной от 20 до 128 символов в DEMO_LOGIN_PASSWORD.");
  }

  const client = new pg.Client({ connectionString: ownerUrl });
  await client.connect();
  try {
    await client.query("begin");
    await client.query("select pg_advisory_xact_lock(hashtext('risk-registry:demo-setup'))");
    const { rows: [state] } = await client.query(`
      select current_database() as database,
        exists (select from "user" where id <> $1) as other_users,
        exists (select from processes where id not like 'DEMO-%') as other_processes
    `, [userId]);
    if (state.database !== "risk_registry_demo" || state.other_users || state.other_processes) {
      throw new Error("Загрузка допускается только в выделенную демо-базу.");
    }

    const { rows: [account] } = await client.query(`
      select a.password from "account" a join "user" u on u.id = a."userId"
      where a."providerId" = 'credential' and u.id = $1 and u.email = $2
    `, [userId, email]);
    if (account) {
      if (!await verifyPassword({ hash: account.password, password })) {
        throw new Error("Укажите действующий пароль демо-учётной записи.");
      }
    } else {
      await client.query(`
        insert into "user" (id, name, email, "emailVerified") values ($1, 'Демо НФО', $2, false)
      `, [userId, email]);
      await client.query(`
        insert into "account" (id, "userId", "accountId", "providerId", password, "updatedAt")
        values ($1, $1, $1, 'credential', $2, now())
      `, [userId, await hashPassword(password)]);
    }

    await client.query(await readFile(new URL("./data.sql", import.meta.url), "utf8"));

    await client.query(`
      revoke create on schema public from public;
      revoke temporary on database risk_registry_demo from public;
      grant connect on database risk_registry_demo to risk_registry_demo_app;
      grant usage on schema public to risk_registry_demo_app;
      grant select on all tables in schema public to risk_registry_demo_app;
      grant insert, delete on "session" to risk_registry_demo_app;
    `);

    const { rows: [permissions] } = await client.query(`
      select
        (select rolcanlogin and not (rolsuper or rolcreatedb or rolcreaterole or rolreplication or rolbypassrls)
         from pg_roles where rolname = 'risk_registry_demo_app') as limited_login,
        exists (select from pg_auth_members m join pg_roles r on r.oid = m.member
          where r.rolname = 'risk_registry_demo_app') as has_memberships,
        has_database_privilege('risk_registry_demo_app', 'risk_registry_demo', 'CREATE,TEMP')
          or has_schema_privilege('risk_registry_demo_app', 'public', 'CREATE') as can_create,
        exists (
          select from pg_class c join pg_namespace n on n.oid = c.relnamespace
          where n.nspname = 'public' and c.relkind in ('r', 'p', 'v', 'm', 'f')
            and (pg_get_userbyid(c.relowner) = 'risk_registry_demo_app'
              or (c.relname <> 'session' and has_table_privilege(
                'risk_registry_demo_app', c.oid, 'INSERT,UPDATE,DELETE,TRUNCATE,TRIGGER'
              )))
        ) as can_change_data
    `);
    if (!permissions.limited_login || permissions.has_memberships || permissions.can_create || permissions.can_change_data) {
      throw new Error("Права PostgreSQL-роли risk_registry_demo_app превышают допустимые для демо.");
    }

    await client.query(await readFile(new URL("./0001_input.sql", import.meta.url), "utf8"));
    await client.query("commit");
    console.log(`Демо НФО подготовлено. Логин: ${email}`);
  } finally {
    await client.end();
  }
}

configureDemo().catch((error) => {
  console.error("[demo] Настройка прервана:", error.code ?? error.message);
  process.exitCode = 1;
});
