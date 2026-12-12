import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const optionalText = (max: number) => text(max).optional();

// String(["https://files.example/a.pdf"]) is that address, and Number([2]) is 2.
// riskIds that is not a list used to become [] and still delete the document's risks.
const signerSchema = z.strictObject({
  name: text(200),
  authority: optionalText(300),
  employeeId: optionalText(40),
});
const linkSchema = z.strictObject({
  kind: text(20),
  targetId: text(40),
});
const riskTermSchema = z.strictObject({
  riskId: text(40),
  conditions: optionalText(4000),
  level: optionalText(40),
});

export const acceptanceDocumentSchema = z.strictObject({
  id: optionalText(40),
  title: text(300).refine((value) => Boolean(value.trim()), "Укажите название документа"),
  number: optionalText(80),
  version: z.number().int().min(1).max(99).optional(),
  origin: optionalText(40),
  fileUrl: text(500).optional(),
  decidedOn: optionalText(40),
  reviewOn: optionalText(40),
  reviewer: optionalText(200),
  conditions: optionalText(4000),
  justification: optionalText(4000),
  riskIds: z.array(text(40)).max(30, "Не больше 30 рисков в одном документе"),
  register: z.boolean().optional(),
  validFrom: optionalText(40),
  validTo: optionalText(40),
  indefinite: z.boolean().optional(),
  reviewerEmployeeId: optionalText(40),
  ownerEmployeeId: optionalText(40),
  externalState: optionalText(40),
  newVersion: z.boolean().optional(),
  signers: z.array(signerSchema).max(20, "Не больше 20 подписантов").optional(),
  links: z.array(linkSchema).max(40, "Не больше 40 связей").optional(),
  riskTerms: z.array(riskTermSchema).max(30).optional(),
});

// Number([3]) is 3 and Number(true) is 1, so either value was stored as a score.
// rejected that is not a list became [] and still replaced the saved options.
const score = z.number().int().min(0).max(5);
const rejectedOptionSchema = z.strictObject({
  option: text(500),
  reason: text(500),
});

export const acceptanceFormSchema = z.strictObject({
  riskId: text(40).refine((value) => Boolean(value.trim()), "Сначала сохраните риск"),
  compiledOn: optionalText(40),
  identifiedOn: optionalText(40),
  initiator: optionalText(200),
  owner: optionalText(200),
  category: optionalText(80),
  affected: optionalText(1000),
  source: optionalText(300),
  existingControls: optionalText(4000),
  probability: score.optional(),
  impact: score.optional(),
  justification: optionalText(4000),
  reviewOn: optionalText(40),
  rejected: z.array(rejectedOptionSchema).max(30, "Не больше 30 рассмотренных вариантов").optional(),
});

export const acceptanceActSchema = z.strictObject({
  riskId: text(40).refine((value) => Boolean(value.trim()), "Сначала сохраните риск"),
  role: text(40).refine((value) => Boolean(value.trim()), "Укажите, кто и какое действие фиксирует"),
  person: text(200).refine((value) => Boolean(value.trim()), "Укажите, кто и какое действие фиксирует"),
  action: text(40).refine((value) => Boolean(value.trim()), "Укажите, кто и какое действие фиксирует"),
});

