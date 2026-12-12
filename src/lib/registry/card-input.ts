import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const optional = (max: number) => text(max).optional();
const name = text(300).refine(value => Boolean(value.trim()), "Укажите название");
const id = text(40);
const existingId = id.refine(value => Boolean(value.trim()), "Выберите запись");
const ownerEmployeeId = optional(40);

export const riskInputSchema = z.strictObject({
  id, name,
  description: optional(4000), owner: optional(200), ownerEmployeeId,
  levelBefore: optional(40), levelAfter: optional(40), comment: optional(4000),
  riskType: optional(500), status: optional(40), unit: optional(200),
  scope: optional(4000), causes: optional(4000), eventText: optional(4000),
  consequences: optional(4000), source: optional(500), basis: optional(500),
  nextReview: optional(40), treatment: optional(500),
});

export const processInputSchema = z.strictObject({
  id, name,
  description: text(4000), owner: text(200), ownerEmployeeId,
  direction: text(200), isPd: text(40), isTp: text(200), comment: text(4000),
  units: z.array(text(200)),
  primaryUnit: optional(200), markAssessed: z.boolean().optional(),
});

export const controlInputSchema = z.strictObject({
  id, name,
  description: optional(4000), frequency: optional(80), executor: optional(200),
  executorEmployeeId: optional(40), source: optional(1000), comment: optional(4000),
  controlType: optional(80), goal: optional(4000), procedureText: optional(4000),
  coverage: optional(4000), owner: optional(200), ownerEmployeeId,
  reviewer: optional(200), automation: optional(80), actionKind: optional(80),
  triggerText: optional(500), exceptionRule: optional(1000), evidence: optional(1000),
  evidencePlace: optional(500), deviationAction: optional(1000), implStatus: optional(80), basis: optional(500),
});

export const riskStatusSchema = z.strictObject({ id: existingId, status: text(40).refine(value => Boolean(value.trim()), "Укажите статус") });
export const registryRecordIdSchema = existingId;

// Existing targets use non-empty identifiers; a blank target is only allowed
// where the command explicitly supports creating a new named record.
export const linkIdSchema = z.number().int().positive().safe();
export const riskProcessLinkSchema = z.strictObject({ riskId: existingId, processId: existingId, subprocessId: id });
export const controlProcessLinkSchema = z.strictObject({ controlId: existingId, processId: existingId, subprocessId: id });
export const controlRiskLinkSchema = z.strictObject({
  riskId: existingId, controlId: id, name: text(300), description: text(4000),
  controlType: text(80), frequency: text(80), executor: text(200), source: text(300), comment: text(4000),
}).refine(value => Boolean(value.controlId.trim() || value.name.trim()), "Выберите контроль или укажите название");
export const controlSystemLinkSchema = z.strictObject({ controlId: existingId, itId: id, itName: text(200) })
  .refine(value => Boolean(value.itId.trim() || value.itName.trim()), "Выберите ИТ-систему или укажите название");
export const controlSystemUnlinkSchema = z.strictObject({ controlId: existingId, itId: existingId });
export const kriRiskLinkSchema = z.strictObject({
  riskId: existingId, kriId: id, name: text(300), metric: text(200), kriType: text(80),
  frequency: text(80), owner: text(200), source: text(300), indicators: text(500), comment: text(4000),
}).refine(value => Boolean(value.kriId.trim() || value.name.trim()), "Выберите индикатор или укажите название");
export const assetLinkSchema = z.strictObject({
  kind: z.enum(["it", "os"]), assetId: id, name: text(300), processId: existingId, subprocessId: id,
}).refine(value => Boolean(value.assetId.trim() || value.name.trim()), "Выберите ресурс или укажите название");
export const assetUnlinkSchema = z.strictObject({ kind: z.enum(["it", "os"]), linkId: linkIdSchema });
export const assetRemoveSchema = z.strictObject({ kind: z.enum(["it", "os"]), id: existingId });

const attributes = z.record(z.string().max(40), z.string().max(2000)).refine(value => Object.keys(value).length <= 200, "Слишком много полей шаблона");

