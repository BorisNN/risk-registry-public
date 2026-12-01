import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { noteContinuityImpact } from "../continuity/impact-data.ts";
import { exchangeError } from "../exchange-error.ts";
import { canViewBiaDependency, type BiaDependencyAccess, type BiaInput, type BiaRow, type Dependency, type ProcessChoice, type Transition } from "./resilience.ts";

export function biaProcesses(sql: Sql, ownerId: string | null) {
  return sql<ProcessChoice>`
    select id, name, tech_process_code as code, coalesce(on_event_owner_id, created_by) as reporter
    from processes where archived_at is null and (${ownerId}::text is null or coalesce(on_event_owner_id, created_by) = ${ownerId})
    order by name, id
  `;
}

export function listBia(sql: Sql, ownerId: string | null, processId: string | null = null) {
  return sql<BiaRow>`
    select b.id, b.process_id as "processId", p.name as "processName", b.tech_process_code as code, b.version, b.criticality, b.dependencies,
      b.mtpd_minutes as mtpd, b.rto_minutes as rto, b.rpo_minutes as rpo, (b.max_degradation_share * 100)::float8 as "degradationPct",
      b.notes, b.assessed_on::text as "assessedOn", b.status, coalesce(u.name, b.author_owner_id) as author, b.author_owner_id as "authorId", b.approved_at::text as "approvedAt", coalesce(a.name, b.approved_by) as "approvedBy", b.review_comment as comment
    from bia_assessments b join processes p on p.id = b.process_id and p.archived_at is null left join "user" u on u.id = b.author_owner_id left join "user" a on a.id = b.approved_by
    where (${ownerId}::text is null or coalesce(p.on_event_owner_id, p.created_by) = ${ownerId})
      and (${processId}::text is null or b.process_id = ${processId})
    order by p.name, b.process_id, b.version desc
  `;
}

async function activeBiaCode(sql: Sql, code: string) {
  return (await sql`select code from tech_process_codes where code = ${code} and is_active for share`).length > 0;
}

export async function saveBiaDraft(sql: Sql, actor: Actor, input: BiaInput, access: BiaDependencyAccess) {
  if (input.dependencies.some(dependency => !canViewBiaDependency(access, dependency.kind))) {
    throw exchangeError(403, "Для вашей роли связанная карточка недоступна");
  }
  const [process] = await sql<{ code: string | null }>`
    select tech_process_code as code from processes where id = ${input.processId} and archived_at is null
      and coalesce(on_event_owner_id, created_by) = ${actor.id} for update
  `;
  if (!process) throw exchangeError(403, "Выберите свой процесс");
  if (!process.code || !(await activeBiaCode(sql, process.code))) {
    throw exchangeError(400, "Для процесса нужен действующий код ТПр");
  }
  const dependencyProcesses = [...new Set(input.dependencies.filter(d => d.kind !== "asset").map(d => d.id))];
  const assets = [...new Set(input.dependencies.filter(d => d.kind === "asset").map(d => d.id))];
  const [p, a] = await Promise.all([
    dependencyProcesses.length
      ? sql`select id from processes where id = any(${dependencyProcesses}::text[]) and id <> ${input.processId} and archived_at is null` : [],
    assets.length ? sql`select id from it_systems where id = any(${assets}::text[]) and archived_at is null` : [],
  ]);
  if (p.length !== dependencyProcesses.length || a.length !== assets.length) throw exchangeError(400, "Выберите действующие связанные карточки");
  let dependencies = input.dependencies;
  if (input.id !== undefined && (!access.processes || !access.assets)) {
    const [prior] = await sql<{ dependencies: Dependency[] }>`
      select dependencies from bia_assessments where id = ${input.id} and process_id = ${input.processId}
        and author_owner_id = ${actor.id} and status in ('draft', 'challenge') for update
    `;
    if (prior && Array.isArray(prior.dependencies)) {
      dependencies = [...dependencies, ...prior.dependencies.filter(dependency => !canViewBiaDependency(access, dependency.kind))];
    }
    if (dependencies.length > 80) throw exchangeError(400, "Проверьте список зависимостей");
  }
  const storedDependencies = JSON.stringify(dependencies);
  const saved = input.id === undefined
    ? await sql<{ id: number }>`
      insert into bia_assessments (process_id, tech_process_code, version, criticality, dependencies,
        mtpd_minutes, rto_minutes, rpo_minutes, max_degradation_share, notes, assessed_on, author_owner_id)
      select ${input.processId}, ${process.code}, coalesce(max(version), 0) + 1, ${input.criticality}, ${storedDependencies}::jsonb,
        ${input.mtpd}, ${input.rto}, ${input.rpo}, ${input.degradationPct / 100}, ${input.notes}, ${input.assessedOn}::date, ${actor.id}
      from bia_assessments where process_id = ${input.processId}
      on conflict do nothing returning id`
    : await sql<{ id: number }>`
      update bia_assessments set tech_process_code = ${process.code}, criticality = ${input.criticality},
        dependencies = ${storedDependencies}::jsonb, mtpd_minutes = ${input.mtpd}, rto_minutes = ${input.rto},
        rpo_minutes = ${input.rpo}, max_degradation_share = ${input.degradationPct / 100}, notes = ${input.notes}, assessed_on = ${input.assessedOn}
      where id = ${input.id} and process_id = ${input.processId} and author_owner_id = ${actor.id}
        and status in ('draft', 'challenge') returning id`;
  if (!saved.length) throw exchangeError(409, "Откройте действующий черновик или дождитесь завершения согласования");
  await logDecision(sql, actor, "process", input.processId, "bia-save", "Сохранён черновик BIA", saved[0]);
  return saved[0];
}

