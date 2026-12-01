import { createHash } from "node:crypto";
import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { type Confirmation, type ConfirmInput, type OwnerReportRow, type ReportRow, type ReportSnapshot } from "./report-model.ts";
import { included, rowRef } from "./report-review.ts";

type ScopeRow = { owner: string; kind: "code" | "asset"; id: string };
export type ConfirmStats = { total: number; confirmed: number; percent: number; rows: Record<string, { confirmedBy: string; confirmedAt: string; note: string } | null> };
export type OwnerPack = { id: number; organization: string; asOf: string; status: string; rows: OwnerReportRow[] };

export async function confirmationScope(sql: Sql) {
  const rows = await sql<ScopeRow>`
    with owners as (
      select u.id from "user" u join app_roles r on r.user_id = u.id and r.role = 'owner'
      where not exists (
          select 1 from app_admins a where a.user_id = u.id
            or (u."emailVerified" and a.user_id = 'email:' || lower(btrim(u.email)))
        )
        and not exists (select 1 from role_grants g where g.role = 'owner' and g.key = 'act.report_confirm_rows' and not g.allowed)
    ), processes_owned as (
      select p.id, p.tech_process_code as code, o.id as owner
      from processes p join owners o on o.id = coalesce(p.on_event_owner_id, p.created_by) where p.archived_at is null
    ), trusted as (
      select user_id from app_admins union select user_id from app_roles where role in ('sur','sur_head')
    )
    select p.owner, 'code' as kind, p.code as id from processes_owned p where p.code is not null
    union select o.id, 'code', coalesce(s.tech_process_code,p.tech_process_code)
      from subprocesses s join processes p on p.id = s.parent_id and p.archived_at is null
      join owners o on o.id = coalesce(s.on_event_owner_id,s.created_by)
      where s.archived_at is null and coalesce(s.tech_process_code,p.tech_process_code) is not null
        and (s.tech_process_code is not null or s.on_event_owner_id is not null or o.id = coalesce(p.on_event_owner_id,p.created_by))
    union select o.id, 'asset', i.id from it_systems i join owners o on o.id = i.created_by where i.archived_at is null
    union select p.owner, 'asset', i.id from it_links l join processes_owned p on p.id = l.process_id
      join it_systems i on i.id = l.it_id and i.archived_at is null where l.created_by in (select user_id from trusted)
  `;
  const by = new Map<string, Set<string>>();
  for (const row of rows) {
    const key = `${row.kind}:${row.id}`;
    const owners = by.get(key) ?? new Set<string>();
    owners.add(row.owner);
    by.set(key, owners);
  }
  return by;
}

type Index = Awaited<ReturnType<typeof confirmationScope>>;
type Subject = { key: string; section: OwnerReportRow["section"]; row: ReportRow; fingerprint: string; owners: Set<string> };

function subject(section: OwnerReportRow["section"], row: ReportRow, scope: Index): Subject | null {
  if (!included(row)) return null;
  const sources = (row.assetIds ?? []).map(id => `asset:${id}`);
  const sourceCode = row.sourceCode ?? (typeof row.values.code === "string" ? row.values.code : "");
  if (sourceCode) sources.push(`code:${sourceCode}`);
  const owners = new Set(sources.flatMap(source => [...(scope.get(source) ?? [])]));
  if (!owners.size) return null;
  const key = rowRef(section, row.key);
  const stable = Object.entries(row.values).filter(([, value]) => value !== null && value !== "").sort(([a], [b]) => a.localeCompare(b));
  const fingerprint = createHash("sha256").update(JSON.stringify([key, stable])).digest("hex");
  return { key, section, row, fingerprint, owners };
}

function subjects(snapshot: ReportSnapshot, scope: Index) {
  return snapshot.sections.flatMap(section => section.rows.map(row => subject(section.id, row, scope)))
    .filter((row): row is Subject => row !== null);
}

async function confirmations(sql: Sql, ids: number[], rowKey?: string) {
  return sql.query<Confirmation & { packId: number; label: string }>(`
    select pack_id as "packId", row_key as "rowKey", fingerprint, confirmed_by as "confirmedBy",
      confirmed_label as label, confirmed_at::text as "confirmedAt", note
    from report_pack_row_confirms where pack_id = any($1::int[])
    ${rowKey === undefined ? "" : "and row_key = $2"}
  `, rowKey === undefined ? [ids] : [ids, rowKey]);
}

