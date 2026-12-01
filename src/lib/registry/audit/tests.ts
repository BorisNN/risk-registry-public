/**
 * План тестирования тематической проверки по каждому процессу: тестируемые контроли из базы и произвольные тесты.
 * У каждого теста — задача проверки, один или несколько методов, источники информации, выборка и исполнитель.
 * Результаты вносятся отдельным шагом после начала проверки; запоминается, кто и когда их внёс.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import type { Sql } from "./programs.ts";
import { auditAllowedScope, baseControls } from "./thematic.ts";

/** Методы проверки (аудиторские процедуры) — способы получения доказательств. */
export const TEST_METHODS = [
  { name: "Инспектирование", hint: "Проверка записей, документов или материальных активов." },
  { name: "Наблюдение", hint: "Отслеживание процесса или процедуры, выполняемой сотрудниками (например, инвентаризация кассы)." },
  { name: "Запрос", hint: "Получение информации от осведомлённых лиц внутри или вне организации." },
  { name: "Подтверждение", hint: "Ответ на запрос о проверке информации (например, сверка с контрагентами)." },
  { name: "Пересчёт", hint: "Проверка точности арифметических расчётов в первичных документах и регистрах." },
  { name: "Аналитические процедуры", hint: "Оценка финансовой информации через анализ взаимосвязей между финансовыми и нефинансовыми данными." },
] as const;

export const METHOD_NAMES: string[] = TEST_METHODS.map((method) => method.name);

/** Роли, из которых выбирают исполнителя теста. */
const PERFORMER_ROLES = ["sur", "sur_head", "auditor"];

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Методы из ввода: только из справочника, без повторов, в порядке справочника. «Пересчет» принимается как «Пересчёт». */
export function normalizeMethods(value: unknown): string[] {
  const raw = Array.isArray(value) ? value : typeof value === "string" ? value.split(/[;,\n]/) : [];
  const wanted = new Set(raw.map((item) => text(item, 80).toLowerCase().replace(/ё/g, "е")).filter(Boolean));
  const unknown = [...wanted].filter((item) => !METHOD_NAMES.some((name) => name.toLowerCase().replace(/ё/g, "е") === item));
  if (unknown.length) throw new Error(`Неизвестный метод проверки: ${unknown.join(", ")}. Допустимы: ${METHOD_NAMES.join(", ")}`);
  return METHOD_NAMES.filter((name) => wanted.has(name.toLowerCase().replace(/ё/g, "е")));
}

/** Кто может проводить тесты: сотрудники и руководитель СУРиВК, аудиторы, администраторы. */
export async function auditPerformers(sql: Sql): Promise<{ id: string; label: string }[]> {
  const rows = await sql<{ id: string; label: string }>`
    select u.id, coalesce(nullif(u.name, ''), nullif(u.email, ''), 'Коллега') as label
    from "user" u
    where exists (select 1 from app_roles r where (r.user_id = u.id or lower(r.email) = lower(u.email))
                    and r.role in (select jsonb_array_elements_text(${JSON.stringify(PERFORMER_ROLES)}::jsonb)))
       or exists (select 1 from app_admins a where a.user_id = u.id or lower(a.email) = lower(u.email))
    order by 2, 1
  `;
  return rows;
}

async function lockDraftAudit(sql: Sql, planId: string) {
  const plan = (await sql<{ id: string; status: string; name: string }>`
    select id, status, name from audit_plans where id = ${planId} and archived_at is null for update
  `)[0];
  if (!plan) throw new Error("Проверка не найдена");
  if (plan.status !== "Черновик") throw new Error("План тестирования утверждён. Менять тесты можно только в черновике");
  return plan;
}

export type TestDesignInput = {
  planId: unknown;
  itemId: unknown;
  objective?: unknown;
  methods?: unknown;
  sources?: unknown;
  sample?: unknown;
  performerId?: unknown;
};

