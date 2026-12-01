import { dateOnly } from "../on/resilience.ts";
import { textField } from "../on/tech.ts";

export const SCENARIO_TYPES = { ops: "Операционный", cyber: "Киберинцидент", vendor: "Сбой поставщика",
  liquidity_ops: "Ликвидность и операционные ограничения", other: "Другой" } as const;
export type StressInput = { id?: number; title: string; type: keyof typeof SCENARIO_TYPES; assumptions: string;
  processIds: string[]; codes: string[]; result: string; breach: boolean | null; date: string; complete: boolean;
  threat?: string; severity?: string; methodNote?: string; successCriteria?: string };
export type StressRow = StressInput & { id: number; author: string; hasAppetiteVersion: boolean; appetiteVersion: string | null; protocolApproved?: boolean; threat?: string; severity?: string; methodNote?: string; successCriteria?: string };

export function reportId(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1 || value > 2147483647) throw new Error("Выберите запись");
  return value;
}
export function textList(raw: unknown, label: string, cap = 80) {
  if (!Array.isArray(raw) || raw.length > cap) throw new Error(`Проверьте список «${label}»`);
  return [...new Set(raw.map(value => textField(value, 80, label, true)))];
}

export function validateStress(raw: unknown, today: string, allowStoredProcessScope = false): StressInput {
  const input = (raw ?? {}) as StressInput;
  if (typeof input.type !== "string" || !Object.hasOwn(SCENARIO_TYPES, input.type) || typeof input.complete !== "boolean" ||
    (input.breach !== null && typeof input.breach !== "boolean")) throw new Error("Проверьте тип и состояние сценария");
  const date = input.date || input.complete ? dateOnly(input.date, "Дата проведения") : "";
  if (date && date > today) throw new Error("Дата проведения не может быть позже сегодняшней");
  const processIds = textList(input.processIds, "Процессы");
  const codes = textList(input.codes, "Коды ТПр");
  const id = input.id === undefined ? undefined : reportId(input.id);
  if (!processIds.length && !codes.length && !(allowStoredProcessScope && id !== undefined)) {
    throw new Error("Выберите затронутый процесс или код ТПр");
  }
  if (input.complete && input.breach === null) throw new Error("Укажите, нарушен ли риск-аппетит");
  return { id, title: textField(input.title, 300, "Название", true),
    type: input.type, assumptions: textField(input.assumptions, 8000, "Допущения", true), processIds, codes,
    result: textField(input.result ?? "", 8000, "Итоги", input.complete), breach: input.breach, date, complete: input.complete,
    threat: textField(input.threat ?? "", 1000, "Источник угрозы"), severity: textField(input.severity ?? "", 500, "Тяжесть"),
    methodNote: textField(input.methodNote ?? "", 2000, "Методика"), successCriteria: textField(input.successCriteria ?? "", 2000, "Критерии") };
}