function validConfirmation(row: Subject, item: Confirmation | undefined) {
  return !!item && item.fingerprint === row.fingerprint && row.owners.has(item.confirmedBy);
}

export async function packConfirmStats(sql: Sql, id: number, snapshot: ReportSnapshot): Promise<ConfirmStats> {
  const [scope, saved] = await Promise.all([confirmationScope(sql), confirmations(sql, [id])]);
  const byKey = new Map(saved.map(row => [row.rowKey, row]));
  const rows = subjects(snapshot, scope);
  const output: ConfirmStats["rows"] = {};
  let confirmed = 0;
  for (const row of rows) {
    const result = byKey.get(row.key);
    if (result && validConfirmation(row, result)) {
      confirmed++;
      output[row.key] = { confirmedBy: result.label, confirmedAt: result.confirmedAt, note: result.note };
    } else output[row.key] = null;
  }
  return { total: rows.length, confirmed, percent: rows.length ? Math.round(confirmed * 100 / rows.length) : 100, rows: output };
}

export async function ownerReportRows(sql: Sql, userId: string, packId?: number): Promise<OwnerPack[]> {
  const packs = await sql<{ id: number; organization: string; asOf: string; status: string; snapshot: ReportSnapshot; frozen: ConfirmStats | null }>`
    select id, organization, as_of::text as "asOf", status, snapshot,
      case when status = 'approved' then confirmation_snapshot end as frozen from report_packs
    where case when ${packId ?? null}::int is null then status in ('draft','ready') else id = ${packId ?? null} end
    order by as_of desc, id desc
  `;
  if (!packs.length) return [];
  const liveIds = packs.filter(pack => !pack.frozen).map(pack => pack.id);
  const [scope, saved] = await Promise.all([confirmationScope(sql), liveIds.length ? confirmations(sql, liveIds) : []]);
  const byKey = new Map(saved.map(row => [`${row.packId}:${row.rowKey}`, row]));
  return packs.flatMap(({ snapshot, frozen, ...pack }) => {
    const rows = subjects(snapshot, scope).filter(row => row.owners.has(userId)).map(row => ({
      key: row.key, section: row.section, values: row.row.values, fingerprint: row.fingerprint,
      confirmed: frozen ? Boolean(frozen.rows[row.key]) : validConfirmation(row, byKey.get(`${pack.id}:${row.key}`)),
    }));
    return rows.length ? [{ ...pack, rows }] : [];
  });
}

export async function confirmReportRow(sql: Sql, actor: Actor, input: ConfirmInput) {
  const [pack] = await sql<{ status: string; snapshot: ReportSnapshot }>`select status, snapshot from report_packs where id = ${input.id} for update`;
  if (!pack || pack.status === "approved") throw exchangeError(409, "Пакет недоступен для подтверждения строк");
  const section = pack.snapshot.sections.find(item => input.rowKey.startsWith(`${item.id}:`));
  const source = section?.rows.find(item => rowRef(section.id, item.key) === input.rowKey);
  const row = section && source ? subject(section.id, source, await confirmationScope(sql)) : null;
  if (!row || !row.owners.has(actor.id)) throw exchangeError(403, "Для вашей роли строка недоступна");
  if (row.fingerprint !== input.fingerprint) throw exchangeError(409, "Строка изменилась. Обновите страницу и проверьте значения.");
  const [prior] = await confirmations(sql, [input.id], row.key);
  if (validConfirmation(row, prior) && !input.note) return { id: input.id };
  await sql`
    insert into report_pack_row_confirms (pack_id, row_key, tech_process_code, entity_ref, fingerprint, confirmed_by, confirmed_label, note)
    values (${input.id}, ${row.key}, ${row.row.sourceCode || row.row.values.code || null}, ${row.row.assetIds?.[0] ?? null},
      ${row.fingerprint}, ${actor.id}, ${actor.label}, ${input.note})
    on conflict (pack_id,row_key) do update set fingerprint = excluded.fingerprint, confirmed_by = excluded.confirmed_by,
      confirmed_label = excluded.confirmed_label, confirmed_at = now(), tech_process_code = excluded.tech_process_code,
      entity_ref = excluded.entity_ref, note = excluded.note
  `;
  await logDecision(sql, actor, "report_pack", String(input.id), "report-owner-confirm", "Владелец подтвердил строку 0420721",
    { rowKey: row.key, fingerprint: row.fingerprint, note: input.note });
  return { id: input.id };
}
