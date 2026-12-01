import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { FactInput, LimitInput, VersionInput } from "./model";

export const getAppetite = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./appetite.server")).readAppetite(context.userId));
export const putAppetite = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: VersionInput) => data).handler(async ({ context, data }) => (await import("./appetite.server")).writeAppetite(context.userId, data));
export const actAppetite = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { id: number; action: string; comment?: string }) => data)
  .handler(async ({ context, data }) => (await import("./appetite.server")).changeAppetite(context.userId, data));
export const putAppetiteLimit = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { versionId: number; limit: LimitInput } | { versionId: number; removeId: number }) => data)
  .handler(async ({ context, data }) => (await import("./appetite.server")).writeAppetiteLimit(context.userId, data));
export const getKriFactCard = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: string) => data).handler(async ({ context, data }) => (await import("./appetite.server")).readKriFactCard(context.userId, data));
export const putKriFact = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: FactInput) => data).handler(async ({ context, data }) => (await import("./appetite.server")).writeKriFact(context.userId, data));
export const getAppetiteSignals = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: boolean) => data).handler(async ({ context, data }) => (await import("./appetite.server")).readAppetiteSignals(context.userId, data === true));
export const closeSignal = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { id: number; note: string }) => data)
  .handler(async ({ context, data }) => (await import("./appetite.server")).resolveAppetiteSignal(context.userId, data));
