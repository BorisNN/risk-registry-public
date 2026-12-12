import { z } from "zod";

const clipped = (max: number) => z.string().trim().max(max, `Допустимо до ${max} символов`);
const requiredId = clipped(40).refine((value) => Boolean(value), "Выберите запись");

const itemSchema = z.strictObject({
  kind: z.string().trim().pipe(z.enum(["process", "subprocess"])),
  id: requiredId,
  workUnit: z.boolean().optional(),
});

const branchSchema = z.strictObject({
  processId: requiredId,
  childIds: z.array(requiredId).max(10_000, "Не больше 10000 строк за один вызов"),
});

// ["unscheduled"] is not the string, so reviewKind() stored the composition as annual.
// Number([1]) is 1, so a one-element array passed the composition lock and the update was written.
// Number([2026]) is 2026, so a one-element array selected the accounting year.
export const saveProcessCompositionSchema = z.strictObject({
  year: z.number().int().min(2000).max(2100),
  unitId: requiredId,
  reviewKind: z.enum(["annual", "unscheduled"]),
  registryId: clipped(40),
  expectedVersion: z.number().int().nonnegative().safe(),
  items: z.array(itemSchema).max(10_000, "Не больше 10000 строк за один вызов"),
  branches: z.array(branchSchema).max(10_000, "Не больше 10000 веток за один вызов"),
});
