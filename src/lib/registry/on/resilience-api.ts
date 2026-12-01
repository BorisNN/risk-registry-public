import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { BiaInput, ThresholdInput, Transition } from "./resilience";

export const getBia = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./resilience.server")).readBia(context.userId));
export const getProcessBia = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: string) => data).handler(async ({ context, data }) => (await import("./resilience.server")).readProcessBia(context.userId, data));
export const putBia = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: BiaInput) => data).handler(async ({ context, data }) => (await import("./resilience.server")).writeBia(context.userId, data));
export const changeBia = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: Transition) => data).handler(async ({ context, data }) => (await import("./resilience.server")).actBia(context.userId, data));

export const getThresholds = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./resilience.server")).readThresholds(context.userId));
export const putThreshold = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: ThresholdInput) => data).handler(async ({ context, data }) => (await import("./resilience.server")).writeThreshold(context.userId, data));
export const changeThreshold = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: Transition) => data).handler(async ({ context, data }) => (await import("./resilience.server")).actThreshold(context.userId, data));

export const getOnMetrics = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: { asOf?: string }) => data).handler(async ({ context, data }) => (await import("./resilience.server")).readMetrics(context.userId, data));

export const getOnJournal = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: { filter: string; before: number | null }) => data)
  .handler(async ({ context, data }) => {
    const page = await (await import("./journal.server")).readOnJournal(context.userId, data.filter, data.before);
    return { ...page, rows: page.rows.map(row => ({ ...row, detail: Object.keys(row.detail).length ? JSON.stringify(row.detail, null, 2) : "" })) };
  });
