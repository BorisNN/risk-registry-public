import { dateOnly } from "../on/resilience.ts";
import { textField } from "../on/tech.ts";
import { canonicalPlanKind, CONTINUITY_KIND_LABEL } from "./kind.ts";

export const CONTINUITY_KINDS = CONTINUITY_KIND_LABEL;
export const CONTINUITY_STATUS = { draft: "Черновик", pending: "На утверждении", approved: "Действует", superseded: "Заменён", archived: "В архиве" } as const;
export const EXERCISE_OUTCOMES = { passed: "Пройдено", partial: "Пройдено частично", failed: "Не пройдено" } as const;
export type PlanInput = {
  id?: number; sourceId?: number; templateId?: number; kind: keyof typeof CONTINUITY_KINDS; isTemplate: boolean;
  title: string; processIds: string[]; rto: number; rpo: number; steps: { title: string; detail: string }[];
  contacts: { role: string; contact: string }[]; files: string[];
};
export type PlanRow = Omit<PlanInput, "id"> & {
  id: number; series: string; version: number; status: keyof typeof CONTINUITY_STATUS;
  author: string; authorId: string; submittedBy: string | null; approvedBy: string | null; approvedAt: string | null;
  note: string; codes: string[]; processNames: string[]; legacyKind?: string;
};
export type ProcessChoice = { id: string; name: string; code: string | null; rto: number | null; rpo: number | null };
export type ExerciseInput = { lineId: number; startedOn: string; completedOn: string; outcome: keyof typeof EXERCISE_OUTCOMES | ""; summary: string; evidence: string[] };
export type ExerciseResult = ExerciseInput & { recordedBy: string; updatedAt: string };

export function positiveId(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) throw new Error("Выберите запись");
  return value;
}
function optionalId(value: unknown) { return value == null ? undefined : positiveId(value); }

function minutes(value: unknown, label: string, minimum: number) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < minimum || value > 527040) throw new Error(`Проверьте поле «${label}»`);
  return value;
}

function arrayOf<T>(value: unknown, cap: number, parse: (item: unknown) => T) {
  if (!Array.isArray(value) || value.length > cap) throw new Error(`Проверьте список. Допустимо до ${cap} записей.`);
  return value.map(parse);
}

export function webLinks(value: unknown) {
  return [...new Set(arrayOf(value, 20, item => {
    const raw = textField(item, 1000, "Ссылка", true);
    let url: URL;
    try { url = new URL(raw); }
    catch { throw new Error("Укажите полную ссылку HTTP или HTTPS"); }
    if (!["https:", "http:"].includes(url.protocol) || url.username || url.password) throw new Error("Укажите полную ссылку HTTP или HTTPS без учётных данных");
    return url.href;
  }))];
}

export function validatePlan(raw: unknown): PlanInput {
  const row = (raw ?? {}) as PlanInput;
  const kind = canonicalPlanKind(row.kind);
  if (typeof row.isTemplate !== "boolean") throw new Error("Выберите тип плана");
  const processIds = [...new Set(arrayOf(row.processIds, 80, id => textField(id, 80, "Процесс", true)))];
  if (row.isTemplate ? processIds.length : !processIds.length) throw new Error(row.isTemplate ? "Шаблон применяется ко всей организации" : "Выберите процессы плана");
  const steps = arrayOf(row.steps, 40, value => {
    const item = (value ?? {}) as PlanInput["steps"][number];
    return { title: textField(item.title, 300, "Шаг", true), detail: textField(item.detail ?? "", 4000, "Описание шага") };
  });
  const contacts = arrayOf(row.contacts, 30, value => {
    const item = (value ?? {}) as PlanInput["contacts"][number];
    return { role: textField(item.role, 200, "Роль", true), contact: textField(item.contact ?? "", 500, "Контакт") };
  });
  return { id: optionalId(row.id), sourceId: optionalId(row.sourceId), templateId: optionalId(row.templateId),
    title: textField(row.title, 300, "Название", true), kind, isTemplate: row.isTemplate,
    processIds, rto: minutes(row.rto, "Целевое время восстановления", 1), rpo: minutes(row.rpo, "Целевая точка восстановления", 0),
    steps, contacts, files: webLinks(row.files) };
}

export function validateExercise(raw: unknown, today: string): ExerciseInput {
  const row = (raw ?? {}) as ExerciseInput;
  const startedOn = dateOnly(row.startedOn, "Начало испытания");
  const outcome = row.outcome;
  if (typeof outcome !== "string" || (outcome !== "" && !Object.hasOwn(EXERCISE_OUTCOMES, outcome))) throw new Error("Выберите результат испытания");
  const completedOn = outcome ? dateOnly(row.completedOn, "Завершение испытания") : "";
  if (startedOn > today || (completedOn && (completedOn < startedOn || completedOn > today))) throw new Error("Проверьте даты испытания");
  const summary = textField(row.summary ?? "", 6000, "Итоги испытания", Boolean(outcome));
  const evidence = webLinks(row.evidence ?? []);
  if (outcome && !evidence.length) throw new Error("Добавьте ссылку на свидетельство испытания");
  return { lineId: positiveId(row.lineId), startedOn, completedOn, outcome, summary, evidence };
}
