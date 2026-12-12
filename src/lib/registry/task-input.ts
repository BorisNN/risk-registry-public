import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const taskId = text(40).refine((value) => Boolean(value.trim()), "Выберите задание");
const day = z.string().trim().max(40, "Допустимо до 40 символов").refine(
  (value) => value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value),
  "Дату укажите как ГГГГ-ММ-ДД",
);
// Number([2]) is 2, so a one-element array passed the task lock and the update was written.
const version = z.number().int().nonnegative().safe();

export const changeTaskDueSchema = z.strictObject({
  taskId,
  dueOn: day,
  reason: text(2000),
  version,
});

export const cancelReviewTaskSchema = z.strictObject({
  taskId,
  reason: text(2000),
  version,
});

// ["unscheduled"] is not the string, so reviewKind() stored the follow-up as annual.
export const openFollowUpSchema = z.strictObject({
  taskId,
  reviewKind: z.enum(["annual", "unscheduled"]),
  reason: text(2000),
  dueOn: day,
  executorId: text(80),
  clientRequestId: text(80).refine((value) => Boolean(value.trim()), "Повторите запрос"),
});

const clipped = (max: number) => z.string().trim().max(max, `Допустимо до ${max} символов`);
const requiredId = (max: number, message: string) => clipped(max).refine((value) => Boolean(value), message);

// ["unscheduled"] is not the string, so reviewKind() issued an annual task.
// ["process"] is not "process", so the launch covered the whole unit.
// Boolean("false") and Boolean([true]) are true, so a parallel launch was confirmed.
export const issueReviewTaskSchema = z.strictObject({
  mode: z.literal("issue"),
  year: z.number().int().min(2000).max(2100),
  reviewKind: z.enum(["annual", "unscheduled"]),
  unitId: requiredId(40, "Выберите подразделение"),
  registryId: requiredId(40, "Сначала сохраните состав реестра"),
  scopeKind: z.enum(["unit", "process"]),
  processId: clipped(40),
  executorId: clipped(80),
  reason: clipped(2000),
  dueOn: day,
  note: clipped(2000),
  confirmParallel: z.boolean(),
  clientRequestId: requiredId(80, "Повторите запуск: нет идентификатора запроса"),
  expectedVersion: version.optional(),
});
