import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import type { ProfileInput, Quarter, TechCode, TechProfile, TechSegment, TechTarget } from "./tech.ts";

const CODE_COLS = `code, operator_family as family, title, description, is_active as active, sort_order as "sortOrder"`;
const TARGET_TABLES = { process: "processes", subprocess: "subprocesses" } as const;

export function listTechCodes(sql: Sql) {
  return sql.query<TechCode>(`select ${CODE_COLS} from tech_process_codes order by sort_order, code`);
}

export function listTechSegments(sql: Sql) {
  return sql<TechSegment>`select code, title_ru as title, description from tech_segments order by code`;
}

export async function saveTechCode(sql: Sql, actor: Actor, input: Omit<TechCode, "family">, create: boolean) {
  const { code, title, description, active, sortOrder } = input;
  const rows = create
    ? await sql`insert into tech_process_codes (code, operator_family, title, description, is_active, sort_order)
        values (${code}, 'CUSTOM', ${title}, ${description}, ${active}, ${sortOrder}) on conflict do nothing returning code`
    : await sql`update tech_process_codes set title = ${title}, description = ${description}, is_active = ${active},
        sort_order = ${sortOrder} where code = ${code} returning code`;
  if (!rows.length) throw exchangeError(create ? 409 : 404, create ? "Такой код уже есть" : "Код не найден");
  await logDecision(sql, actor, "on", code, "tech-code-save", "Сохранён код технологического процесса");
  return { code };
}

export async function saveTechSegment(sql: Sql, actor: Actor, row: TechSegment) {
  const [saved] = await sql`update tech_segments set title_ru = ${row.title}, description = ${row.description}
    where code = ${row.code} returning code`;
  if (!saved) throw exchangeError(404, "Технологический участок не найден");
  await logDecision(sql, actor, "on", row.code, "tech-segment-save", "Сохранён технологический участок");
  return { code: row.code };
}

export async function getTechLink(sql: Sql, target: TechTarget) {
  const [row] = await sql.query<{ code: string | null; incidentOwnerId: string | null }>(
    `select tech_process_code as code, on_event_owner_id as "incidentOwnerId" from ${TARGET_TABLES[target.kind]} where id = $1 and archived_at is null`, [target.id],
  );
  if (!row) throw exchangeError(404, "Карточка не найдена");
  const extras = target.kind === "process" ? await extraCodes(sql, target.id) : [];
  return { ...row, extras };
}

async function extraCodes(sql: Sql, processId: string) {
  const rows = await sql<{ code: string }>`select code from process_tech_codes where process_id = ${processId} and not is_primary order by code`;
  return rows.map((item) => item.code);
}

async function syncPrimaryTechCode(sql: Sql, processId: string, code: string | null) {
  if (!code) {
    await sql`delete from process_tech_codes where process_id = ${processId} and is_primary`;
    return;
  }
  await sql`delete from process_tech_codes where process_id = ${processId} and is_primary and code is distinct from ${code}`;
  await sql`
    insert into process_tech_codes (process_id, code, is_primary)
    values (${processId}, ${code}, true)
    on conflict (process_id, code) do update set is_primary = true
  `;
}

export async function setTechLink(sql: Sql, actor: Actor, target: TechTarget, code: string | null, incidentOwnerId?: string | null) {
  const table = TARGET_TABLES[target.kind];
  if (code && !(await sql`select code from tech_process_codes where code = ${code} and is_active for share`).length) {
    throw exchangeError(400, "Выберите действующий код ТПр");
  }
  const [row] = await sql.query<{ code: string | null; incidentOwnerId: string | null }>(
    `select tech_process_code as code, on_event_owner_id as "incidentOwnerId" from ${table} where id = $1 and archived_at is null for update`, [target.id],
  );
  if (!row) throw exchangeError(404, "Карточка не найдена");
  if (row.code !== code) {
    await sql.query(`update ${table} set tech_process_code = $1 where id = $2`, [code, target.id]);
    await logDecision(sql, actor, target.kind, target.id, "tech-process-link", "Обновлена связь с технологическим процессом",
      { before: row.code, after: code });
  }
  if (target.kind === "process") await syncPrimaryTechCode(sql, target.id, row.code !== code ? code : row.code);
  if (incidentOwnerId !== undefined && incidentOwnerId !== row.incidentOwnerId) {
    if (incidentOwnerId && !(await sql`select user_id from app_roles where user_id = ${incidentOwnerId} and role = 'owner'
      and user_id not like 'email:%'`).length) throw exchangeError(400, "Выберите действующую учётную запись владельца");
    await sql.query(`update ${table} set on_event_owner_id = $1 where id = $2`, [incidentOwnerId, target.id]);
    await logDecision(sql, actor, target.kind, target.id, "on-event-owner-link", "Обновлено назначение владельца для регистрации событий ОН");
  }
  return { code: row.code !== code ? code : row.code, incidentOwnerId: incidentOwnerId === undefined ? row.incidentOwnerId : incidentOwnerId, extras: target.kind === "process" ? await extraCodes(sql, target.id) : [] };
}

