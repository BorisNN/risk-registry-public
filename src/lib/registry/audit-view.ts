import type { AuditPlanItem } from "@/lib/registry/types";
import { computeProcessScore, scoreLabel } from "@/lib/registry/audit/score";

export function todayMsk() {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
}

export function isTest(item: AuditPlanItem) {
  return Boolean(item.controlId || item.testName);
}

/** Предварительная оценка по текущим тестам. Формула и веса — общие с сервером (`audit/score.ts`). */
export function processScore(items: AuditPlanItem[], processId: string) {
  return scoreLabel(computeProcessScore(items.map((item) => ({ ...item, isTest: isTest(item) })), processId));
}

export const RECOMMENDATION_EVENT_LABEL: Record<string, string> = {
  "owner-remediation": "Исполнение владельцем",
  created: "Создана",
  status: "Статус",
  due: "Срок",
  followup: "Постконтроль",
  closed: "Закрыта",
  note: "Мониторинг",
  escalated: "Эскалация руководителю",
  "escalation-resolved": "Решение по эскалации",
  pyrus: "Статус из Pyrus",
};

export const SIGNAL_DECISION_LABEL: Record<string, string> = {
  correction: "Корректировка плана",
  unplanned: "Внеплановая проверка",
  watch: "Наблюдать без изменения плана",
};

export function formatDateTime(value: string | null | undefined) {
  if (!value) return "";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return new Intl.DateTimeFormat("ru-RU", { timeZone: "Europe/Moscow", dateStyle: "short", timeStyle: "short" }).format(date);
}
