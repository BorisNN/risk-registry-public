/**
 * Оценка риска контрольной среды процесса по итогам проверки.
 *
 * Формула прежняя: множитель × средний вес оценок проверенных тестов процесса (по умолчанию 50 × средний балл 0–2,
 * то есть 0 — контроли работают, 100 — не работают). Веса и множитель меняются здесь, в одном месте:
 * ими пользуются и сервер (оценка фиксируется при согласовании результатов), и экран проверки.
 * Модуль не импортирует алиасы `@/`, поэтому его можно загрузить в тестах напрямую.
 */

import type { Sql } from "./programs.ts";

export const CONTROL_SCORE = {
  /** Вес оценки теста: 0 — результативен, 1 — частично, 2 — нерезультативен. */
  weights: { 0: 0, 1: 1, 2: 2 } as Record<number, number>,
  multiplier: 50,
  /** Оценка критичного теста, при которой процесс помечается «Высокий риск». */
  criticalScore: 2,
};

export type ScoreTest = {
  processId: string;
  included: boolean;
  isTest: boolean;
  checked: string;
  score: number | null;
  critical: boolean;
};

export type ProcessScore = {
  score: number | null;
  scored: number;
  tests: number;
  criticalFailure: boolean;
};

export function computeProcessScore(items: ScoreTest[], processId: string, config = CONTROL_SCORE): ProcessScore {
  const tests = items.filter((item) => item.processId === processId && item.isTest && item.included);
  const scored = tests.filter((item) => item.checked === "Проверен" && item.score !== null && item.score !== undefined);
  const weights = scored.map((item) => config.weights[item.score as number] ?? 0);
  return {
    score: weights.length ? Math.round((config.multiplier * weights.reduce((sum, value) => sum + value, 0)) / weights.length) : null,
    scored: scored.length,
    tests: tests.length,
    criticalFailure: tests.some((item) => item.critical && item.checked === "Проверен" && item.score === config.criticalScore),
  };
}

export function scoreLabel(value: ProcessScore): string {
  if (value.score === null) return `Недостаточно данных · 0 из ${value.tests} тестов`;
  return `${value.criticalFailure ? "Высокий риск · отказ критичного контроля · " : ""}${value.score} из 100 · оценено ${value.scored} из ${value.tests} тестов`;
}

/**
 * Пересчитывает и сохраняет оценки всех процессов проверки. Вызывается в транзакции согласования
 * результатов: если запись не удалась, проверка не завершается.
 */
export async function storeAuditScores(sql: Sql, auditId: string): Promise<ProcessScore[]> {
  const rows = await sql<{ processId: string; processName: string; included: boolean; isTest: boolean; checked: string; score: number | null; critical: boolean }>`
    select process_id as "processId", process_name as "processName", included,
           (control_id <> '' or test_name <> '') as "isTest", checked, score, critical
    from audit_plan_items where plan_id = ${auditId}
  `;
  const processes = new Map<string, string>();
  for (const row of rows) if (row.processId) processes.set(row.processId, processes.get(row.processId) || row.processName || "");
  const out: ProcessScore[] = [];
  for (const [processId, processName] of processes) {
    const value = computeProcessScore(rows, processId);
    if (!value.tests) continue;
    out.push(value);
    await sql`
      insert into audit_scores (audit_id, process_id, process_name, score, scored, tests, critical_failure, weights, computed_at)
      values (${auditId}, ${processId}, ${processName}, ${value.score}, ${value.scored}, ${value.tests}, ${value.criticalFailure},
              ${JSON.stringify(CONTROL_SCORE)}::jsonb, now())
      on conflict (audit_id, process_id) do update set process_name = excluded.process_name, score = excluded.score,
        scored = excluded.scored, tests = excluded.tests, critical_failure = excluded.critical_failure,
        weights = excluded.weights, computed_at = excluded.computed_at
    `;
  }
  return out;
}

const SCORE_COLUMNS = `s.audit_id as "auditId", a.name as "auditName", s.process_id as "processId", s.process_name as "processName",
  s.score, s.scored, s.tests, s.critical_failure as "criticalFailure", s.computed_at::text as "computedAt",
  a.completed_on::text as "completedOn"`;

export async function auditScores(sql: Sql, auditId: string) {
  return sql.query(`select ${SCORE_COLUMNS} from audit_scores s join audit_plans a on a.id = s.audit_id
    where s.audit_id = $1 order by s.score desc nulls last, s.process_name`, [auditId]);
}

/** Последняя зафиксированная оценка каждого процесса (по дате согласования проверки). */
export async function latestProcessScores(sql: Sql) {
  return sql.query(`select distinct on (s.process_id) ${SCORE_COLUMNS}
    from audit_scores s join audit_plans a on a.id = s.audit_id and a.archived_at is null
    order by s.process_id, a.completed_on desc nulls last, s.computed_at desc`);
}
