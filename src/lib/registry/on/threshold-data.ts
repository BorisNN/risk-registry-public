import { thresholdLevel } from "../levels/data.ts";
import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { rtoQuery, type ResilienceRights } from "./bia-data.ts";
import type { ThresholdInput, ThresholdRow, Transition } from "./resilience.ts";

export function listThresholds(sql: Sql, ownerId: string | null, codes: string[]) {
  return sql.query<ThresholdRow>(`
    select t.id, t.tech_process_code as code, t.period_from::text as effective, t.version, t.status,
      t.allowed_downtime_minutes as downtime, t.allowed_total_downtime_minutes_12m as total,
      t.level_determination_id as "determinationId", t.level_snapshot as "levelSnapshot",
      (t.level_snapshot->>'signalValue')::int as "signalValue", (t.level_snapshot->>'controlValue')::int as "controlValue",
      (100 * t.allowed_degradation_share)::float8 as "degradationPct", t.override_reason as reason,
      t.submission_note as "submissionNote", coalesce(u.name, t.drafted_by_sur) as author, t.approved_at::text as "approvedAt", coalesce(a.name, t.approved_by_eio) as "approvedBy", r.rto,
      coalesce((select jsonb_agg(jsonb_build_object('ownerId', x.owner_id, 'ownerLabel', x.owner_label,
        'status', x.status, 'comment', x.comment) order by x.owner_label, x.owner_id)
        from on_threshold_reviews x where x.threshold_id = t.id and ($1::text is null or x.owner_id = $1)), '[]') as reviews
    from on_thresholds t left join "user" u on u.id = t.drafted_by_sur left join "user" a on a.id = t.approved_by_eio left join (${rtoQuery()}) r on r.code = t.tech_process_code
    where $1::text is null or (t.tech_process_code = any($2::text[]) and t.status <> 'draft')
    order by t.tech_process_code, t.version desc
  `, [ownerId, codes]);
}

export function thresholdRtos(sql: Sql) {
  return sql.query<{ code: string; rto: number }>(rtoQuery());
}

async function checkRto(sql: Sql, code: string, downtime: number, reason: string) {
  const [row] = await sql.query<{ rto: number }>(`select rto from (${rtoQuery()}) q where code = $1`, [code]);
  if (row && downtime > row.rto && !reason) throw exchangeError(400, `Порог превышает ЦВВ ${row.rto} мин. Укажите обоснование отклонения.`);
}

export async function saveThreshold(sql: Sql, actor: Actor, input: ThresholdInput) {
  const { id, code, effective, downtime, degradationPct, total, reason } = input;
  if (!(await sql`select code from tech_process_codes where code = ${code} and is_active for update`).length) {
    throw exchangeError(400, "Выберите действующий код ТПр");
  }
  await checkRto(sql, code, downtime, reason);
  const [before] = id === undefined ? [] : await sql<{ determinationId: number | null }>`
    select level_determination_id as "determinationId", period_from::text as effective, allowed_downtime_minutes as downtime,
      allowed_degradation_share::float8 * 100 as "degradationPct", allowed_total_downtime_minutes_12m as total, override_reason as reason
    from on_thresholds where id = ${id} and tech_process_code = ${code} and status = 'draft' for update
  `;
  const determinationId = input.determinationId ?? before?.determinationId ?? null;
  const level = await thresholdLevel(sql, determinationId, code, effective, input);
  const levelJson = level ? JSON.stringify(level) : null;
  const rows = id === undefined
    ? await sql<{ id: number }>`
      insert into on_thresholds (tech_process_code, version, period_from, allowed_downtime_minutes, allowed_degradation_share,
        allowed_total_downtime_minutes_12m, override_reason, drafted_by_sur, level_determination_id, level_snapshot)
      select ${code}, coalesce(max(version), 0) + 1, ${effective}::date, ${downtime}, ${degradationPct / 100}, ${total}, ${reason}, ${actor.id}, ${determinationId}, ${levelJson}::jsonb
      from on_thresholds where tech_process_code = ${code} on conflict do nothing returning id`
    : await sql<{ id: number }>`
      update on_thresholds set period_from = ${effective}::date, allowed_downtime_minutes = ${downtime},
        allowed_degradation_share = ${degradationPct / 100}, allowed_total_downtime_minutes_12m = ${total}, override_reason = ${reason},
        level_determination_id = ${determinationId}, level_snapshot = ${levelJson}::jsonb
      where id = ${id} and tech_process_code = ${code} and status = 'draft' returning id`;
  if (!rows.length) throw exchangeError(409, "Доступен один черновик на код. Проверьте статус действующей версии.");
  await logDecision(sql, actor, "on", code, "threshold-save", "Сохранена версия порогов ОН", { id: rows[0].id, before: before ?? null, after: { effective, downtime, degradationPct, total, reason } });
  return rows[0];
}

