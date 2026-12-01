import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { EventInput, EventWorkbookInput } from "./events";

export const getOnEvents = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./events.server")).readEvents(context.userId));
export const getOnEventOptions = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./events.server")).readEventOptions(context.userId));
export const saveOnEvent = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: EventInput) => data)
  .handler(async ({ context, data }) => (await import("./events.server")).writeEvent(context.userId, data));
export const downloadOnEventTemplate = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./events.server")).eventTemplate(context.userId));
export const uploadOnEvents = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: EventWorkbookInput) => data)
  .handler(async ({ context, data }) => (await import("./events.server")).importEvents(context.userId, data));
