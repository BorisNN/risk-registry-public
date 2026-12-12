import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const existingId = text(40).refine((value) => Boolean(value.trim()), "Выберите запись");
const day = z.string().trim().max(40, "Допустимо до 40 символов").refine(
  (value) => value === "" || /^\d{4}-\d{2}-\d{2}$/.test(value),
  "Дату укажите как ГГГГ-ММ-ДД",
);
const requiredId = z.string().trim().max(40, "Допустимо до 40 символов").refine((value) => Boolean(value), "Выберите запись");
const requiredDay = z.string().trim().max(40, "Допустимо до 40 символов").refine(
  (value) => /^\d{4}-\d{2}-\d{2}$/.test(value),
  "Дату укажите как ГГГГ-ММ-ДД",
);

// Пустые даты очищают срок. Нестрока раньше проходила clip() как "" и затирала срок.
export const assessWindowSchema = z.strictObject({
  from: day,
  due: day,
});

// Вид ["subprocess"] раньше становился process и привязывал подразделение не к той карточке.
export const linkAssessUnitSchema = z.strictObject({
  kind: z.string().trim().pipe(z.enum(["process", "subprocess"])),
  targetId: existingId,
  unitId: existingId,
});

// Нестрока в названии или дате раньше становилась "" уже после запроса прав.
export const createAssessPeriodSchema = z.strictObject({
  title: z.string().trim().max(200, "Допустимо до 200 символов").refine((value) => Boolean(value), "Укажите название периода"),
  startsOn: requiredDay,
  dueOn: requiredDay,
  unitId: z.string().trim().max(40, "Допустимо до 40 символов").optional(),
});

const includeItemSchema = z.strictObject({
  kind: z.string().trim().pipe(z.enum(["process", "subprocess"])),
  id: z.string().trim().max(40, "Допустимо до 40 символов"),
});

// Number([1]) равен 1, а вид ["subprocess"] раньше становился process и включал другую карточку.
export const includeAssessRowsSchema = z.strictObject({
  periodId: requiredId,
  unitId: requiredId,
  expectedVersion: z.number().int().nonnegative().max(1_000_000).optional(),
  items: z.array(includeItemSchema).max(500, "Не больше 500 строк за один вызов").optional(),
});

// Number([2026]) равен 2026, поэтому год из массива подтверждал период и записывал его как годовой.
export const confirmPeriodYearSchema = z.strictObject({
  periodId: requiredId,
  year: z.number().int().min(2000, "Укажите год учёта").max(2100, "Укажите год учёта"),
  unitId: z.string().trim().max(40, "Допустимо до 40 символов").optional(),
});
