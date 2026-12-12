import { z } from "zod";

const id = z.string().max(40, "Допустимо до 40 символов");

// clip() превращает нестроку в "", поэтому подразделение или период из массива открывали чужой реестр.
export const loadAssessPlaceSchema = z.preprocess((value) => value ?? {}, z.strictObject({
  unitId: id.optional(),
  periodId: id.optional(),
}));
