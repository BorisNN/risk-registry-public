import { exerciseDates } from "./programs.ts";
/**
 * Общая сводка СУРиВК: исполнение годового плана, этапы проверок, рекомендации на мониторинге,
 * сигналы к обновлению плана и худшие оценки контрольной среды. Каждый элемент несёт ссылку на свою карточку.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { approvedLines, lineSnapshot, listPrograms, programAudits, type LineSnapshot, type Sql } from "./programs.ts";
import { LINE_STATES, lineProgress, type AuditForProgress, type LineProgress } from "./progress.ts";
import { mskToday, openRecommendations } from "./monitoring.ts";
import { pendingSignals, refreshSignals } from "./signals.ts";
import { latestProcessScores } from "./score.ts";

export const AUDIT_STAGES = [
  "Черновик плана тестирования",
  "План тестирования утверждён",
  "Тестирование",
  "Результаты у руководителя",
  "Завершена",
] as const;

export const RISK_LEVELS = ["Высокий", "Средний", "Низкий"] as const;

type DashboardAudit = {
  id: string;
  name: string;
  kind: string;
  stage: string;
  plannedStartOn: string | null;
  startedOn: string | null;
  dueOn: string | null;
  completedOn: string | null;
  overdueStart: boolean;
  overdueDue: boolean;
  startDelayDays: number | null;
};

function dayNumber(value: string | null): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000 : null;
}

export async function dashboard(sql: Sql, input: { programId?: string; year?: number } = {}, today = mskToday()) {
  const programs = (await listPrograms(sql)) as { id: string; year: number; title: string; status: string; currentVersion: number }[];
  const year = Number(input.year) || Number(today.slice(0, 4));
  const program = programs.find((row) => row.id === input.programId)
    ?? programs.find((row) => row.year === year)
    ?? null;
  let audits: DashboardAudit[] = [];
  let signals: unknown[] = [];
  let lines: (LineSnapshot & { progress: LineProgress })[] = [];
  let linesApproved = false;
  if (program) {
    // Исполнение считается по действующей утверждённой версии; до первого утверждения — по черновику.
    const approved = await approvedLines(sql, program.id);
    linesApproved = Boolean(approved);
    const progressAudits = (await programAudits(sql, program.id)) as AuditForProgress[];
    const exerciseByLine = await exerciseDates(sql, program.id);
    lines = (approved ?? await lineSnapshot(sql, program.id)).map(line => {
      const item = { ...line, ...exerciseByLine.get(line.id) };
      return { ...item, progress: lineProgress(item, program.year, progressAudits, today) };
    });
    await refreshSignals(sql, program.id);
    signals = await pendingSignals(sql, program.id);
    const rows = await sql<Omit<DashboardAudit, "startDelayDays">>`
      select a.id, a.name, a.kind,
             case when a.completed_on is not null then 'Завершена'
                  when a.submitted_on is not null then 'Результаты у руководителя'
                  when a.started_on is not null then 'Тестирование'
                  when a.status = 'Утверждён' then 'План тестирования утверждён'
                  else 'Черновик плана тестирования' end as stage,
             a.planned_start_on::text as "plannedStartOn", a.started_on::text as "startedOn",
             a.due_on::text as "dueOn", a.completed_on::text as "completedOn",
             (a.started_on is null and a.completed_on is null and a.planned_start_on < ${today}::date) as "overdueStart",
             (a.completed_on is null and a.due_on < ${today}::date) as "overdueDue"
      from audit_plans a where a.program_id = ${program.id} and a.archived_at is null
      order by a.planned_start_on nulls last, a.id
    `;
    audits = rows.map((row) => {
      const planned = dayNumber(row.plannedStartOn);
      const actual = dayNumber(row.startedOn) ?? (row.completedOn ? null : dayNumber(today));
      return { ...row, startDelayDays: planned !== null && actual !== null && (row.startedOn || row.overdueStart) ? actual - planned : null };
    });
  }
  const execution = {
    total: lines.length,
    byState: LINE_STATES.map((state) => ({ state, count: lines.filter((line) => line.progress.state === state).length })),
    overdueStart: lines.filter((line) => line.progress.overdueStart).length,
    overdueEnd: lines.filter((line) => line.progress.overdueEnd).length,
    unplanned: lines.filter((line) => line.kind === "unplanned").length,
  };
  const auditExecution = {
    total: audits.length,
    done: audits.filter((row) => row.completedOn).length,
    inProgress: audits.filter((row) => row.startedOn && !row.completedOn).length,
    notStarted: audits.filter((row) => !row.startedOn && !row.completedOn).length,
    overdueStart: audits.filter((row) => row.overdueStart).length,
    overdueDue: audits.filter((row) => row.overdueDue).length,
    unplanned: audits.filter((row) => row.kind === "unplanned").length,
  };
  const stages = AUDIT_STAGES.map((stage) => ({ stage, audits: audits.filter((row) => row.stage === stage).map((row) => ({ id: row.id, name: row.name })) }));
  const recs = await openRecommendations(sql, today);
  const recommendations = {
    byLevel: RISK_LEVELS.map((level) => {
      const rows = recs.filter((row) => row.riskLevel === level);
      return { level, open: rows.length, overdue: rows.filter((row) => row.overdue).length, escalated: rows.filter((row) => row.escalated).length };
    }),
    attention: recs.filter((row) => row.overdue || row.escalated)
      .sort((a, b) => Number(b.escalated) - Number(a.escalated) || b.overdueDays - a.overdueDays)
      .slice(0, 30)
      .map((row) => ({ id: row.id, title: row.title, riskLevel: row.riskLevel, status: row.status, dueOn: row.dueOn,
        overdueDays: row.overdueDays, escalated: row.escalated, escalationReasons: row.escalationReasons,
        owner: row.owner, auditId: row.auditId, auditName: row.auditName })),
  };
  const scores = ((await latestProcessScores(sql)) as { score: number | null; criticalFailure: boolean }[])
    .filter((row) => row.score !== null)
    .sort((a, b) => Number(b.criticalFailure) - Number(a.criticalFailure) || (b.score ?? 0) - (a.score ?? 0))
    .slice(0, 10);
  const planUpdate = program && program.status !== "Утверждён"
    ? `Годовой план: ${program.status.toLowerCase()}${program.status === "Корректировка" ? " — изменения ждут согласования" : ""}`
    : "";
  return {
    today,
    programs: programs.map((row) => ({ id: row.id, year: row.year, title: row.title, status: row.status })),
    program,
    execution,
    lines,
    linesApproved,
    auditExecution,
    audits,
    stages,
    recommendations,
    signals,
    planUpdate,
    scores,
  };
}