export const subprocessInputSchema = z.strictObject({
  id, parentId: existingId, parentSubId: id.optional(), name,
  description: text(4000), owner: text(200), ownerEmployeeId,
  isPd: text(40), isTp: text(200), comment: text(4000),
});

export const kriInputSchema = z.strictObject({
  id, name, metric: text(200), frequency: text(80), owner: text(200), ownerEmployeeId,
  source: text(300), indicators: text(500), comment: text(4000), kriType: text(80),
});

export const assetInputSchema = z.strictObject({
  id, kind: z.enum(["it", "os"]), name,
  description: text(4000), owner: text(200), counterpartyId: optional(80),
  isPd: text(40), isTp: text(200), comment: text(4000),
  objectKind: optional(200), attributes: attributes.optional(),
});

const createdRisk = z.strictObject({ name: text(300), risk: riskInputSchema });
export const kriCardSchema = z.strictObject({
  kri: kriInputSchema,
  addRisks: z.array(text(40)).max(200).optional(),
  createRisks: z.array(createdRisk).max(50).optional(),
  expectedUpdatedAt: optional(80),
});

export const assetCardSchema = z.strictObject({
  asset: assetInputSchema,
  expectedUpdatedAt: optional(80),
  creates: z.array(z.discriminatedUnion("kind", [
    z.strictObject({ kind: z.literal("process"), name: text(300), process: processInputSchema }),
    z.strictObject({ kind: z.literal("control"), name: text(300), control: controlInputSchema }),
  ])).max(50).optional(),
});

// A one-element array must not become a link id. Number([1]) is 1, and the
// draft used to reach SQL before the type was checked.
const uiKey = optional(80);
const uiLabel = optional(2000);
const namedRisk = z.strictObject({
  name: text(300),
  risk: riskInputSchema.optional(),
}).refine(value => Boolean(value.name.trim() || value.risk?.name.trim()), "Укажите название риска");
const namedSystem = z.strictObject({
  name: text(300),
  asset: assetInputSchema.optional(),
}).refine(value => Boolean(value.name.trim() || value.asset?.name.trim()), "Укажите название системы");

export const controlLinkSchema = z.strictObject({
  addRisks: z.array(z.strictObject({ id: existingId, name: optional(300) })).max(200).optional(),
  removeRisks: z.array(z.strictObject({ linkId: linkIdSchema, name: optional(300) })).max(200).optional(),
  addSystems: z.array(z.strictObject({ id: existingId, name: optional(300) })).max(200).optional(),
  removeSystems: z.array(z.strictObject({ id: existingId, name: optional(300) })).max(200).optional(),
  createRisks: z.array(namedRisk).max(50).optional(),
  createSystems: z.array(namedSystem).max(50).optional(),
});

const riskLinkRemove = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("process"), linkId: linkIdSchema, key: uiKey, label: uiLabel }),
  z.strictObject({ kind: z.literal("control"), linkId: linkIdSchema, key: uiKey, label: uiLabel }),
  z.strictObject({ kind: z.literal("kri"), linkId: linkIdSchema, key: uiKey, label: uiLabel }),
]);
const riskLinkAdd = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("process"), processId: existingId, subprocessId: id.optional(), key: uiKey, label: uiLabel }),
  z.strictObject({ kind: z.literal("control"), controlId: existingId, key: uiKey, label: uiLabel }),
  z.strictObject({ kind: z.literal("kri"), kriId: existingId, key: uiKey, label: uiLabel }),
]);
const riskLinkCreate = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("subprocess"), name, key: uiKey, parentId: existingId,
    description: optional(4000), frequency: optional(80), executor: optional(200),
  }),
  z.strictObject({
    kind: z.literal("control"), name, key: uiKey,
    description: optional(4000), frequency: optional(80), executor: optional(200),
    source: optional(300), comment: optional(4000),
    control: controlInputSchema.optional(), links: controlLinkSchema.optional(),
  }),
  z.strictObject({
    kind: z.literal("kri"), name, key: uiKey,
    metric: optional(200), frequency: optional(80), owner: optional(200),
    source: optional(300), indicators: optional(500), comment: optional(4000), kriType: optional(80),
    kri: kriInputSchema.optional(),
  }),
  z.strictObject({ kind: z.literal("process"), name, key: uiKey, process: processInputSchema.optional() }),
]);

