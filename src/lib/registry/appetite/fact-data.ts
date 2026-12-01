import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import type { FactInput, FactRow, LimitInput } from "./model.ts";
import { activeVersion, versionLimits } from "./version-data.ts";

export async function canReportKri(sql: Sql, kriId: string, ownerId: string | null) {
  const [row] = await sql<{ allowed: boolean }>`
    with reviewers as (
      select user_id from app_admins union select user_id from app_roles where role in ('sur', 'sur_head')
    )
    select (${ownerId}::text is null or k.created_by = ${ownerId} or exists (
      select 1 from kri_links l join risks r on r.id = l.risk_id and r.archived_at is null
      where l.kri_id = k.id and l.created_by in (select user_id from reviewers) and (
        r.created_by = ${ownerId} or exists (
          select 1 from risk_links rl join processes p on p.id = rl.process_id and p.archived_at is null
          where rl.risk_id = r.id and rl.created_by in (select user_id from reviewers)
            and coalesce(p.on_event_owner_id, p.created_by) = ${ownerId}
        )
      )
    )) as allowed from kris k where k.id = ${kriId} and k.archived_at is null
  `;
  return Boolean(row?.allowed);
}

export async function limitForKri(sql: Sql, kriId: string, asOf: string): Promise<LimitInput | null> {
  const version = await activeVersion(sql, asOf);
  if (!version) return null;
  const rows = await versionLimits(sql, version.id);
  return rows.find(row => row.scope === "kri" && row.targetId === kriId) ?? null;
}

export async function listKriFacts(sql: Sql, kriId: string, today: string) {
  const rows = await sql<FactRow>`select id, kri_id as "kriId", measured_on::text as day, value::float8 as value, unit, comment,
      author_label as author, created_at::text as "createdAt" from kri_facts where kri_id = ${kriId}
      order by measured_on desc, id desc limit 100`;
  const version = await activeVersion(sql, today);
  const limits = version ? await versionLimits(sql, version.id) : [];
  const limit = limits.find((row) => row.scope === "kri" && row.targetId === kriId) ?? null;
  const sameDay = rows[0]?.day === today;
  const factVersion = !rows.length || sameDay ? version : await activeVersion(sql, rows[0].day);
  const factLimits = !rows.length || sameDay ? limits : factVersion ? await versionLimits(sql, factVersion.id) : [];
  const factLimit = factLimits.find((row) => row.scope === "kri" && row.targetId === kriId) ?? null;
  return {
    rows,
    limit,
    factLimit,
    today,
    version: version ? { id: version.id, version: version.version, title: version.title, effective: version.effective } : null,
  };
}

export async function saveKriFact(sql: Sql, actor: Actor, input: FactInput, full: boolean, today: string) {
  if (input.day > today) throw exchangeError(400, "Дата измерения не может быть позже сегодняшней");
  await sql`select id from kris where id = ${input.kriId} and archived_at is null for update`;
  if (!await canReportKri(sql, input.kriId, full ? null : actor.id)) throw exchangeError(403, "Для вашей роли этот КИР недоступен для ввода факта");
  const limit = await limitForKri(sql, input.kriId, input.day);
  if (limit && limit.unit !== input.unit) throw exchangeError(400, `Для этой даты укажите утверждённую единицу измерения «${limit.unit}»`);
  const [prior] = await sql<{ id: number; same: boolean }>`
    select id, (value = ${input.value} and unit = ${input.unit} and comment = ${input.comment} and author_id = ${actor.id}) as same
    from kri_facts where kri_id = ${input.kriId} and measured_on = ${input.day}::date order by id desc limit 1
  `;
  if (prior?.same) return { id: prior.id };
  const [row] = await sql<{ id: number }>`
    insert into kri_facts (kri_id, measured_on, value, unit, comment, author_id, author_label)
    values (${input.kriId}, ${input.day}::date, ${input.value}, ${input.unit}, ${input.comment}, ${actor.id}, ${actor.label}) returning id
  `;
  await logDecision(sql, actor, "kri", input.kriId, "kri-fact-save", "Зарегистрирован факт КИР", { id: row.id, date: input.day, value: input.value, unit: input.unit });
  return row;
}
