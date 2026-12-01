import { PyrusClient, PyrusError } from "@/lib/integrations/pyrus";
import { logDecision, type Actor } from "@/lib/registry/audit/programs";
import { exchangeError } from "@/lib/registry/exchange-error";
import type { Sql } from "@/lib/db";
import { getLevel } from "./data";

const keys = ["title", "body", "external", "owner", "due"] as const;
function factsConfig() {
  const env = process.env;
  try {
    if (env.PYRUS_ENABLED !== "true") return null;
    const formId = Number(env.PYRUS_LEVEL_FACTS_FORM);
    const fields = JSON.parse(env.PYRUS_LEVEL_FACTS_FIELDS ?? "{}") as Record<typeof keys[number], number>;
    const owners = JSON.parse(env.PYRUS_LEVEL_FACTS_OWNERS ?? "{}") as Record<string, number>;
    const login = env.PYRUS_LOGIN?.trim();
    const key = env.PYRUS_SECURITY_KEY?.trim();
    if (!login || !key || !Number.isSafeInteger(formId) || formId <= 0 ||
        keys.some(name => !Number.isSafeInteger(fields[name]) || fields[name] <= 0) ||
        new Set(keys.map(name => fields[name])).size !== keys.length || !owners || typeof owners !== "object") return null;
    return { formId, fields: Object.fromEntries(keys.map(name => [name, fields[name]])), owners, login, key } as
      { formId: number; fields: typeof fields; owners: typeof owners; login: string; key: string };
  } catch { return null; }
}
export const pyrusLevelEnabled = () => factsConfig() !== null;

export async function sendLevelFacts(sql: Sql, actor: Actor, id: number, processId: string, ruleId: string) {
  const config = factsConfig();
  if (!config) throw exchangeError(409, "Форма сбора фактов в Pyrus не настроена");
  const level = await getLevel(sql, id);
  const cadence = level.snapshot.evaluation.cadence.find(item => item.ruleId === ruleId);
  if (level.state !== "approved" || !cadence?.due || !level.snapshot.input.processIds.includes(processId)) {
    throw exchangeError(422, "Утверждённый контур или срок задачи не найден");
  }
  const due = cadence.due;
  const [process] = await sql<{ owner: string; name: string }>`select coalesce(on_event_owner_id,created_by) as owner,name
    from processes where id=${processId} and archived_at is null`;
  const person = process && Object.hasOwn(config.owners, process.owner) ? config.owners[process.owner] : null;
  if (!person || !Number.isSafeInteger(person) || person < 1) throw exchangeError(422, "Настройте соответствие владельца процесса в Pyrus");
  const client = new PyrusClient(config);
  await client.validateForm();

  const claimed = await sql`insert into on_level_pyrus_tasks (determination_id,process_id,rule_id,due,state)
    values (${id},${processId},${ruleId},${due}::date,'sending')
    on conflict (determination_id,process_id,rule_id,due) do update set state='sending',updated_at=now()
    where on_level_pyrus_tasks.state='retryable' returning state`;
  if (!claimed.length) {
    const [prior] = await sql<{ state: string; taskId: string | null }>`select state,task_id as "taskId" from on_level_pyrus_tasks
      where determination_id=${id} and process_id=${processId} and rule_id=${ruleId} and due=${due}::date`;
    if (prior?.taskId) return { taskId: prior.taskId };
    throw exchangeError(409, "Задача уже отправляется или результат отправки требует сверки в Pyrus");
  }
  let taskId: string;
  try {
    const values = { title: `Сбор фактов для переоценки уровня ЗИ · ${process.name}`,
      body: `Проверьте актуальность фактов по процессу ${processId}. Основание ${ruleId}. Заключение №${id}. Заполните факты в risk-registry.`,
      external: `risk-registry:level-facts:${id}:${processId}:${ruleId}:${due}`, owner: { id: person }, due };
    const remote = await client.call("/tasks", { form_id: config.formId,
      fields: keys.map(name => ({ id: config.fields[name], value: values[name] })) }, true);
    if (!Number.isSafeInteger(remote.task?.id) || remote.task.id < 1) throw new PyrusError("Pyrus не вернул номер задачи", true);
    taskId = String(remote.task.id);
  } catch (error) {
    const state = error instanceof PyrusError && !error.uncertain ? "retryable" : "uncertain";
    await sql`update on_level_pyrus_tasks set state=${state},updated_at=now() where determination_id=${id}
      and process_id=${processId} and rule_id=${ruleId} and due=${due}::date`;
    throw exchangeError(502, state === "uncertain" ? "Результат отправки требует сверки в Pyrus" : "Pyrus отклонил запрос");
  }
  return sql.transaction(async tx => {
    await tx`update on_level_pyrus_tasks set state='sent',task_id=${taskId},updated_at=now()
      where determination_id=${id} and process_id=${processId} and rule_id=${ruleId} and due=${due}::date`;
    await logDecision(tx, actor, "on", String(id), "level-pyrus-facts", "Создана задача Pyrus на сбор фактов",
      { processId, ruleId, due, taskId });
    return { taskId };
  });
}