export async function stepThreshold(sql: Sql, actor: Actor, rights: ResilienceRights, codes: string[], input: Transition) {
  // Draft writes also lock the catalog entry before the threshold version.
  const [catalog] = await sql<{ active: boolean }>`
    select c.is_active as active from tech_process_codes c join on_thresholds t on t.tech_process_code = c.code
    where t.id = ${input.id} for share of c
  `;
  const [row] = await sql<{ code: string; author: string; status: string; downtime: number; reason: string; determinationId: number | null; effective: string; total: number; degradationPct: number; signalValue: number | null; controlValue: number | null }>`
    select tech_process_code as code, drafted_by_sur as author, status, allowed_downtime_minutes as downtime, override_reason as reason,
      level_determination_id as "determinationId", period_from::text as effective, allowed_total_downtime_minutes_12m as total,
      (100 * allowed_degradation_share)::float8 as "degradationPct", (level_snapshot->>'signalValue')::int as "signalValue",
      (level_snapshot->>'controlValue')::int as "controlValue"
    from on_thresholds where id = ${input.id} for update
  `;
  if (!row || (rights.owner && !codes.includes(row.code))) throw exchangeError(404, "Версия порога недоступна");
  const { action, comment = "" } = input;
  if (rights.owner && row.status === "owner_review" && ["realistic", "unrealistic"].includes(action)) {
    if (action === "unrealistic" && !comment) throw exchangeError(400, "Объясните, почему порог нереалистичен");
    await sql`insert into on_threshold_reviews (threshold_id, owner_id, owner_label, status, comment)
      values (${input.id}, ${actor.id}, ${actor.label}, ${action}, ${comment}) on conflict (threshold_id, owner_id)
      do update set status = excluded.status, comment = excluded.comment, owner_label = excluded.owner_label, updated_at = now()`;
    await logDecision(sql, actor, "on", row.code, "threshold-feedback", "Владелец оставил отзыв о пороге", { id: input.id, action, comment });
    return { id: input.id };
  }
  let next = "";
  if (rights.draftThreshold && row.status === "draft" && action === "delete") {
    await sql`delete from on_thresholds where id = ${input.id}`;
    await logDecision(sql, actor, "on", row.code, "threshold-delete", "Черновик порога удалён", { id: input.id });
    return { id: input.id };
  }
  if (rights.draftThreshold && row.status === "draft" && action === "request-review") next = "owner_review";
  if (rights.draftThreshold && ["draft", "owner_review"].includes(row.status) && action === "submit") {
    const reviews = await sql<{ status: string }>`select status from on_threshold_reviews where threshold_id = ${input.id}`;
    if ((!reviews.length || reviews.some(review => review.status === "unrealistic")) && !comment) {
      throw exchangeError(400, "Укажите причину отправки без положительного отзыва или ответ на замечания");
    }
    next = "pending_eio";
  }
  if (rights.draftThreshold && row.status === "owner_review" && action === "return") next = "draft";
  if (rights.approveThreshold && row.status === "pending_eio" && row.author !== actor.id) {
    if (action === "approve") next = "approved";
    if (action === "return" && comment) next = "draft";
  }
  if (!next) throw exchangeError(409, "Действие недоступно на текущем этапе. Для возврата ЕИО укажите причину.");
  if (next === "draft") await sql`delete from on_threshold_reviews where threshold_id = ${input.id}`;
  if (next !== "draft") {
    if (!catalog?.active) throw exchangeError(409, "Для согласования порога нужен действующий код ТПр");
    await thresholdLevel(sql, row.determinationId, row.code, row.effective, row);
    await checkRto(sql, row.code, row.downtime, row.reason);
  }
  await sql`
    update on_thresholds set status = ${next}, submission_note = case when ${action} in ('submit', 'return') then ${comment} else submission_note end,
      approved_by_eio = case when ${next} = 'approved' then ${actor.id} else approved_by_eio end,
      approved_at = case when ${next} = 'approved' then now() else approved_at end where id = ${input.id}
  `;
  await logDecision(sql, actor, "on", row.code, `threshold-${action}`, "Изменён статус порогов ОН", { id: input.id, before: row.status, after: next, comment });
  return { id: input.id };
}
