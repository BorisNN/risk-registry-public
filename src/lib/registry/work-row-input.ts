import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const rowId = text(40).refine(value => Boolean(value.trim()), "Выберите строку");
// Number([2]) is 2, so a one-element array passed the row lock and the update was written.
const rowVersion = z.number().int().nonnegative().safe();

export const saveWorkDraftSchema = z.strictObject({
  rowId,
  conclusion: text(4000).optional(),
  comment: text(4000).optional(),
  rowVersion,
});

export const startWorkRowSchema = z.strictObject({
  rowId,
  rowVersion,
});

export const completeWorkRowSchema = z.strictObject({
  rowId,
  rowVersion,
});

export const excludeWorkRowSchema = z.strictObject({
  rowId,
  reason: text(2000).optional(),
  rowVersion,
});
