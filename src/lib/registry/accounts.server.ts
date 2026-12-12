import { hashPassword } from "@better-auth/utils/password";
import { getSql } from "@/lib/db";
import { DIRECTORY_SAMPLE } from "@/lib/registry/directory-sample";
import { TEST_ACCOUNTS } from "@/lib/registry/test-accounts";
import { TRAINING_PASSWORDS } from "@/lib/registry/training-passwords.server";
import { trainingModeActive } from "@/lib/runtime-mode";

/** Создаёт тестовые учётки, если их ещё нет. Существующие пароли не перезаписывает. */
let ready: Promise<void> | null = null;

export function ensureTestAccounts(): Promise<void> {
  if (!previewWithoutDatabase()) return Promise.resolve();
  ready ??= ensureTestAccountsOnce().catch((error) => {
    ready = null;
    throw error;
  });
  return ready;
}

/** Учебный вход в превью: id из переключателя → фактическая учётная запись с той же почтой. */
export async function resolveTrainingUserId(accountId: string): Promise<string | null> {
  if (!previewWithoutDatabase()) return null;
  await ensureTestAccounts();
  const account = Object.values(TEST_ACCOUNTS).find((item) => item.id === accountId);
  if (!account) return null;
  const sql = await getSql();
  const rows = await sql<{ id: string }>`select id from "user" where lower(email) = ${account.email} limit 1`;
  return rows[0]?.id ?? null;
}

/** RR-151: учебные учётные записи и учебный вход — только при явном флаге учебного режима. */
function previewWithoutDatabase(): boolean {
  return trainingModeActive();
}

export type TrainingLogin = { email: string; password: string; name: string; role: string };

/** Карточки учебного входа для экрана входа. Вне учебного режима — пустой список, паролей нет. */
export async function listTrainingLogins(): Promise<TrainingLogin[]> {
  if (!previewWithoutDatabase()) return [];
  await ensureTestAccounts();
  return (Object.keys(TEST_ACCOUNTS) as (keyof typeof TEST_ACCOUNTS)[]).map((key) => ({
    email: TEST_ACCOUNTS[key].email,
    password: TRAINING_PASSWORDS[key],
    name: TEST_ACCOUNTS[key].name,
    role: TEST_ACCOUNTS[key].role,
  }));
}

async function ensureTestAccountsOnce(): Promise<void> {
  const sql = await getSql();
  for (const [key, account] of Object.entries(TEST_ACCOUNTS) as [keyof typeof TEST_ACCOUNTS, (typeof TEST_ACCOUNTS)[keyof typeof TEST_ACCOUNTS]][]) {
    await sql`
      insert into "user" (id, name, email, "emailVerified", "createdAt", "updatedAt")
      values (${account.id}, ${account.name}, ${account.email}, true, now(), now())
      on conflict (email) do nothing
    `;
    const rows = await sql<{ id: string }>`
      select id from "user" where lower(email) = ${account.email} limit 1
    `;
    const userId = rows[0]?.id;
    if (!userId) throw new Error("Не удалось подготовить тестовый вход");
    const creds = await sql<{ id: string }>`
      select id from "account" where "userId" = ${userId} and "providerId" = 'credential' limit 1
    `;
    if (!creds[0]) {
      const hash = await hashPassword(TRAINING_PASSWORDS[key]);
      await sql`
        insert into "account" (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
        values (${`${userId}-cred`}, ${userId}, 'credential', ${userId}, ${hash}, now(), now())
      `;
    }
    if (account.appRole) {
      await sql`
        insert into app_roles (user_id, email, label, role)
        values (${userId}, ${account.email}, ${account.name}, ${account.appRole})
        on conflict (user_id) do update set email = excluded.email, label = excluded.label, role = excluded.role
      `;
    }
    if (account.expert) {
      await sql`
        insert into expert_profiles (user_id, kind, email, label)
        values (${userId}, ${account.expert}, ${account.email}, ${account.name})
        on conflict (user_id, kind) do update set email = excluded.email, label = excluded.label
      `;
    }
    if (account.externalKey) await linkTrainingEmployee(sql, account.externalKey, account.email);
  }
  await sql`
    insert into app_admins (user_id, email, label)
    values (${TEST_ACCOUNTS.admin.id}, ${TEST_ACCOUNTS.admin.email}, ${TEST_ACCOUNTS.admin.name})
    on conflict (user_id) do update set email = excluded.email, label = excluded.label
  `;
  if (previewWithoutDatabase()) {
    await sql`
      insert into app_admins (user_id, email, label)
      values ('dev-user', '', 'Администратор')
      on conflict (user_id) do nothing
    `;
  }
}

async function linkTrainingEmployee(sql: Awaited<ReturnType<typeof getSql>>, externalKey: string, email: string) {
  const person = DIRECTORY_SAMPLE.people.find((item) => item.externalKey === externalKey);
  if (!person) return;
  const existing = await sql<{ id: string }>`select id from employees where external_key = ${externalKey} limit 1`;
  if (existing[0]) {
    await sql`
      update employees
      set email = ${email}, name = ${person.name}, unit = ${person.unitName}, title = ${person.title},
          active = true, unit_key = ${person.unitExternalKey}
      where external_key = ${externalKey}
    `;
  } else {
    await sql`
      insert into employees (
        id, name, unit, email, title, active, provider, external_key, unit_key, source, synced_at
      ) values (
        ${person.id}, ${person.name}, ${person.unitName}, ${email}, ${person.title}, true, 'file',
        ${externalKey}, ${person.unitExternalKey}, 'directory', now()
      )
      on conflict (id) do update set
        email = excluded.email,
        name = excluded.name,
        unit = excluded.unit,
        title = excluded.title,
        active = true,
        external_key = excluded.external_key,
        unit_key = excluded.unit_key
    `;
  }
  await sql`
    insert into org_units (id, name)
    select 'OU-' || substr(md5(lower(btrim(${person.unitName}))), 1, 12), btrim(${person.unitName})
    on conflict (name) do nothing
  `;
  await sql`
    update employees e set unit_id = u.id
    from org_units u
    where e.external_key = ${externalKey}
      and lower(u.name) = lower(btrim(${person.unitName}))
      and e.unit_id is distinct from u.id
  `;
}
