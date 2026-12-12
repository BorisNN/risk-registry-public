import { z } from "zod";

const clipped = (max: number) => z.string().trim().max(max, `Допустимо до ${max} символов`);
const rowId = clipped(40).refine((value) => Boolean(value), "Выберите строку");
// Number([2]) is 2, so a one-element array passed the row lock and the update was written.
// A non-string conclusion is clipped to "" and overwrites the saved draft.
const rowVersion = z.number().int().nonnegative().safe();

export const saveAssessDraftSchema = z.strictObject({
  rowId,
  conclusion: clipped(4000).optional(),
  comment: clipped(4000).optional(),
  rowVersion,
});

export const startAssessRowSchema = z.strictObject({
  rowId,
  rowVersion,
});

export const completeAssessRowSchema = z.strictObject({
  rowId,
  rowVersion,
});

export const excludeAssessRowSchema = z.strictObject({
  rowId,
  reason: clipped(2000).optional(),
  rowVersion,
});

export const reviseAssessRowSchema = z.strictObject({
  rowId,
  reason: clipped(2000).refine((value) => Boolean(value), "Укажите основание пересмотра"),
  rowVersion,
});
