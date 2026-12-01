/**
 * Рекомендации как мониторинги: признаки просрочки и эскалации, промежуточные записи мониторинга,
 * эскалация руководителю СУРиВК и карточка рекомендации с полной историей.
 *
 * Права проверяет вызывающий (`monitoring.server.ts`). Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { logDecision, recommendationHistory, type Actor, type Sql } from "./programs.ts";

/** Пороги эскалации. Меняются здесь. */
export const MONITORING = {
  /** Просрочка сверх этого числа дней эскалируется руководителю СУРиВК (для высокого риска — сразу). */
  escalateOverdueDays: 30,
  /** Сколько дней выполненная рекомендация может ждать постконтроля до эскалации. */
  postControlWaitDays: 14,
};

export const OPEN_STATUSES = ["Открыта", "В работе", "Выполнена"];
export const CLOSED_STATUSES = ["Подтверждена", "Отклонена"];

export type MonitoringRow = {
  status: string;
  dueOn: string;
  riskLevel: string;
  escalatedAt: string | null;
  doneAt?: string | null;
};

export type MonitoringFlags = {
  open: boolean;
  overdue: boolean;
  overdueDays: number;
  escalated: boolean;
  escalationReasons: string[];
};

function dayNumber(value: string): number | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(value ?? "");
  return match ? Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])) / 86400000 : null;
}

export function mskToday(now = new Date()): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(now);
}

/** Признаки мониторинга. Просрочка — срок прошёл, а рекомендация не закрыта руководителем. */
export function monitoringFlags(row: MonitoringRow, today = mskToday(), rules = MONITORING): MonitoringFlags {
  const open = !CLOSED_STATUSES.includes(row.status);
  const due = dayNumber(row.dueOn);
  const now = dayNumber(today) ?? 0;
  const overdueDays = open && due !== null && due < now ? now - due : 0;
  const reasons: string[] = [];
  if (open) {
    if (row.escalatedAt) reasons.push("Эскалировано исполнителем СУРиВК");
    if (overdueDays > 0 && row.riskLevel === "Высокий") reasons.push(`Просрочена рекомендация высокого риска (${overdueDays} дн.)`);
    else if (overdueDays > rules.escalateOverdueDays) reasons.push(`Просрочка больше ${rules.escalateOverdueDays} дней (${overdueDays} дн.)`);
    const done = dayNumber(row.doneAt ?? "");
    if (row.status === "Выполнена" && done !== null && now - done > rules.postControlWaitDays) {
      reasons.push(`Постконтроль не проведён ${now - done} дн.`);
    }
  }
  return { open, overdue: overdueDays > 0, overdueDays, escalated: reasons.length > 0, escalationReasons: reasons };
}

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

async function lockOpen(sql: Sql, id: string) {
  const row = (await sql<{ id: string; title: string; status: string; escalatedAt: string | null }>`
    select id, title, status, escalated_at::text as "escalatedAt"
    from recommendations where id = ${id} and archived_at is null for update
  `)[0];
  if (!row) throw new Error("Рекомендация не найдена");
  if (CLOSED_STATUSES.includes(row.status)) throw new Error("Рекомендация закрыта. Мониторинг завершён");
  return row;
}

async function event(sql: Sql, actor: Actor, id: string, kind: string, note: string) {
  await sql`
    insert into recommendation_events (recommendation_id, kind, note, actor_id, actor_label)
    values (${id}, ${kind}, ${note}, ${actor.id}, ${actor.label})
  `;
}

/** Промежуточная запись мониторинга: что сделано, что мешает, договорённости с владельцем. */
export async function addMonitoringNote(sql: Sql, actor: Actor, id: string, noteInput: unknown): Promise<void> {
  const note = text(noteInput, 2000);
  if (!note) throw new Error("Опишите результат мониторинга");
  const row = await lockOpen(sql, id);
  await event(sql, actor, id, "note", note);
  await sql`update recommendations set monitored_at = now(), updated_at = now() where id = ${id}`;
  await logDecision(sql, actor, "recommendation", id, "monitor", `Мониторинг рекомендации «${row.title}»: ${note}`);
}

