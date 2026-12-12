import { z } from "zod";

const id = z.string().max(40, "Допустимо до 40 символов");

// Number([2026]) равен 2026, поэтому год из массива выбирал чужой цикл, его задания и состав.
// clip() превращает нестроку в "", поэтому подразделение, задание или реестр из массива открывали другой состав.
const cyclePlaceBody = z.strictObject({
  year: z.number().int().min(2000, "Укажите год учёта").max(2100, "Укажите год учёта").optional(),
  unitId: id.optional(),
  taskId: id.optional(),
  registryId: id.optional(),
});

export const loadCyclePlaceSchema = z.preprocess((value) => value ?? {}, cyclePlaceBody);
