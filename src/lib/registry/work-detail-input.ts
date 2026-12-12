import { z } from "zod";

const rowId = z.string().trim().max(40, "Допустимо до 40 символов").refine((value) => Boolean(value), "Выберите строку");

// Нелогическое значение истинно, поэтому «false» и [false] читали таблицу реестра вместо строки задания.
// clip() превращает нестроку в "", поэтому идентификатор из массива всё равно уходил в запрос.
export const loadWorkDetailSchema = z.strictObject({
  rowId,
  composition: z.boolean().optional(),
});