export type ResilienceRights = { owner: boolean; author: boolean; challenge: boolean; draftThreshold: boolean; approveBia: boolean; approveThreshold: boolean };

export async function stepBia(sql: Sql, actor: Actor, rights: ResilienceRights, input: Transition) {
  const [row] = await sql<{ processId: string; code: string; processCode: string | null; author: string; reporter: string; status: string; criticality: string; version: number }>`
    select b.process_id as "processId", b.tech_process_code as code, p.tech_process_code as "processCode",
      b.author_owner_id as author, coalesce(p.on_event_owner_id, p.created_by) as reporter, b.status, b.criticality, b.version
    from bia_assessments b join processes p on p.id = b.process_id and p.archived_at is null where b.id = ${input.id} for update of b
  `;
  if (!row || (rights.owner && row.reporter !== actor.id)) throw exchangeError(404, "Оценка BIA недоступна");
  const { action, comment = "" } = input;
  let next = "";
  if ((action === "submit" || action === "withdraw") && rights.author && row.reporter === actor.id && row.author === actor.id) {
    if (action === "submit" && ["draft", "challenge"].includes(row.status)) next = "pending_sur";
    if (action === "withdraw" && row.status === "pending_sur") next = "draft";
  }
  if (action === "delete" && ["draft", "challenge"].includes(row.status) &&
      ((rights.author && row.reporter === actor.id && row.author === actor.id) || (rights.challenge && row.reporter !== row.author))) {
    await sql`delete from bia_assessments where id = ${input.id}`;
    await logDecision(sql, actor, "process", row.processId, "bia-delete", "Черновик BIA удалён", { id: input.id });
    return { id: input.id };
  }
  if (rights.challenge && row.status === "pending_sur" && row.author !== actor.id) {
    if (action === "challenge" && comment) next = "challenge";
    if (action === "review") next = ["high", "critical"].includes(row.criticality) ? "pending_eio" : "approved";
  }
  if (rights.approveBia && row.status === "pending_eio" && row.author !== actor.id) {
    if (action === "approve") next = "approved";
    if (action === "challenge" && comment) next = "challenge";
  }
  if (!next) throw exchangeError(409, "Действие недоступно на текущем этапе. Для возврата укажите причину.");
  if (["pending_sur", "pending_eio", "approved"].includes(next)) {
    if (row.code !== row.processCode) throw exchangeError(409, "Код ТПр изменился. Обновите оценку перед согласованием.");
    if (!(await activeBiaCode(sql, row.code))) throw exchangeError(409, "Для согласования BIA нужен действующий код ТПр");
  }
  await sql`
    update bia_assessments set status = ${next}, review_comment = case when ${action} in ('challenge', 'review', 'approve') then ${comment} else review_comment end,
      challenged_by_sur = case when ${rights.challenge} then ${actor.id} else challenged_by_sur end,
      approved_by = case when ${next} = 'approved' then ${actor.id} else approved_by end,
      approved_at = case when ${next} = 'approved' then now() else approved_at end where id = ${input.id}
  `;
  await logDecision(sql, actor, "process", row.processId, `bia-${action}`, "Изменён статус оценки BIA", { id: input.id, before: row.status, after: next, comment });
  if (next === "approved") {
    await noteContinuityImpact(sql, actor, { processIds: [row.processId] },
      `bia:${input.id}:v${row.version}`, `Утверждена локальная BIA №${row.version}. Снимок общего плана не изменён.`);
  }
  return { id: input.id };
}

/** Берём последнюю утверждённую оценку каждого действующего процесса, затем самый строгий ЦВВ по коду. */
export const rtoQuery = (useReportDate = false) => `
  select b.tech_process_code as code, min(b.rto_minutes)::int as rto
  from (
    select distinct on (b.process_id) b.process_id, b.tech_process_code, b.rto_minutes
    from bia_assessments b join processes p on p.id = b.process_id and p.archived_at is null and p.tech_process_code = b.tech_process_code
    where b.status = 'approved' and b.approved_at is not null and b.assessed_on <= ${useReportDate ? "(select day from bounds)" : "(now() at time zone 'Europe/Moscow')::date"}
    ${useReportDate ? "and b.approved_at < (select ending from bounds)" : ""}
    order by b.process_id, b.version desc
  ) b group by b.tech_process_code`;
