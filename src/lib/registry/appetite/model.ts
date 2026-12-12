import { dateOnly } from "../on/resilience.ts";
import { textField } from "../on/tech.ts";

export const SCOPES = { risk_type: "Тип риска", process: "Процесс", tech_process: "Технологический процесс", kri: "КИР" } as const;
export const METRICS = { residual: "Остаточный риск", kri: "Факт КИР", on_total: "Простой за 12 месяцев", on_duration: "Максимум за одно событие", on_degradation: "Максимальная доля деградации" } as const;
export const VERSION_STATUS = { draft: "Черновик", pending: "На утверждении", approved: "Утверждена", archived: "В архиве" } as const;
export type Scope = keyof typeof SCOPES;
export type Metric = keyof typeof METRICS;
export type SignalKind = "appetite_signal" | "appetite_breach";
export type LimitInput = { id?: number; scope: Scope; targetId: string; metric: Metric; direction: "above" | "below"; signal: number; control: number; unit: string };
export type VersionInput = { id?: number; copiedFrom?: number; title: string; effective: string; notes: string };
export type VersionRow = VersionInput & { id: number; version: number; status: keyof typeof VERSION_STATUS; author: string; authorId: string;
  reviewNote: string; reviewedBy: string | null; approvedBy: string | null; approvedAt: string | null; limits: (LimitInput & { id: number })[] };
export type FactInput = { kriId: string; day: string; value: number; unit: string; comment: string };
export type FactRow = FactInput & { id: number; author: string; createdAt: string };
export type AppetiteSignal = { id: number; kind: SignalKind; scope: Scope; metric: Metric; subjectId: string; subjectName: string;
  targetId: string; actual: number; observedOn: string; signal: number; control: number; unit: string; current: boolean; closedAt: string | null; closeNote: string };

export function integerId(raw: unknown) {
  if (typeof raw !== "number" || !Number.isInteger(raw) || raw < 1 || raw > 2147483647) throw new Error("Выберите запись");
  return raw;
}
function optionalId(raw: unknown) { return raw === undefined ? undefined : integerId(raw); }

function decimal(raw: unknown, label: string, min = -1e12, max = 1e12) {
  if (typeof raw !== "number" || !Number.isFinite(raw) || raw < min || raw > max || Math.abs(raw - Number(raw.toFixed(6))) > 0) {
    throw new Error(`Проверьте поле «${label}». Допускается до шести знаков после запятой.`);
  }
  return raw;
}

export function validateVersion(raw: unknown): VersionInput {
  const row = (raw ?? {}) as VersionInput;
  return { id: optionalId(row.id), copiedFrom: optionalId(row.copiedFrom), title: textField(row.title, 300, "Название", true),
    effective: dateOnly(row.effective, "Начало действия"), notes: textField(row.notes ?? "", 4000, "Примечание") };
}

export function validateLimit(raw: unknown): LimitInput {
  const row = (raw ?? {}) as LimitInput;
  if (typeof row.scope !== "string" || typeof row.metric !== "string" ||
    !Object.hasOwn(SCOPES, row.scope) || !Object.hasOwn(METRICS, row.metric)) throw new Error("Выберите область и показатель");
  const compatible = row.scope === "kri" ? row.metric === "kri" :
    row.scope === "tech_process" ? row.metric.startsWith("on_") : row.metric === "residual";
  if (!compatible) throw new Error("Показатель не соответствует области лимита");
  if (row.direction !== "above" && !(row.direction === "below" && row.scope === "kri")) throw new Error("Выберите направление сравнения");
  const residual = row.metric === "residual";
  const min = residual ? 1 : row.scope === "kri" ? -1e12 : 0;
  const max = residual ? 4 : row.metric === "on_degradation" ? 100 : 1e12;
  const signal = decimal(row.signal, "Сигнальный порог", min, max);
  const control = decimal(row.control, "Контрольный порог", min, max);
  if (residual && (!Number.isInteger(signal) || !Number.isInteger(control))) throw new Error("Выберите целые уровни риска от 1 до 4");
  if (row.direction === "above" ? signal >= control : signal <= control) throw new Error("Контрольный порог должен быть строже сигнального");
  const unit = residual ? "балл" : row.metric === "on_degradation" ? "%" : row.scope === "tech_process" ? "мин" :
    textField(row.unit, 40, "Единица измерения", true);
  return { id: optionalId(row.id), scope: row.scope, targetId: textField(row.targetId, 200, "Объект лимита", true),
    metric: row.metric, direction: row.direction, signal, control, unit };
}

export function validateFact(raw: unknown): FactInput {
  const row = (raw ?? {}) as FactInput;
  return { kriId: textField(row.kriId, 80, "КИР", true), day: dateOnly(row.day, "Дата измерения"),
    value: decimal(row.value, "Фактическое значение"), unit: textField(row.unit, 40, "Единица измерения", true),
    comment: textField(row.comment ?? "", 2000, "Комментарий") };
}

export function signalKind(value: number, limit: Pick<LimitInput, "signal" | "control" | "direction">): SignalKind | null {
  const crossed = (level: number) => limit.direction === "above" ? value > level : value < level;
  return crossed(limit.control) ? "appetite_breach" : crossed(limit.signal) ? "appetite_signal" : null;
}
