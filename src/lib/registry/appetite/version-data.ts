import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import type { LimitInput, VersionInput, VersionRow } from "./model.ts";

type LimitRow = LimitInput & { id: number; versionId: number };
const LIMIT_COLUMNS = `id, version_id as "versionId", scope, target_id as "targetId", metric, direction,
  signal_level::float8 as signal, control_level::float8 as control, unit`;

export function versionLimits(sql: Sql, versionId: number) {
  return sql.query<LimitRow>(`select ${LIMIT_COLUMNS} from risk_appetite_limits where version_id = $1 order by scope, target_id, metric`, [versionId]);
}

export async function activeVersion(sql: Sql, asOf: string) {
  const [row] = await sql<{ id: number; version: number; title: string; effective: string }>`
    select id, version, title, effective_from::text as effective from risk_appetite_versions where status in ('approved', 'archived')
      and approved_at is not null and effective_from <= ${asOf}::date order by effective_from desc, version desc limit 1
  `;
  return row ?? null;
}

export async function listVersions(sql: Sql) {
  const [versions, limits] = await Promise.all([
    sql<Omit<VersionRow, "limits">>`
      select v.id, v.version, v.title, v.effective_from::text as effective, v.status, v.notes, v.copied_from as "copiedFrom",
        v.author_label as author, v.author_id as "authorId", v.review_note as "reviewNote", coalesce(h.name, v.reviewed_by) as "reviewedBy",
        coalesce(a.name, v.approved_by) as "approvedBy", v.approved_at::text as "approvedAt"
      from risk_appetite_versions v left join "user" h on h.id = v.reviewed_by left join "user" a on a.id = v.approved_by
      order by v.version desc
    `,
    sql.query<LimitRow>(`select ${LIMIT_COLUMNS} from risk_appetite_limits order by version_id, scope, target_id, metric`),
  ]);
  const by = new Map<number, LimitRow[]>();
  for (const row of limits) {
    const group = by.get(row.versionId) ?? [];
    group.push(row);
    by.set(row.versionId, group);
  }
  return versions.map(version => ({ ...version, limits: by.get(version.id) ?? [] }));
}

export async function appetiteOptions(sql: Sql, views: Record<string, boolean>) {
  const [types, processes, codes, kris] = await Promise.all([
    views["view.risks"] ? sql<{ id: string; name: string }>`select value as id, value as name from dictionaries where kind = 'risk_type' union select 'Прочее', 'Прочее' order by name` : [],
    views["view.processes"] ? sql<{ id: string; name: string }>`select id, name from processes where archived_at is null order by name, id` : [],
    views["view.on_report"] ? sql<{ id: string; name: string }>`select code as id, title as name from tech_process_codes where is_active order by sort_order, code` : [],
    views["view.kri"] ? sql<{ id: string; name: string }>`select id, name from kris where archived_at is null order by name, id` : [],
  ]);
  return { risk_type: types, process: processes, tech_process: codes, kri: kris };
}

export async function lockVersions(sql: Sql) {
  await sql`lock table risk_appetite_versions in share row exclusive mode`;
}

async function lockVersion(sql: Sql, id: number) {
  const [row] = await sql<{ status: string; version: number; author: string; submittedBy: string | null; reviewed: string | null; effective: string }>`
    select status, version, author_id as author, submitted_by as "submittedBy", reviewed_by as reviewed, effective_from::text as effective
    from risk_appetite_versions where id = ${id} for update
  `;
  if (!row) throw exchangeError(404, "Версия риск-аппетита не найдена");
  return row;
}

export async function saveVersion(sql: Sql, actor: Actor, input: VersionInput) {
  const { id, title, effective, notes, copiedFrom } = input;
  if (id !== undefined) {
    if ((await lockVersion(sql, id)).status !== "draft") throw exchangeError(409, "Изменять можно только черновик");
    await sql`update risk_appetite_versions set title = ${title}, effective_from = ${effective}::date, notes = ${notes} where id = ${id}`;
    await logDecision(sql, actor, "appetite", String(id), "appetite-save", "Изменён черновик риск-аппетита");
    return { id };
  }
  await lockVersions(sql);
  if (copiedFrom && !(await sql`select id from risk_appetite_versions where id = ${copiedFrom} and approved_at is not null`).length) {
    throw exchangeError(400, "Выберите утверждённую версию для копирования");
  }
  const [row] = await sql<{ id: number }>`
    insert into risk_appetite_versions (title, effective_from, notes, version, copied_from, author_id, author_label)
    select ${title}, ${effective}::date, ${notes}, coalesce(max(version), 0) + 1, ${copiedFrom ?? null}, ${actor.id}, ${actor.label}
    from risk_appetite_versions returning id
  `;
  if (copiedFrom) await sql`insert into risk_appetite_limits (version_id, scope, target_id, metric, direction, signal_level, control_level, unit)
    select ${row.id}, scope, target_id, metric, direction, signal_level, control_level, unit from risk_appetite_limits where version_id = ${copiedFrom}`;
  await logDecision(sql, actor, "appetite", String(row.id), "appetite-create", "Создан черновик риск-аппетита", { copiedFrom: copiedFrom ?? null });
  return row;
}

const TARGET_SQL = {
  risk_type: "select value from dictionaries where kind = 'risk_type' and value = $1",
  process: "select id from processes where id = $1 and archived_at is null",
  tech_process: "select code from tech_process_codes where code = $1 and is_active",
  kri: "select id from kris where id = $1 and archived_at is null",
} as const;

