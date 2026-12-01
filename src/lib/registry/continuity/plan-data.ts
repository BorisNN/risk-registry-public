import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { noteContinuityImpact } from "./impact-data.ts";
import type { PlanInput, PlanRow, ProcessChoice } from "./model.ts";

type Rights = { owner: boolean; edit: boolean; manage: boolean; approve: boolean };

export function continuityProcesses(sql: Sql, ownerId: string | null, includeBia: boolean) {
  return sql<ProcessChoice>`
    select p.id, p.name, p.tech_process_code as code, b.rto, b.rpo
    from processes p left join lateral (
      select rto_minutes as rto, rpo_minutes as rpo from bia_assessments b
      where ${includeBia} and b.process_id = p.id and b.status = 'approved' and b.tech_process_code = p.tech_process_code
      order by b.version desc limit 1
    ) b on true
    where p.archived_at is null and (${ownerId}::text is null or coalesce(p.on_event_owner_id, p.created_by) = ${ownerId})
    order by p.name, p.id
  `;
}

export function listContinuity(sql: Sql, ownerId: string | null, planId: number | null = null) {
  return sql<PlanRow>`
    select c.id, c.series_id::text as series, c.version, c.kind, c.title, c.is_template as "isTemplate", c.template_id as "templateId",
      c.rto_target as rto, c.rpo_target as rpo, c.steps, c.roles_contacts as contacts, c.file_refs as files, c.status,
      c.created_by as "authorId", c.author_label as author, c.submitted_by as "submittedBy", c.approved_label as "approvedBy",
      c.approved_at::text as "approvedAt", c.review_note as note, coalesce(c.legacy_kind, '') as "legacyKind",
      coalesce(x.ids, '{}'::text[]) as "processIds",
      coalesce(x.names, '{}'::text[]) as "processNames", coalesce(x.codes, '{}'::text[]) as codes
    from continuity_plans c left join lateral (
      select array_agg(q.process_id order by coalesce(p.name, q.process_name), q.process_id) as ids,
        array_agg(coalesce(p.name, q.process_name) order by coalesce(p.name, q.process_name), q.process_id) as names,
        array_agg(distinct q.tech_process_code order by q.tech_process_code) filter (where q.tech_process_code is not null) as codes,
        count(*) as n, count(*) filter (where p.archived_at is null and coalesce(p.on_event_owner_id, p.created_by) = ${ownerId}) as own
      from continuity_plan_processes q left join processes p on p.id = q.process_id where q.plan_id = c.id
    ) x on true
    where (${planId}::int is null or c.id = ${planId})
      and (${ownerId}::text is null or (c.is_template and c.status = 'approved') or (x.n > 0 and x.own = x.n))
    order by c.is_template, c.title, c.version desc, c.id
  `;
}

type LockedPlan = { id: number; series: string; version: number; status: string; author: string; submittedBy: string | null; isTemplate: boolean; templateId: number | null; kind: string; steps: unknown[]; contacts: unknown[] };

export async function lockPlan(sql: Sql, actor: Pick<Actor, "id">, owner: boolean, id: number) {
  const [row] = await sql<LockedPlan>`
    select c.id, c.series_id::text as series, c.version, c.status, c.created_by as author, c.submitted_by as "submittedBy",
      c.is_template as "isTemplate", c.template_id as "templateId", c.kind, c.steps, c.roles_contacts as contacts from continuity_plans c
    where c.id = ${id} and (not ${owner} or (
      not c.is_template and exists (select 1 from continuity_plan_processes q where q.plan_id = c.id)
      and not exists (select 1 from continuity_plan_processes q left join processes p on p.id = q.process_id where q.plan_id = c.id
        and (p.id is null or p.archived_at is not null or coalesce(p.on_event_owner_id, p.created_by) <> ${actor.id}))
    )) for update of c
  `;
  if (!row) throw exchangeError(404, "План непрерывности недоступен");
  return row;
}