/** Эскалация руководителю СУРиВК с объяснением. */
export async function escalateRecommendation(sql: Sql, actor: Actor, id: string, noteInput: unknown): Promise<void> {
  const note = text(noteInput, 2000);
  if (!note) throw new Error("Укажите, почему нужна эскалация");
  const row = await lockOpen(sql, id);
  if (row.escalatedAt) throw new Error("Рекомендация уже эскалирована руководителю");
  await sql`update recommendations set escalated_at = now(), escalated_by = ${actor.id}, escalation_note = ${note}, updated_at = now() where id = ${id}`;
  await event(sql, actor, id, "escalated", note);
  await logDecision(sql, actor, "recommendation", id, "escalate", `Рекомендация «${row.title}» эскалирована руководителю СУРиВК: ${note}`);
}

/** Руководитель СУРиВК фиксирует решение по эскалации и снимает её. */
export async function resolveEscalation(sql: Sql, actor: Actor, id: string, noteInput: unknown): Promise<void> {
  const note = text(noteInput, 2000);
  if (!note) throw new Error("Укажите решение по эскалации");
  const row = await lockOpen(sql, id);
  if (!row.escalatedAt) throw new Error("Рекомендация не эскалирована");
  await sql`update recommendations set escalated_at = null, escalated_by = '', escalation_note = '', updated_at = now() where id = ${id}`;
  await event(sql, actor, id, "escalation-resolved", note);
  await logDecision(sql, actor, "recommendation", id, "escalation-resolved", `Решение по эскалации рекомендации «${row.title}»: ${note}`);
}

const DETAIL_COLUMNS = `r.id, r.title, r.body, r.owner, r.owner_employee_id as "ownerEmployeeId", r.due_on as "dueOn", r.status, r.pyrus_ref as "pyrusRef",
  r.process_id as "processId", r.risk_id as "riskId", r.risk_level as "riskLevel", r.test_id as "testId",
  r.followup_note as "followupNote", r.verified_on::text as "verifiedOn",
  coalesce(p.name, '') as "processName", coalesce(k.name, '') as "riskName",
  r.audit_id as "auditId", r.continuity_line_id::int as "continuityLineId", coalesce(a.name, '') as "auditName",
  r.author_label as "authorLabel", r.created_by as "createdBy", r.updated_at::text as "updatedAt",
  r.escalated_at::text as "escalatedAt", r.escalation_note as "escalationNote", r.monitored_at::text as "monitoredAt",
  (select max(e.created_at)::text from recommendation_events e
     where e.recommendation_id = r.id and e.kind = 'status' and e.to_status = 'Выполнена') as "doneAt"`;
const DETAIL_FROM = `from recommendations r
  left join processes p on p.id = r.process_id
  left join risks k on k.id = r.risk_id
  left join audit_plans a on a.id = r.audit_id`;

type DetailRow = MonitoringRow & {
  id: string; title: string; body: string; owner: string; pyrusRef: string; processId: string; riskId: string;
  testId: number | null; followupNote: string; verifiedOn: string | null; processName: string; riskName: string;
  auditId: string | null; auditName: string; authorLabel: string; createdBy: string; updatedAt: string;
  escalationNote: string; monitoredAt: string | null;
};

/** Карточка рекомендации: поля, признаки мониторинга, тест-основание и полная история. */
export async function recommendationDetail(sql: Sql, id: string, today = mskToday()) {
  const row = (await sql.query<DetailRow>(`select ${DETAIL_COLUMNS} ${DETAIL_FROM} where r.id = $1 and r.archived_at is null`, [id]))[0];
  if (!row) return null;
  const test = row.testId ? (await sql`
    select i.id, coalesce(nullif(i.test_name, ''), i.control_name) as name, i.process_name as "processName",
           i.score, i.result, i.method
    from audit_plan_items i where i.id = ${row.testId}
  `)[0] ?? null : null;
  return { ...row, ...monitoringFlags(row, today), test, history: await recommendationHistory(sql, id) };
}

/** Открытые рекомендации с признаками — для общей сводки СУРиВК. */
export async function openRecommendations(sql: Sql, today = mskToday()) {
  const rows = await sql.query<DetailRow>(`select ${DETAIL_COLUMNS} ${DETAIL_FROM}
    where r.archived_at is null and r.status not in ('Подтверждена', 'Отклонена') order by r.due_on, r.id`);
  return rows.map((row) => ({ ...row, ...monitoringFlags(row, today) }));
}
