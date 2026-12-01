import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { RemediationInput } from "./model";

export const getOwnerInbox = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./owner.server")).readOwnerInbox(context.userId));
export const getOwnerRecommendations = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: string | undefined) => data).handler(async ({ context, data }) => (await import("./owner.server")).readOwnerRecommendations(context.userId, data));
export const putOwnerRecommendation = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: RemediationInput) => data).handler(async ({ context, data }) => (await import("./owner.server")).writeOwnerRecommendation(context.userId, data));