export async function saveContinuity(sql: Sql, actor: Actor, rights: Rights, input: PlanInput) {
  if (!rights.edit || (input.isTemplate && !rights.manage)) throw exchangeError(403, "Для вашей роли изменение плана недоступно");
  if (input.id && input.sourceId) throw exchangeError(400, "Выберите редактирование или создание версии");
  await sql`lock table continuity_plans in share row exclusive mode`;
  const processRows = await sql<{ id: string; name: string; code: string | null; owner: string }>`
    select p.id, p.name, p.tech_process_code as code, coalesce(p.on_event_owner_id, p.created_by) as owner
    from processes p where p.id = any(${input.processIds}::text[]) and p.archived_at is null
      and (not ${rights.owner} or coalesce(p.on_event_owner_id, p.created_by) = ${actor.id}) order by p.id for share of p
  `;
  if (processRows.length !== input.processIds.length) throw exchangeError(403, "Выберите действующие процессы из своей области доступа");
  const referenceId = input.id ?? input.sourceId;
  const prior = referenceId ? await lockPlan(sql, actor, rights.owner, referenceId) : null;
  if (input.templateId && !(await sql`select id from continuity_plans where id = ${input.templateId} and is_template
    and approved_at is not null and kind = ${input.kind}
    and (status = 'approved' or id = ${prior?.templateId ?? null})`).length) throw exchangeError(400, "Выберите утверждённый шаблон этого типа");
  let id = input.id;
  const steps = JSON.stringify(input.steps), contacts = JSON.stringify(input.contacts), files = JSON.stringify(input.files);
  if (id) {
    if (prior?.status !== "draft" || prior.isTemplate !== input.isTemplate || prior.kind !== input.kind) {
      throw exchangeError(409, "Можно изменить черновик с тем же типом плана");
    }
    await sql`update continuity_plans set title = ${input.title}, template_id = ${input.templateId ?? null},
      rto_target = ${input.rto}, rpo_target = ${input.rpo}, steps = ${steps}::jsonb,
      roles_contacts = ${contacts}::jsonb, file_refs = ${files}::jsonb, updated_at = now() where id = ${id}`;
    await sql`delete from continuity_plan_processes where plan_id = ${id}`;
  } else {
    const source = prior;
    if (source && (source.status !== "approved" || source.kind !== input.kind || source.isTemplate !== input.isTemplate)) {
      throw exchangeError(409, "Новую версию можно создать из действующего плана того же типа");
    }
    const [saved] = await sql<{ id: number }>`
      insert into continuity_plans (series_id, version, kind, is_template, template_id, title, rto_target, rpo_target, steps,
        roles_contacts, file_refs, created_by, author_label)
      values (coalesce(${source?.series ?? null}::uuid, gen_random_uuid()), ${(source?.version ?? 0) + 1}, ${input.kind},
        ${input.isTemplate}, ${input.templateId ?? null}, ${input.title}, ${input.rto}, ${input.rpo}, ${steps}::jsonb,
        ${contacts}::jsonb, ${files}::jsonb, ${actor.id}, ${actor.label}) on conflict do nothing returning id
    `;
    if (!saved) throw exchangeError(409, "Для этого плана уже есть версия в работе");
    id = saved.id;
  }
  if (processRows.length) {
    await sql`
      insert into continuity_plan_processes (plan_id, process_id, process_name, owner_id, tech_process_code)
      select ${id}, p.id, p.name, p.owner, p.code
      from jsonb_to_recordset(${JSON.stringify(processRows)}::jsonb) as p(id text, name text, owner text, code text)
    `;
  }
  await logDecision(sql, actor, "bcp", String(id), "bcp-save", "Сохранён черновик плана непрерывности");
  return { id };
}

