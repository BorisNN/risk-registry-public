/**
 * Сигналы для обновления годового плана: новые инциденты по процессам с учётом их тяжести.
 *
 * Сигнал хранится в `plan_signals` (статус new / accepted / rejected). Решение принимает руководитель СУРиВК
 * с комментарием. Принятый сигнал ведёт к корректировке плана или к внеплановой строке плана; исполнить решение
 * может сотрудник или сам руководитель СУРиВК, каждый шаг пишется в журнал с именем исполнителя.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { logDecision, openCorrection, type Actor, type Sql } from "./programs.ts";

/** Пороги сигналов. Меняются здесь. */
export const SIGNAL_RULES = {
  /** Столько новых инцидентов делают сигнал высоким, даже если каждый по отдельности средний. */
  highCount: 3,
  mediumCount: 2,
  /** Процесс вне плана даёт сигнал при высоком инциденте или при таком числе новых инцидентов. */
  outOfPlanMinIncidents: 2,
};

export type Severity = "Высокий" | "Средний" | "Низкий";
export const SIGNAL_DECISIONS = ["correction", "unplanned", "watch"] as const;
export type SignalDecision = (typeof SIGNAL_DECISIONS)[number];

type Incident = { processId: string; id: string; impact: string; createdAt: string };

export function signalSeverity(impacts: string[], rules = SIGNAL_RULES): Severity {
  if (impacts.includes("Высокий") || impacts.length >= rules.highCount) return "Высокий";
  if (impacts.includes("Средний") || impacts.length >= rules.mediumCount) return "Средний";
  return "Низкий";
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function describe(list: Incident[]): string {
  const by = (level: string) => list.filter((item) => item.impact === level).length;
  const parts = [["высокий", by("Высокий")], ["средний", by("Средний")], ["низкий", by("Низкий")]]
    .filter(([, n]) => Number(n) > 0).map(([label, n]) => `${label}: ${n}`);
  return `${list.length} ${list.length === 1 ? "инцидент" : list.length < 5 ? "инцидента" : "инцидентов"}${parts.length ? ` (${parts.join(", ")})` : ""}`;
}

/**
 * Пересчитывает сигналы годового плана. Для процесса в плане считаются инциденты после включения в план,
 * для процесса вне плана — после создания плана. Инциденты, по которым руководитель уже принял решение,
 * второй раз сигнал не дают.
 */
export async function refreshSignals(sql: Sql, programId: string): Promise<void> {
  const program = (await sql<{ id: string; createdAt: string }>`
    select id, created_at::text as "createdAt" from audit_programs where id = ${programId} and archived_at is null
  `)[0];
  if (!program) return;
  // Процесс «в плане», если входит в действующую строку годового плана. Отсчёт новых инцидентов — от включения строки.
  const planned = await sql<{ processId: string; processName: string; plannedAt: string; lineId: number }>`
    select s.process_id as "processId", max(s.process_name) as "processName", min(l.created_at)::text as "plannedAt",
           (array_agg(l.id::int order by l.position, l.id))[1] as "lineId"
    from audit_plan_line_scope s join audit_plan_lines l on l.id = s.line_id
    where l.program_id = ${programId} and l.archived_at is null and s.control_id = ''
    group by s.process_id
  `;
  const latestAudit = new Map((await sql<{ processId: string; auditId: string }>`
    select i.process_id as "processId",
           (array_agg(a.id order by a.completed_on desc nulls first, a.planned_start_on desc nulls last))[1] as "auditId"
    from audit_plan_items i join audit_plans a on a.id = i.plan_id
    where a.program_id = ${programId} and a.archived_at is null and i.process_id <> ''
    group by i.process_id
  `).map((row) => [row.processId, row.auditId]));
  const incidents = await sql<Incident>`
    select distinct rl.process_id as "processId", i.id, i.impact, i.created_at::text as "createdAt"
    from incidents i join risk_links rl on rl.risk_id = i.risk_id
    where i.archived_at is null and i.created_at > ${program.createdAt}::timestamptz
  `;
  const names = new Map((await sql<{ id: string; name: string }>`select id, name from processes where archived_at is null`)
    .map((row) => [row.id, row.name]));
  const decided = await sql<{ processId: string; ids: string[] }>`
    select process_id as "processId", incident_ids as ids from plan_signals where program_id = ${programId} and status <> 'new'
  `;
  const handled = new Map<string, Set<string>>();
  for (const row of decided) {
    const set = handled.get(row.processId) ?? new Set<string>();
    for (const id of Array.isArray(row.ids) ? row.ids : []) set.add(String(id));
    handled.set(row.processId, set);
  }
  const plannedBy = new Map(planned.map((row) => [row.processId, row]));
  const processIds = new Set([...plannedBy.keys(), ...incidents.map((row) => row.processId)]);
  for (const processId of processIds) {
    const plan = plannedBy.get(processId);
    const since = plan ? Date.parse(plan.plannedAt) : Date.parse(program.createdAt);
    const done = handled.get(processId) ?? new Set<string>();
    const fresh = incidents.filter((row) => row.processId === processId && Date.parse(row.createdAt) > since && !done.has(row.id))
      .sort((a, b) => a.id.localeCompare(b.id));
    const severity = signalSeverity(fresh.map((row) => row.impact));
    const qualifies = fresh.length > 0 && (plan || severity === "Высокий" || fresh.length >= SIGNAL_RULES.outOfPlanMinIncidents);
    if (!qualifies) {
      await sql`delete from plan_signals where program_id = ${programId} and process_id = ${processId} and status = 'new'`;
      continue;
    }
    const name = plan?.processName || names.get(processId) || processId;
    const summary = plan
      ? `После включения процесса «${name}» в план зарегистрировано ${describe(fresh)}`
      : `Процесса «${name}» нет в плане, а с начала года плана зарегистрировано ${describe(fresh)}`;
    await sql`
      insert into plan_signals (program_id, process_id, process_name, audit_id, line_id, in_plan, severity, incident_count, incident_ids, summary)
      values (${programId}, ${processId}, ${name}, ${latestAudit.get(processId) ?? null}, ${plan?.lineId ?? null}, ${Boolean(plan)}, ${severity}, ${fresh.length},
              ${JSON.stringify(fresh.map((row) => row.id))}::jsonb, ${summary})
      on conflict (program_id, process_id) where status = 'new' do update set
        process_name = excluded.process_name, audit_id = excluded.audit_id, line_id = excluded.line_id, in_plan = excluded.in_plan,
        severity = excluded.severity, incident_count = excluded.incident_count, incident_ids = excluded.incident_ids,
        summary = excluded.summary, updated_at = case when plan_signals.incident_ids = excluded.incident_ids
          then plan_signals.updated_at else now() end
    `;
  }
}

const SIGNAL_COLUMNS = `s.id, s.program_id as "programId", s.process_id as "processId", s.process_name as "processName",
  s.audit_id as "auditId", coalesce(a.name, '') as "auditName", s.line_id::int as "lineId", coalesce(l.name, '') as "lineName", s.in_plan as "inPlan", s.severity,
  s.incident_count as "incidentCount", s.incident_ids as "incidentIds", s.summary, s.status, s.decision,
  s.decision_note as "decisionNote", s.decided_label as "decidedLabel", s.decided_at::text as "decidedAt",
  s.outcome_ref as "outcomeRef", s.created_at::text as "createdAt", s.updated_at::text as "updatedAt"`;
const SEVERITY_ORDER = `case s.severity when 'Высокий' then 0 when 'Средний' then 1 else 2 end`;

export async function listSignals(sql: Sql, programId: string) {
  return sql.query(`select ${SIGNAL_COLUMNS} from plan_signals s left join audit_plans a on a.id = s.audit_id left join audit_plan_lines l on l.id = s.line_id
    where s.program_id = $1 order by (s.status = 'new') desc, ${SEVERITY_ORDER}, s.id desc`, [programId]);
}

/** Сигналы, по которым ещё нужно действие: без решения или принятые, но не отработанные. */
export async function pendingSignals(sql: Sql, programId: string) {
  return sql.query(`select ${SIGNAL_COLUMNS} from plan_signals s left join audit_plans a on a.id = s.audit_id left join audit_plan_lines l on l.id = s.line_id
    where s.program_id = $1 and (s.status = 'new' or (s.status = 'accepted' and s.decision in ('correction', 'unplanned') and s.outcome_ref = ''))
    order by ${SEVERITY_ORDER}, s.id`, [programId]);
}

async function lockSignal(sql: Sql, id: number) {
  const row = (await sql<{ id: number; programId: string; processName: string; summary: string; status: string; decision: string; decisionNote: string; outcomeRef: string }>`
    select id, program_id as "programId", process_name as "processName", summary, status, decision,
           decision_note as "decisionNote", outcome_ref as "outcomeRef"
    from plan_signals where id = ${id} for update
  `)[0];
  if (!row) throw new Error("Сигнал не найден");
  return row;
}

/** Решение руководителя СУРиВК по сигналу: принять (с дальнейшим шагом) или отклонить, всегда с комментарием. */
export async function decideSignal(
  sql: Sql,
  actor: Actor,
  input: { signalId: unknown; accept: unknown; decision?: unknown; note: unknown },
): Promise<void> {
  const note = text(input.note, 2000);
  if (!note) throw new Error("Укажите комментарий к решению по сигналу");
  const accept = input.accept === true;
  const decision = accept ? text(input.decision, 20) : "";
  if (accept && !SIGNAL_DECISIONS.includes(decision as SignalDecision)) throw new Error("Выберите, что делать по сигналу");
  const signal = await lockSignal(sql, Number(input.signalId));
  if (signal.status !== "new") throw new Error("По сигналу уже принято решение");
  await sql`
    update plan_signals set status = ${accept ? "accepted" : "rejected"}, decision = ${decision}, decision_note = ${note},
      decided_by = ${actor.id}, decided_label = ${actor.label}, decided_at = now(), updated_at = now()
    where id = ${signal.id}
  `;
  const step = { correction: "нужна корректировка плана", unplanned: "нужна внеплановая строка плана", watch: "наблюдать без изменения плана" }[decision] ?? "";
  await logDecision(sql, actor, "program", signal.programId, accept ? "signal-accept" : "signal-reject",
    `Сигнал по процессу «${signal.processName}» ${accept ? `принят: ${step}` : "отклонён"}. ${note}`,
    { signalId: signal.id, decision });
}

/** Сотрудник или руководитель СУРиВК открывает корректировку плана по принятому сигналу. */
export async function correctPlanBySignal(sql: Sql, actor: Actor, signalId: unknown): Promise<{ version: number }> {
  const signal = await lockSignal(sql, Number(signalId));
  if (signal.status !== "accepted" || signal.decision !== "correction") throw new Error("Сигнал не принят как основание корректировки");
  if (signal.outcomeRef) throw new Error("По сигналу корректировка уже открыта");
  const result = await openCorrection(sql, actor, signal.programId,
    `Сигнал по инцидентам: ${signal.summary}. Решение руководителя СУРиВК: ${signal.decisionNote}`);
  await sql`update plan_signals set outcome_ref = ${`version:${result.version}`}, updated_at = now() where id = ${signal.id}`;
  return result;
}

/** Связывает новую строку плана (обычно внеплановую) с принятым сигналом. Вызывается в транзакции сохранения строки. */
export async function linkSignalToLine(sql: Sql, actor: Actor, signalId: unknown, lineId: number): Promise<void> {
  const signal = await lockSignal(sql, Number(signalId));
  if (signal.status !== "accepted" || !["unplanned", "correction"].includes(signal.decision)) {
    throw new Error("Сигнал не принят руководителем СУРиВК как основание изменения плана");
  }
  if (signal.outcomeRef.startsWith("line:")) throw new Error("По сигналу строка плана уже добавлена");
  await sql`update plan_signals set outcome_ref = ${`line:${lineId}`}, line_id = ${lineId}, updated_at = now() where id = ${signal.id}`;
  await sql`update audit_plan_lines set signal_id = ${signal.id} where id = ${lineId}`;
  await logDecision(sql, actor, "program", signal.programId, "signal-line",
    `По сигналу по процессу «${signal.processName}» в план добавлена строка`, { signalId: signal.id, lineId });
}

export { refreshAppetiteSignals } from "../appetite/signal-data.ts";
