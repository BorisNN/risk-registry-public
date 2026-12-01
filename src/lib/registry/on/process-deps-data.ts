import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";

export type ProcessDependency = { dependsOnId: string; name: string; note: string; confirmedAt: string; author: string };
export type IncomingDependency = { processId: string; name: string; author: string };

export function listOutgoing(sql: Sql, processId: string) {
  return sql<ProcessDependency>`
    select d.depends_on_id as "dependsOnId", p.name, d.note, d.confirmed_at::text as "confirmedAt", d.author_label as author
    from process_dependencies d
    join processes p on p.id = d.depends_on_id
    where d.process_id = ${processId}
    order by p.name, d.depends_on_id
  `;
}

export function listIncoming(sql: Sql, processId: string) {
  return sql<IncomingDependency>`
    select d.process_id as "processId", p.name, d.author_label as author
    from process_dependencies d
    join processes p on p.id = d.process_id
    where d.depends_on_id = ${processId}
    order by p.name, d.process_id
  `;
}

export function listProcessChoices(sql: Sql, processId: string) {
  return sql<{ id: string; name: string }>`
    select id, name from processes where archived_at is null and id <> ${processId} order by name, id
  `;
}

export async function confirmProcessDependency(sql: Sql, actor: Actor, processId: string, dependsOnId: string, note: string) {
  if (processId === dependsOnId) throw exchangeError(400, "Процесс не зависит сам от себя");
  const found = await sql<{ id: string }>`
    select id from processes where archived_at is null and id = any(${[processId, dependsOnId]}::text[])
  `;
  if (found.length !== 2) throw exchangeError(400, "Выберите существующий процесс по идентификатору. Похожее название зависимость не создаёт.");
  const [saved] = await sql<{ processId: string }>`
    insert into process_dependencies (process_id, depends_on_id, note, confirmed_by, author_label)
    values (${processId}, ${dependsOnId}, ${note}, ${actor.id}, ${actor.label})
    on conflict do nothing
    returning process_id as "processId"
  `;
  if (!saved) throw exchangeError(409, "Эта зависимость уже подтверждена");
  await logDecision(sql, actor, "process", processId, "process-dependency", "Подтверждена зависимость от другого процесса. Совпадение названия не использовалось.", { dependsOnId });
  return { processId, dependsOnId };
}

export async function removeProcessDependency(sql: Sql, actor: Actor, processId: string, dependsOnId: string) {
  const [removed] = await sql<{ processId: string }>`
    delete from process_dependencies where process_id = ${processId} and depends_on_id = ${dependsOnId} returning process_id as "processId"
  `;
  if (!removed) throw exchangeError(404, "Подтверждённая зависимость не найдена");
  await logDecision(sql, actor, "process", processId, "process-dependency-remove", "Подтверждённая зависимость снята", { dependsOnId });
  return { processId, dependsOnId };
}
