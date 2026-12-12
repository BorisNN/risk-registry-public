import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const id = text(40).refine((value) => Boolean(value.trim()), "Не указана связь");
// String(["risk"]) is "risk", so a one-element array removed the link.
// Boolean("false") is true, so a non-boolean switched the command to the composition table.

export const detachWorkLinkSchema = z.strictObject({
  rowId: id,
  composition: z.boolean(),
  kind: z.enum(["risk", "control", "kri", "it", "os"]),
  objectId: id,
});