/** Сохраняет описание теста: задачу, методы, источники, выборку и исполнителя. Только в черновике плана тестирования. */
export async function saveTestDesign(sql: Sql, input: TestDesignInput): Promise<{ summary: string }> {
  const planId = text(input.planId, 40);
  await lockDraftAudit(sql, planId);
  const itemId = Number(input.itemId) || 0;
  const item = (await sql<{ id: number; name: string; processName: string }>`
    select id::int as id, coalesce(nullif(test_name, ''), control_name) as name, process_name as "processName"
    from audit_plan_items where id = ${itemId} and plan_id = ${planId} and (control_id <> '' or test_name <> '')
  `)[0];
  if (!item) throw new Error("Тест не найден в этой проверке");
  const objective = text(input.objective, 2000);
  const methods = normalizeMethods(input.methods);
  const sources = text(input.sources, 2000);
  const sample = text(input.sample, 2000);
  const performerId = text(input.performerId, 200);
  let performerLabel = "";
  if (performerId) {
    const performer = (await auditPerformers(sql)).find((row) => row.id === performerId);
    if (!performer) throw new Error("Исполнитель должен быть сотрудником СУРиВК, руководителем, аудитором или администратором");
    performerLabel = performer.label;
  }
  await sql`
    update audit_plan_items set objective = ${objective}, methods = ${JSON.stringify(methods)}::jsonb, sources = ${sources},
      sample = ${sample}, performer_id = ${performerId}, performer_label = ${performerLabel}
    where id = ${itemId}
  `;
  const summary = `Описан тест «${item.name}» (${item.processName}): методы — ${methods.join(", ") || "не выбраны"}; исполнитель — ${performerLabel || "не назначен"}`;
  return { summary };
}

/** Добавляет в план тестирования контроль процесса из базы или включает его снова, если он был исключён. */
export async function addBaseControl(
  sql: Sql,
  input: { planId: unknown; processId: unknown; controlId: unknown },
): Promise<{ summary: string }> {
  const planId = text(input.planId, 40);
  const processId = text(input.processId, 40);
  const controlId = text(input.controlId, 40);
  await lockDraftAudit(sql, planId);
  const head = (await sql<{ processName: string; unit: string; residual: string; source: string; incidentCount: number }>`
    select process_name as "processName", unit, residual, source, incident_count as "incidentCount"
    from audit_plan_items where plan_id = ${planId} and process_id = ${processId} and control_id = '' and test_name = '' limit 1
  `)[0];
  if (!head) throw new Error("Этого процесса в проверке нет");
  const allowed = await auditAllowedScope(sql, planId);
  if (allowed && !allowed.has(processId)) throw new Error("Процесс не входит в утверждённые строки плана");
  const name = (await baseControls(sql, [processId])).get(processId)?.get(controlId);
  if (!name) throw new Error("Контроль не связан с этим процессом в базе");
  const existing = (await sql<{ id: number; included: boolean }>`
    select id::int as id, included from audit_plan_items where plan_id = ${planId} and process_id = ${processId} and control_id = ${controlId}
  `)[0];
  if (existing?.included) throw new Error("Контроль уже в плане тестирования");
  if (existing) await sql`update audit_plan_items set included = true where id = ${existing.id}`;
  else await sql`
    insert into audit_plan_items (plan_id, process_id, process_name, unit, residual, source, incident_count, reason, control_id, control_name)
    values (${planId}, ${processId}, ${head.processName}, ${head.unit}, ${head.residual}, ${head.source}, ${head.incidentCount},
            ${`Контроль из базы по процессу: ${name}`}, ${controlId}, ${name})
  `;
  return { summary: `В план тестирования по процессу «${head.processName}» добавлен контроль «${name}»` };
}

/** Тесты, которые мешают утвердить план тестирования: нет задачи, метода или исполнителя. */
export async function testPlanGaps(sql: Sql, planId: string): Promise<string[]> {
  const rows = await sql<{ name: string; processName: string; objective: string; methods: unknown; performerId: string }>`
    select coalesce(nullif(test_name, ''), control_name) as name, process_name as "processName", objective, methods, performer_id as "performerId"
    from audit_plan_items where plan_id = ${planId} and included and (control_id <> '' or test_name <> '')
    order by process_name, id
  `;
  return rows.flatMap((row) => {
    const missing = [
      row.objective.trim() ? "" : "задача проверки",
      Array.isArray(row.methods) && row.methods.length ? "" : "метод",
      row.performerId ? "" : "исполнитель",
    ].filter(Boolean);
    return missing.length ? [`«${row.name}» (${row.processName}): ${missing.join(", ")}`] : [];
  });
}
