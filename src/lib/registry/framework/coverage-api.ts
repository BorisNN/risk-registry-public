import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { CoverageFilter, CoverageInput, CoverageTarget } from "./coverage";

export const getCoverage = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: CoverageFilter) => data)
  .handler(async ({ context, data }) => (await import("./coverage.server")).fetchCoverage(context.userId, data));

type CoverageChange =
  | { action: "add"; input: CoverageInput }
  | { action: "update"; input: CoverageInput & { id: number } }
  | { action: "remove"; input: CoverageTarget & { id: number } };

export const saveCoverage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: CoverageChange) => {
    if (!data || !["add", "update", "remove"].includes(data.action)) throw new Error("Неизвестное действие");
    return data;
  })
  .handler(async ({ context, data }) => (await import("./coverage.server")).changeCoverage(context.userId, data.action, data.input));

export const getCoverageSummary = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: import("./coverage-summary").SummaryFilter) => data)
  .handler(async ({ context, data }) => (await import("./coverage-summary.server")).fetchCoverageSummary(context.userId, data));

export const getCriticalCoverageGaps = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./coverage-summary.server")).fetchCriticalCoverageGaps(context.userId));
