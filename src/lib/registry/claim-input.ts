import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const existingId = text(40).refine(value => Boolean(value.trim()), "Выберите запись");

// claimRecord used to accept any body shape; an array id coerced to a string
// and reached ownership updates before the store checked the kind.
export const claimRecordSchema = z.strictObject({
  kind: z.enum(["process", "subprocess"]),
  id: existingId,
  action: z.enum(["join", "change-owner"]),
});

export const finishProcessAssessmentSchema = z.strictObject({
  id: existingId,
  comment: text(4000).optional(),
});

export const saveAiSchema = z.strictObject({
  id: text(40),
  name: text(300).refine(value => Boolean(value.trim()), "Укажите название"),
  goal: text(4000),
  // Карточка в разделе активов и импорт книги сохраняются без процесса.
  processId: text(40),
});
