import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { packConfirmStats, type ConfirmStats } from "./confirm-data.ts";
import { reapplyOverrides } from "./override-data.ts";
import { map0420721 } from "./report-map.ts";
import { priorPeriod, snapshotBeforePeriodClose, type PackSummary, type ReportInput, type ReportPack, type ReportSnapshot } from "./report-model.ts";

const PACK_COLUMNS = `id, period_year as year, period_type as period, as_of::text as "asOf", organization, families, force_full as full,
  exclusions, baseline_id as "baselineId", status, author_label as author, review_note as note,
  approved_label as "approvedBy", approved_at::text as "approvedAt", updated_at::text as "updatedAt",
  (completeness->>'percent')::int as percent, (completeness->>'errors')::int as errors`;

export function listPacks(sql: Sql) {
  return sql.query<PackSummary>(`select ${PACK_COLUMNS} from report_packs order by as_of desc, id desc`);
}

export async function getPack(sql: Sql, id: number) {
  const [row] = await sql.query<ReportPack & { frozenConfirmations: ConfirmStats | null }>(`select ${PACK_COLUMNS}, snapshot, completeness, confirmation_snapshot as "frozenConfirmations" from report_packs where id = $1`, [id]);
  if (!row) throw exchangeError(404, "Сборник не найден");
  return row;
}

export async function savePack(sql: Sql, actor: Actor, input: ReportInput, today: string) {
  await sql`set transaction isolation level repeatable read`;
  if (input.id !== undefined) {
    const [prior] = await sql<{ status: string; period: string; year: number; sameOrganization: boolean }>`
      select status, period_type as period, period_year as year,
        lower(btrim(organization)) = lower(${input.organization}) as "sameOrganization"
      from report_packs where id = ${input.id} for update
    `;
    if (!prior || prior.status !== "draft") throw exchangeError(409, "Обновлять можно только черновик сборника");
    if (prior.period !== input.period || prior.year !== input.year) throw exchangeError(400, "Для другого периода создайте отдельный сборник");
    if (!prior.sameOrganization) throw exchangeError(400, "Для другой организации создайте отдельный сборник");
  }
  const prior = priorPeriod(input.year, input.period);
  const [previous] = await sql<{ id: number; snapshot: ReportSnapshot }>`
    select id, snapshot from report_packs where status = 'approved' and period_year = ${prior.year}
      and period_type = ${prior.period} and lower(btrim(organization)) = lower(${input.organization})
  `;
  const { asOf, snapshot: computed, completeness: rawChecks } = await map0420721(sql, input, previous?.snapshot.sections ?? null, today);
  const { snapshot, completeness } = input.id === undefined ? { snapshot: computed, completeness: rawChecks }
    : await reapplyOverrides(sql, actor, input.id, computed, input, previous?.snapshot ?? null);
  const values = JSON.stringify(snapshot);
  const checks = JSON.stringify(completeness);
  const exclusions = JSON.stringify(input.exclusions);
  const [row] = input.id === undefined ? await sql<{ id: number }>`
    insert into report_packs (period_type, period_year, as_of, organization, families, force_full, exclusions,
      baseline_id, snapshot, completeness, computed_snapshot, computed_completeness, author_id, author_label)
    values (${input.period}, ${input.year}, ${asOf}::date, ${input.organization}, ${input.families}::text[], ${input.full}, ${exclusions}::jsonb,
      ${previous?.id ?? null}, ${values}::jsonb, ${checks}::jsonb, ${JSON.stringify(computed)}::jsonb, ${JSON.stringify(rawChecks)}::jsonb, ${actor.id}, ${actor.label})
    on conflict do nothing returning id`
    : await sql<{ id: number }>`
      update report_packs set families = ${input.families}::text[], force_full = ${input.full},
        exclusions = ${exclusions}::jsonb, baseline_id = ${previous?.id ?? null}, snapshot = ${values}::jsonb,
        completeness = ${checks}::jsonb, computed_snapshot = ${JSON.stringify(computed)}::jsonb,
        computed_completeness = ${JSON.stringify(rawChecks)}::jsonb, updated_at = now() where id = ${input.id} and status = 'draft'
        returning id`;
  if (!row) throw exchangeError(409, "Для организации и квартала уже есть сборник");
  await logDecision(sql, actor, "report_pack", String(row.id), "report-refresh", "Сохранён срез формы 0420721",
    { asOf, baselineId: previous?.id ?? null, errors: completeness.errors });
  return row;
}

export async function stepPack(sql: Sql, actor: Actor, rights: { edit: boolean; approve: boolean }, id: number, action: string, note: string) {
  const [row] = await sql<{ status: string; author: string; submitted: string | null; asOf: string; errors: number; snapshot: ReportSnapshot }>`
    select status, author_id as author, submitted_by as submitted, as_of::text as "asOf",
      (completeness->>'errors')::int as errors, snapshot from report_packs where id = ${id} for update
  `;
  if (!row) throw exchangeError(404, "Сборник не найден");
  let next = "";
  if (rights.edit && row.status === "draft" && action === "delete") {
    await sql`delete from report_packs where id = ${id}`;
    await logDecision(sql, actor, "report_pack", String(id), "report-delete", "Удалён черновик формы 0420721");
    return { id };
  }
  if (rights.edit && row.status === "draft" && action === "ready") next = "ready";
  if (rights.edit && row.status === "ready" && action === "withdraw") next = "draft";
  if (rights.approve && row.status === "ready" && row.author !== actor.id && row.submitted !== actor.id) {
    if (action === "approve") next = "approved";
    if (action === "return" && note) next = "draft";
  }
  if (!next) throw exchangeError(409, "Действие недоступно. Для возврата укажите причину.");
  if (next !== "draft" && snapshotBeforePeriodClose(row.snapshot, row.asOf)) {
    throw exchangeError(409, "Пересоберите срез после окончания отчётного квартала");
  }
  if (next !== "draft" && row.errors !== 0) throw exchangeError(409, "Исправьте обязательные пункты чеклиста");
  const confirmations = next === "approved" ? await packConfirmStats(sql, id, row.snapshot) : null;
  await sql`
    update report_packs set status = ${next}, updated_at = now(),
      submitted_by = case when ${next} = 'ready' then ${actor.id} when ${next} = 'draft' then null else submitted_by end,
      approved_by = case when ${next} = 'approved' then ${actor.id} else approved_by end,
      approved_label = case when ${next} = 'approved' then ${actor.label} else approved_label end,
      approved_at = case when ${next} = 'approved' then now() else approved_at end,
      confirmation_snapshot = case when ${next} = 'approved' then ${JSON.stringify(confirmations)}::jsonb else confirmation_snapshot end,
      review_note = case when ${note} <> '' then ${note} else review_note end where id = ${id}
  `;
  await logDecision(sql, actor, "report_pack", String(id), `report-${action}`, "Изменён статус сборника 0420721",
    { before: row.status, after: next, note });
  return { id };
}
