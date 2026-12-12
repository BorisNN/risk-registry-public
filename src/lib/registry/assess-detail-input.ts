import { z } from "zod";

// clip() превращает нестроку в "", поэтому идентификатор из массива всё равно уходил в запрос.
export const loadAssessDetailSchema = z.strictObject({
  rowId: z.string().trim().max(40, "Допустимо до 40 символов").refine((value) => Boolean(value), "Выберите строку"),
});