export const riskLinkSchema = z.strictObject({
  remove: z.array(riskLinkRemove).max(40).optional(),
  add: z.array(riskLinkAdd).max(40).optional(),
  create: z.array(riskLinkCreate).max(20).optional(),
});

export const processLinkSchema = z.strictObject({
  remove: z.array(z.strictObject({ kind: z.enum(["risk", "it", "os"]), linkId: linkIdSchema })).max(80).optional(),
  add: z.array(z.strictObject({ kind: z.enum(["risk", "it", "os"]), id: existingId, subprocessId: id.optional() })).max(80).optional(),
  create: z.array(z.discriminatedUnion("kind", [
    z.strictObject({
      kind: z.literal("risk"), name, subprocessId: id.optional(),
      risk: riskInputSchema.optional(), links: riskLinkSchema.optional(),
    }),
    z.strictObject({ kind: z.literal("it"), name, subprocessId: id.optional(), asset: assetInputSchema.optional() }),
    z.strictObject({ kind: z.literal("os"), name, subprocessId: id.optional(), asset: assetInputSchema.optional() }),
  ])).max(40).optional(),
});

export const riskCardSchema = z.strictObject({
  risk: riskInputSchema, links: riskLinkSchema.optional(), expectedUpdatedAt: optional(80),
});
export const processCardSchema = z.strictObject({
  process: processInputSchema, links: processLinkSchema.optional(),
  tech: z.strictObject({ code: text(48).nullable().optional(), incidentOwnerId: text(80).nullable().optional() }).optional(),
});
export const controlCardSchema = z.strictObject({
  control: controlInputSchema, links: controlLinkSchema.optional(), expectedUpdatedAt: optional(80),
});

// Anchored save used to forward the body unchanged. Number([1]) is 1, so a
// nested link draft could delete another row before the card schemas ran.
const requestKey = z.string().regex(/^[A-Za-z0-9_-]{8,80}$/, "Ключ повтора не подходит");
const anchorIds = {
  controlId: id, riskId: id, processId: id, subprocessId: id,
  itId: id, assetId: id, kriId: id, assetKind: text(40),
};
function anchorOf(kinds: readonly [string, ...string[]], required: Record<string, keyof typeof anchorIds>) {
  return z.strictObject({ kind: z.enum(kinds), ...anchorIds }).refine((value) => {
    const field = required[value.kind];
    return Boolean(field && value[field].trim());
  }, "Связь не указана");
}
const anchoredMeta = { requestKey, expectedUpdatedAt: text(80) };

export const anchoredCardSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("risk"),
    risk: riskInputSchema,
    anchor: anchorOf(["process", "control", "kri"], { process: "processId", control: "controlId", kri: "kriId" }),
    links: riskLinkSchema.optional(),
    ...anchoredMeta,
  }),
  z.strictObject({
    kind: z.literal("control"),
    control: controlInputSchema,
    anchor: anchorOf(["risk", "it"], { risk: "riskId", it: "itId" }),
    links: controlLinkSchema.optional(),
    ...anchoredMeta,
  }),
  z.strictObject({
    kind: z.literal("process"),
    process: processInputSchema,
    anchor: anchorOf(["risk", "it", "os"], { risk: "riskId", it: "assetId", os: "assetId" }),
    links: processLinkSchema.optional(),
    ...anchoredMeta,
  }),
  z.strictObject({
    kind: z.literal("kri"),
    kri: kriInputSchema,
    anchor: anchorOf(["risk"], { risk: "riskId" }),
    ...anchoredMeta,
  }),
  z.strictObject({
    kind: z.literal("it"),
    asset: assetInputSchema.extend({ kind: z.literal("it") }),
    anchor: anchorOf(["process", "control"], { process: "processId", control: "controlId" }),
    ...anchoredMeta,
  }),
  z.strictObject({
    kind: z.literal("os"),
    asset: assetInputSchema.extend({ kind: z.literal("os") }),
    anchor: anchorOf(["process"], { process: "processId" }),
    ...anchoredMeta,
  }),
]);

