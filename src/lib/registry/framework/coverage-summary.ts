import { coverageFilter, type CoverageKind, type CoverageReview, type CoverageStatus } from "./coverage.ts";
import type { FrameworkCode } from "./catalog.ts";

export type SummaryFilter = {
  framework?: FrameworkCode; status?: CoverageStatus; unit?: string; techProcessCode?: string;
  missingKind?: CoverageKind; page?: number;
};

export type SummaryRow = {
  frameworkCode: FrameworkCode; total: number; covered: number; partial: number; planned: number; "n/a": number; review: number;
};
export type CoverageGap = {
  measureId: number; frameworkCode: FrameworkCode; clauseCode: string; title: string; planned: number; "n/a": number;
};
export type MissingObject = { kind: CoverageKind; id: string; name: string; parentId: string | null; total: number };
export type OwnedCoverage = { frameworkCode: FrameworkCode; clauseCode: string; title: string; status: CoverageStatus; review: CoverageReview | null;
  kind: "process" | "risk"; id: string; name: string; measureId: number };

export type SummaryData = {
  rows: SummaryRow[]; missing: MissingObject[]; own: OwnedCoverage[];
  units: string[]; techProcessCodes: string[]; kinds: CoverageKind[];
  scope: "registry" | "read-only" | "owner";
};

export const MISSING_PAGE_SIZE = 25;

export function summaryFilter(input: unknown): SummaryFilter {
  const raw = (input ?? {}) as SummaryFilter;
  const { framework, status, entityKind } = coverageFilter({ framework: raw.framework, status: raw.status, entityKind: raw.missingKind });
  const clean = (value: unknown) => {
    if (value === undefined) return undefined;
    if (typeof value !== "string" || value.length > 200) throw new Error("Проверьте значение фильтра");
    return value.trim() || undefined;
  };
  if (raw.page !== undefined && (!Number.isSafeInteger(raw.page) || raw.page < 0 || raw.page > 10000)) throw new Error("Проверьте номер страницы");
  return { framework, status, missingKind: entityKind, unit: clean(raw.unit), techProcessCode: clean(raw.techProcessCode), page: raw.page };
}

export function coveragePercent(count: number, total: number) {
  return total ? Math.round(count * 1000 / total) / 10 : 0;
}