async function checkTarget(sql: Sql, row: Pick<LimitInput, "scope" | "targetId">) {
  if (row.scope === "risk_type" && row.targetId === "Прочее") return;
  if (!(await sql.query(TARGET_SQL[row.scope], [row.targetId])).length) throw exchangeError(400, "Выберите действующий объект лимита");
}

async function checkTargets(sql: Sql, limits: Pick<LimitInput, "scope" | "targetId">[]) {
  const byScope = new Map<keyof typeof TARGET_SQL, Set<string>>();
  for (const row of limits) {
    if (row.scope === "risk_type" && row.targetId === "Прочее") continue;
    const set = byScope.get(row.scope) ?? new Set();
    set.add(row.targetId);
    byScope.set(row.scope, set);
  }
  for (const [scope, ids] of byScope) {
    if (!ids.size) continue;
    const query = TARGET_SQL[scope].replace("= $1", "= any($1)");
    const found = await sql.query(query, [Array.from(ids)]);
    if (found.length !== ids.size) throw exchangeError(400, "Выберите действующий объект лимита");
  }
}

export async function saveLimit(sql: Sql, actor: Actor, versionId: number, row: LimitInput) {
  if ((await lockVersion(sql, versionId)).status !== "draft") throw exchangeError(409, "Лимиты меняются только в черновике");
  await checkTarget(sql, row);
  const { id, scope, targetId, metric, direction, signal, control, unit } = row;
  if ((await sql`select id from risk_appetite_limits where version_id = ${versionId} and scope = ${scope}
      and target_id = ${targetId} and metric = ${metric} and id <> ${id ?? 0}`).length) {
    throw exchangeError(409, "Такой лимит уже есть в версии");
  }
  if (id === undefined && (await versionLimits(sql, versionId)).length >= 150) throw exchangeError(400, "Одна версия может содержать до 150 лимитов");
  const [saved] = id === undefined ? await sql<{ id: number }>`
    insert into risk_appetite_limits (version_id, scope, target_id, metric, direction, signal_level, control_level, unit)
    values (${versionId}, ${scope}, ${targetId}, ${metric}, ${direction}, ${signal}, ${control}, ${unit}) returning id`
    : await sql<{ id: number }>`
      update risk_appetite_limits set scope = ${scope}, target_id = ${targetId}, metric = ${metric}, direction = ${direction},
        signal_level = ${signal}, control_level = ${control}, unit = ${unit}
      where id = ${id} and version_id = ${versionId} returning id`;
  if (!saved) throw exchangeError(404, "Лимит не найден");
  await logDecision(sql, actor, "appetite", String(versionId), "appetite-limit-save", "Сохранён лимит риск-аппетита", saved);
  return saved;
}

export async function removeLimit(sql: Sql, actor: Actor, versionId: number, id: number) {
  if ((await lockVersion(sql, versionId)).status !== "draft") throw exchangeError(409, "Лимиты меняются только в черновике");
  if (!(await sql`delete from risk_appetite_limits where id = ${id} and version_id = ${versionId} returning id`).length) {
    throw exchangeError(404, "Лимит не найден");
  }
  await logDecision(sql, actor, "appetite", String(versionId), "appetite-limit-delete", "Удалён лимит риск-аппетита", { id });
  return { id };
}

export async function stepVersion(sql: Sql, actor: Actor, rights: { edit: boolean; review: boolean; approve: boolean },
  input: { id: number; action: string; comment: string }, today: string) {
  const { id, action, comment } = input;
  const row = await lockVersion(sql, id);
  let next = "";
  if (rights.edit && row.status === "draft" && action === "delete") {
    await sql`delete from risk_appetite_versions where id = ${id}`;
    await logDecision(sql, actor, "appetite", String(id), "appetite-delete", "Черновик риск-аппетита удалён");
    return { id };
  }
  if (rights.edit && row.status === "draft" && action === "submit") {
    const limits = await versionLimits(sql, id);
    if (!limits.length) throw exchangeError(400, "Добавьте хотя бы один лимит");
    await checkTargets(sql, limits);
    next = "pending";
  }
  if (rights.edit && row.status === "pending" && action === "withdraw" && [row.submittedBy, row.author].includes(actor.id)) next = "draft";
  if (rights.review && row.status === "pending" && action === "review" && row.author !== actor.id && !row.reviewed) next = "pending";
  if (rights.approve && row.status === "pending" && row.author !== actor.id && row.submittedBy !== actor.id) {
    if (action === "return" && comment) next = "draft";
    if (action === "approve") {
      await checkTargets(sql, await versionLimits(sql, id));
      next = "approved";
    }
  }
  if (rights.approve && row.status === "approved" && action === "archive") {
    const active = await activeVersion(sql, today);
    if (active && active.id !== id && row.effective <= today && active.effective >= row.effective) next = "archived";
  }
  if (!next) throw exchangeError(409, "Действие недоступно на текущем этапе или для вашей роли");
  await sql`update risk_appetite_versions set status = ${next},
    submitted_by = case when ${action} = 'submit' then ${actor.id} when ${next} = 'draft' then null else submitted_by end,
    reviewed_by = case when ${action} = 'review' then ${actor.id} when ${next} = 'draft' then null else reviewed_by end,
    review_note = case when ${comment} <> '' then ${comment} else review_note end,
    approved_by = case when ${action} = 'approve' then ${actor.id} else approved_by end,
    approved_at = case when ${action} = 'approve' then now() else approved_at end
    where id = ${id}`;
  await logDecision(sql, actor, "appetite", String(id), `appetite-${action}`, "Обновлена версия риск-аппетита", { before: row.status, after: next, comment });
  return { id };
}
