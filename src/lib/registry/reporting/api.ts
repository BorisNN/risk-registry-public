import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { ConfirmInput, OverrideInput, ReportInput } from "./report-model";
import type { ReportFormat } from "./report-export";
import type { StressInput } from "./stress-model";

export const getStress = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./reporting.server")).readStress(context.userId));
export const putStress = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: StressInput | { id: number; archive: true }) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).writeStress(context.userId, data));
export const putStressRun = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: unknown) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).writeStressRun(context.userId, data));
export const putStressProtocol = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: unknown) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).writeStressProtocol(context.userId, data));
export const putStressFinding = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: unknown) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).writeStressFinding(context.userId, data));
export const getStressProtocolPdf = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: number) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).downloadStressProtocol(context.userId, data));
export const getStressExport = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./reporting.server")).downloadStress(context.userId));

export const getReportPacks = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./reporting.server")).readPacks(context.userId));
export const getReportPack = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: number) => data).handler(async ({ context, data }) => (await import("./reporting.server")).readPack(context.userId, data));
export const putReportPack = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: ReportInput) => data).handler(async ({ context, data }) => (await import("./reporting.server")).writePack(context.userId, data));
export const actReportPack = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { id: number; action: string; comment?: string }) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).changePack(context.userId, data));
export const getReportExport = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: { id: number; format: ReportFormat }) => data)
  .handler(async ({ context, data }) => (await import("./reporting.server")).downloadPack(context.userId, data));

export const putReportCell = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: OverrideInput) => data).handler(async ({ context, data }) => (await import("./reporting.server")).changeReportCell(context.userId, data));
export const getOwnerReportRows = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: number | undefined) => data).handler(async ({ context, data }) => (await import("./reporting.server")).readOwnerReportRows(context.userId, data));
export const putOwnerReportConfirmation = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: ConfirmInput) => data).handler(async ({ context, data }) => (await import("./reporting.server")).saveOwnerReportConfirmation(context.userId, data));