export async function setProcessExtras(sql: Sql, actor: Actor, processId: string, extras: string[]) {
  const [proc] = await sql<{ code: string | null }>`select tech_process_code as code from processes where id = ${processId} and archived_at is null for update`;
  if (!proc) throw exchangeError(404, "Карточка не найдена");
  const requested = [...new Set(extras.filter((code) => code && code !== proc.code))];
  if (requested.length > 12) throw exchangeError(400, "Дополнительных кодов не больше двенадцати");
  if (requested.length) {
    const valid = await sql<{ code: string }>`
      select c.code from tech_process_codes c
      where c.code = any(${requested}::text[])
        and (c.is_active or exists (select 1 from process_tech_codes j where j.process_id = ${processId} and j.code = c.code))
    `;
    if (valid.length !== requested.length) throw exchangeError(400, "Выберите действующие коды ТПр");
  }
  await sql`delete from process_tech_codes where process_id = ${processId} and not is_primary and not (code = any(${requested}::text[]))`;
  if (requested.length) {
    await sql`
      insert into process_tech_codes (process_id, code, is_primary)
      select ${processId}, unnest(${requested}::text[]), false
      on conflict (process_id, code) do nothing
    `;
  }
  await logDecision(sql, actor, "process", processId, "tech-process-extras", "Обновлены дополнительные коды ТПр. Основной код не изменён.", { extras: requested });
  return { code: proc.code, extras: requested };
}

export async function getItSegments(sql: Sql, id: string) {
  const rows = await sql<{ code: string | null }>`
    select t.segment_code as code from it_systems i left join it_tech_segments t on t.it_id = i.id
    where i.id = ${id} and i.archived_at is null order by t.segment_code
  `;
  if (!rows.length) throw exchangeError(404, "ИТ-объект не найден");
  return rows.flatMap(row => row.code ? [row.code] : []);
}

export async function setItSegments(sql: Sql, actor: Actor, id: string, codes: string[]) {
  if (!(await sql`select id from it_systems where id = ${id} and archived_at is null for update`).length) {
    throw exchangeError(404, "ИТ-объект не найден");
  }
  const valid = await sql`select code from tech_segments where code = any(${codes}::text[])`;
  if (valid.length !== codes.length) throw exchangeError(400, "Выбран неизвестный технологический участок");
  const before = await getItSegments(sql, id);
  const after = [...codes].sort();
  if (JSON.stringify(before) === JSON.stringify(after)) return before;
  await sql`delete from it_tech_segments where it_id = ${id} and not (segment_code = any(${after}::text[]))`;
  await sql`insert into it_tech_segments (it_id, segment_code)
    select ${id}, unnest(${after}::text[]) on conflict do nothing`;
  await logDecision(sql, actor, "it", id, "tech-segments-link", "Обновлены технологические участки ИТ-объекта", { before, after });
  return after;
}

export function listTechProfiles(sql: Sql, period: Quarter, showProcessLinks: boolean) {
  return sql<TechProfile>`
    select c.code, c.operator_family as family, c.title, c.description, c.is_active as active, c.sort_order as "sortOrder",
      coalesce(p.description_override, '') as "descriptionOverride", coalesce(p.owner, '') as owner,
      h.planned_operating_hours_next_period::float8 as hours,
      round(h.planned_operating_hours_next_period * 60)::int as minutes, h.confirmed_at::text as "confirmedAt",
      case when ${showProcessLinks} then coalesce((
        select jsonb_agg(to_jsonb(t) order by t.name, t.id) from (
          select id, name, null::text as "parentId", true as "primary" from processes where tech_process_code = c.code and archived_at is null
          union all
          select p.id, p.name, null::text, false from process_tech_codes j
            join processes p on p.id = j.process_id and p.archived_at is null
            where j.code = c.code and not j.is_primary and p.tech_process_code is distinct from j.code
          union all select s.id, s.name, s.parent_id, true from subprocesses s join processes p on p.id = s.parent_id and p.archived_at is null
            where s.tech_process_code = c.code and s.archived_at is null
        ) t
      ), '[]'::jsonb) else '[]'::jsonb end as processes
    from tech_process_codes c left join tech_process_profiles p on p.code = c.code
    left join tech_process_hours h on h.code = c.code and h.year = ${period.year} and h.quarter = ${period.quarter}
    where c.is_active or h.code is not null
    order by c.sort_order, c.code
  `;
}

export async function saveTechProfile(sql: Sql, actor: Actor, input: ProfileInput) {
  const { code, year, quarter, descriptionOverride, owner, hours, confirm } = input;
  if (!(await sql`select code from tech_process_codes where code = ${code} and is_active for share`).length) {
    throw exchangeError(400, "Выберите действующий код ТПр");
  }
  await sql`insert into tech_process_profiles (code, description_override, owner)
    values (${code}, ${descriptionOverride}, ${owner})
    on conflict (code) do update set description_override = excluded.description_override, owner = excluded.owner, updated_at = now()`;
  await sql`insert into tech_process_hours (code, year, quarter, planned_operating_hours_next_period, confirmed_by, confirmed_at)
    values (${code}, ${year}, ${quarter}, ${hours}, ${confirm ? actor.id : null}, case when ${confirm} then now() else null end)
    on conflict (code, year, quarter) do update set planned_operating_hours_next_period = excluded.planned_operating_hours_next_period,
      confirmed_by = excluded.confirmed_by, confirmed_at = excluded.confirmed_at`;
  await logDecision(sql, actor, "on", code, "tech-profile-save",
    confirm ? "Подтверждены часы работы технологического процесса" : "Сохранён черновик профиля технологического процесса",
    { year, quarter, hours, confirmed: confirm });
  return { code, year, quarter };
}
