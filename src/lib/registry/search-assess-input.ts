import { z } from "zod";

const id = z.string().max(40, "Допустимо до 40 символов");
const query = z.string().max(120, "Допустимо до 120 символов");

// clip() превращает нестроку в "", поэтому запрос из массива возвращал весь каталог.
// Сравнение scope === "org" не видит массив, поэтому ["org"] искал подразделение.
// Number([2000]) равен 2000, поэтому предел из массива проходил.
const searchAssessBody = z.strictObject({
  scope: z.enum(["unit", "org"]).optional(),
  unitId: id.optional(),
  q: query.optional(),
  limit: z.number().int().min(1, "Укажите предел от 1 до 2000").max(2000, "Укажите предел от 1 до 2000").optional(),
});

export const searchAssessSchema = z.preprocess((value) => value ?? {}, searchAssessBody);