export async function stepContinuity(sql: Sql, actor: Actor, rights: Rights, id: number, action: string, note: string) {
  await sql`lock table continuity_plans in share row exclusive mode`;
  const row = await lockPlan(sql, actor, rights.owner, id);
  let next = "";
  if (rights.edit && row.status === "draft" && action === "delete") {
    await sql`delete from continuity_plans where id = ${id}`;
    await logDecision(sql, actor, "bcp", String(id), "bcp-delete", "Удалён черновик плана непрерывности");
    return { id };
  }
  if (rights.edit && row.status === "draft" && action === "submit") {
    if (!row.steps.length || !row.contacts.length) throw exchangeError(400, "Заполните шаги восстановления и роли");
    if (!row.isTemplate && !(await sql`select 1 from continuity_plan_processes where plan_id = ${id}`).length) throw exchangeError(400, "Выберите процессы плана");
    next = "pending";
  }
  if (rights.edit && row.status === "pending" && action === "withdraw" && [row.author, row.submittedBy].includes(actor.id)) next = "draft";
  if (rights.approve && row.status === "pending" && row.author !== actor.id && row.submittedBy !== actor.id) {
    if (action === "return" && note) next = "draft";
    if (action === "approve") next = "approved";
  }
  if (rights.manage && row.status === "approved" && action === "archive" && note) next = "archived";
  if (!next) throw exchangeError(409, "Действие недоступно. Для возврата или архивирования укажите причину.");
  if (next === "approved" && (await sql`
    select 1 from continuity_plan_processes q left join processes p on p.id = q.process_id where q.plan_id = ${id}
      and (p.id is null or p.archived_at is not null or p.tech_process_code is distinct from q.tech_process_code)
  `).length) throw exchangeError(409, "Область или код ТПр изменились. Верните черновик на обновление.");
  const affectedProcesses = next === "approved" && !row.isTemplate ? await sql<{ id: string }>`
    select distinct q.process_id as id from continuity_plan_processes q join continuity_plans c on c.id = q.plan_id
    where c.id = ${id} or (c.series_id = ${row.series}::uuid and c.status = 'approved')
  ` : [];
  if (next === "approved") await sql`update continuity_plans set status = 'superseded', updated_at = now()
    where series_id = ${row.series}::uuid and status = 'approved'`;
  await sql`
    update continuity_plans set status = ${next}, updated_at = now(),
      submitted_by = case when ${action} = 'submit' then ${actor.id} when ${next} = 'draft' then null else submitted_by end,
      approved_by = case when ${next} = 'approved' then ${actor.id} else approved_by end,
      approved_label = case when ${next} = 'approved' then ${actor.label} else approved_label end,
      approved_at = case when ${next} = 'approved' then now() else approved_at end,
      review_note = case when ${note} <> '' then ${note} else review_note end where id = ${id}
  `;
  await logDecision(sql, actor, "bcp", String(id), `bcp-${action}`, "Изменён статус плана непрерывности", { before: row.status, after: next, note });
  if (affectedProcesses.length) {
    await noteContinuityImpact(sql, actor, { processIds: affectedProcesses.map(process => process.id) },
      `plan:${id}:v${row.version}`, `Утверждён локальный план №${row.version}. Снимок общего плана не изменён.`);
  }
  if (next === "archived" && !row.isTemplate) {
    await noteContinuityImpact(sql, actor, { planId: id }, `plan:${id}:archive`,
      `Архивирован локальный план №${row.version}. Снимок общего плана не изменён.`);
  }
  return { id };
}

export function approvedContinuityChoices(sql: Sql) {
  return sql<{ id: number; title: string; kind: PlanRow["kind"]; version: number; processIds: string[]; processNames: string[] }>`
    select c.id, c.title, c.kind, c.version, array_agg(p.id order by p.name, p.id) as "processIds",
      array_agg(p.name order by p.name, p.id) as "processNames"
    from continuity_plans c join continuity_plan_processes q on q.plan_id = c.id left join processes p on p.id = q.process_id
    where c.status = 'approved' and not c.is_template group by c.id
    having bool_and(p.id is not null and p.archived_at is null) order by c.title, c.id
  `;
}
