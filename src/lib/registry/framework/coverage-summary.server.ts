import { getSql } from "@/lib/db";
import { canAccessAuditPlan } from "@/lib/registry/access";
import { exchangeError } from "@/lib/registry/exchange-error";
import { requireCatalogAccess } from "./catalog.server";
import { visibleKinds } from "./coverage.server";
import { coverageSummary, criticalCoverageGaps } from "./coverage-summary-data";
import { summaryFilter, type SummaryData } from "./coverage-summary";

export async function fetchCoverageSummary(userId: string, input: unknown) {
  const access = await requireCatalogAccess(userId);
  let filter;
  try { filter = summaryFilter(input); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
  const kinds = visibleKinds(access);
  const mode: SummaryData["scope"] = access.isAdmin || access.role === "sur" || access.role === "sur_head"
    ? "registry" : access.role === "owner" ? "owner" : "read-only";
  return coverageSummary(await getSql(), filter, {
    kinds: mode === "owner" ? kinds.filter(kind => kind === "process" || kind === "risk") : kinds,
    mode, ownerId: mode === "owner" ? userId : null, processFilters: kinds.includes("process"),
  });
}

export async function fetchCriticalCoverageGaps(userId: string) {
  const access = await requireCatalogAccess(userId);
  if ((!access.isAdmin && access.role !== "sur" && access.role !== "sur_head") ||
      !canAccessAuditPlan(access, "view.plan") || (!access.isAdmin && (!access.allows["view.processes"] || !access.allows["view.risks"]))) {
    throw exchangeError(403, "Пробелы покрытия доступны СУРиВК и администратору");
  }
  return criticalCoverageGaps(await getSql());
}
