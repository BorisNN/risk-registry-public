import { coverageFilter } from "./coverage.ts";
import type { FrameworkCode } from "./catalog.ts";

export const TAG_KINDS = ["process", "control", "risk"] as const;
export type TagKind = typeof TAG_KINDS[number];

export const TAG_RULES = {
  process: { reason: "В карточке указан технологический процесс", measures: [["ISO_22301", "8.2"], ["CBR_779P", "1.3"]] },
  control: { reason: "Тип контроля связан с информационной безопасностью", measures: [["GOST_57580_3", "7.1"], ["CBR_757P", "1.14.2"]] },
  risk: { reason: "В карточке выбран способ «Принятие»", measures: [["COSO_ERM", "13"], ["ISO_31000", "6.5"]] },
} as const satisfies Record<TagKind, { reason: string; measures: ReadonlyArray<readonly [FrameworkCode, string]> }>;

export type TagSelection = { entityKind: TagKind; entityId: string; measureId: number };
export type TagProposal = TagSelection & {
  entityName: string; frameworkCode: FrameworkCode; clauseCode: string; title: string; applicability: string;
};
export type TagBatch = {
  id: number; createdLabel: string; createdAt: string; savedCount: number; rolledBackAt: string | null;
  rolledBackLabel: string; removedCount: number;
};

export const TAG_PAGE_SIZE = 50;
export const TAG_JOURNAL_SIZE = 20;
export const TAG_LIMIT = 200;

export function tagKey(row: TagSelection) {
  return JSON.stringify([row.entityKind, row.entityId, row.measureId]);
}

export function isTagKind(kind: unknown): kind is TagKind {
  return TAG_KINDS.some(value => value === kind);
}

export function tagSelections(input: unknown): TagSelection[] {
  if (!Array.isArray(input) || !input.length || input.length > TAG_LIMIT) {
    throw new Error(`Выберите от 1 до ${TAG_LIMIT} предложений`);
  }
  const rows = input.map(raw => {
    const { entityKind, entityId, measureId } = coverageFilter(raw);
    if (!isTagKind(entityKind) || !entityId || !measureId) throw new Error("Проверьте выбранные предложения");
    return { entityKind, entityId, measureId };
  });
  return [...new Map(rows.map(row => [tagKey(row), row])).values()];
}

export function tagPage(value: unknown) {
  if (value === undefined) return 0;
  if (typeof value !== "number" || !Number.isInteger(value) || value < 0 || value > 100000) throw new Error("Проверьте номер страницы");
  return value;
}
