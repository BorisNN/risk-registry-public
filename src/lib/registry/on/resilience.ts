import type { Cap, BiaReference } from "../levels/model.ts";
import { codeField, textField } from "./tech.ts";

export const CRITICALITY = { low: "Низкая", med: "Средняя", high: "Высокая", critical: "Критическая" } as const;
export const STATUS = { draft: "Черновик", pending_sur: "На проверке СУРиВК", challenge: "На доработке", owner_review: "На отзыве владельца",
  pending_eio: "На утверждении ЕИО", approved: "Утверждено" } as const;
export type Criticality = keyof typeof CRITICALITY;
export type Dependency = { kind: "upstream" | "downstream" | "asset"; id: string };
export type BiaDependencyAccess = { processes: boolean; assets: boolean };
export function canViewBiaDependency(access: BiaDependencyAccess, kind: Dependency["kind"]) {
  return kind === "asset" ? access.assets : access.processes;
}
export type BiaInput = { id?: number; processId: string; criticality: Criticality; dependencies: Dependency[];
  mtpd: number; rto: number; rpo: number; degradationPct: number; notes: string; assessedOn: string };
export type ThresholdInput = { determinationId?: number; signalValue?: number | null; controlValue?: number | null; id?: number; code: string; effective: string; downtime: number; degradationPct: number; total: number; reason: string };
export type BiaRow = BiaInput & { id: number; processName: string; code: string; version: number; status: keyof typeof STATUS; author: string; authorId: string; approvedAt: string | null; approvedBy: string | null; comment: string };
export type ThresholdReview = { ownerId: string; ownerLabel: string; status: "realistic" | "unrealistic"; comment: string };
export type ThresholdRow = ThresholdInput & { id: number; version: number; status: keyof typeof STATUS; author: string;
  approvedAt: string | null; approvedBy: string | null; submissionNote: string; reviews: ThresholdReview[]; rto: number | null; levelSnapshot: { cap: Cap; bia: BiaReference[]; packVersion: string; scope: string; totalScope?: "calendar_year" | "rolling_12_months" } | null };
export type Transition = { id: number; action: string; comment?: string };
export type ProcessChoice = { id: string; name: string; code: string | null; reporter: string };
export type ReportPeriod = "Q1" | "H1" | "9M" | "Y";
export const PERIOD_MONTH = { Q1: 3, H1: 6, "9M": 9, Y: 12 } as const;

export function dateOnly(value: unknown, label: string) {
  const raw = textField(value, 10, label, true);
  const day = new Date(raw + "T00:00:00Z");
  if (!/^\d{4}-\d\d-\d\d$/.test(raw) || !Number.isFinite(+day) || day.toISOString().slice(0, 10) !== raw ||
      Number(raw.slice(0, 4)) < 2000 || Number(raw.slice(0, 4)) > 2100) throw new Error(`Проверьте дату «${label}»`);
  return raw;
}

function numberIn(value: unknown, min: number, max: number, label: string, integer = true) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`Проверьте поле «${label}»`);
  }
  return value;
}

export function transition(raw: unknown) {
  const row = (raw ?? {}) as Transition;
  return { id: numberIn(row.id, 1, 2147483647, "Номер записи"), action: textField(row.action, 40, "Действие", true),
    comment: textField(row.comment ?? "", 4000, "Комментарий") };
}

export function validateBia(raw: unknown): BiaInput {
  const row = (raw ?? {}) as BiaInput;
  if (typeof row.criticality !== "string" || !Object.hasOwn(CRITICALITY, row.criticality)) throw new Error("Выберите критичность");
  if (!Array.isArray(row.dependencies) || row.dependencies.length > 80) throw new Error("Проверьте список зависимостей");
  const dependencies = row.dependencies.map(dep => {
    if (!dep || !["upstream", "downstream", "asset"].includes(dep.kind)) throw new Error("Проверьте вид зависимости");
    return { kind: dep.kind, id: textField(dep.id, 80, "Связанная карточка", true) };
  });
  const mtpd = numberIn(row.mtpd, 1, 527040, "Максимальный допустимый период нарушения");
  return { id: row.id === undefined ? undefined : numberIn(row.id, 1, 2147483647, "Номер оценки"),
    processId: textField(row.processId, 80, "Процесс", true), criticality: row.criticality,
    mtpd, rto: numberIn(row.rto, 1, mtpd, "Целевое время восстановления"), rpo: numberIn(row.rpo, 0, 527040, "Допустимая потеря данных"),
    degradationPct: numberIn(row.degradationPct, 0, 100, "Доля деградации", false),
    dependencies: [...new Map(dependencies.map(dep => [`${dep.kind}:${dep.id}`, dep])).values()],
    notes: textField(row.notes ?? "", 4000, "Примечание"), assessedOn: dateOnly(row.assessedOn, "Дата оценки") };
}

export function validateThreshold(raw: unknown): ThresholdInput {
  const row = (raw ?? {}) as ThresholdInput;
  const downtime = numberIn(row.downtime, 0, 527040, "Допустимое время одного события");
  return { id: row.id === undefined ? undefined : numberIn(row.id, 1, 2147483647, "Номер порога"),
    determinationId: row.determinationId == null ? undefined : numberIn(row.determinationId, 1, 2147483647, "Номер заключения"),
    signalValue: row.signalValue == null ? row.signalValue : numberIn(row.signalValue, 0, 527040, "Сигнальное значение"),
    controlValue: row.controlValue == null ? row.controlValue : numberIn(row.controlValue, 0, 527040, "Контрольное значение"),
    code: codeField(row.code), effective: dateOnly(row.effective, "Дата начала действия"), downtime,
    degradationPct: numberIn(row.degradationPct, 0, 100, "Допустимая доля деградации", false),
    total: numberIn(row.total, downtime, 527040, "Допустимое суммарное время"),
    reason: textField(row.reason ?? "", 4000, "Обоснование отклонения") };
}
