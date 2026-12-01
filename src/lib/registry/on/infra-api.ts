import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { AssetProfileInput, CloudInput, Endpoint } from "./infra";

type Archive = { id: number; archive: true };

export const getOnAssets = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./infra.server")).readOnAssets(context.userId));
export const saveOnAsset = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: AssetProfileInput) => data)
  .handler(async ({ context, data }) => (await import("./infra.server")).writeOnAsset(context.userId, data));
export const getOnContacts = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./infra.server")).readOnContacts(context.userId));
export const saveOnContact = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: Endpoint | Archive) => data)
  .handler(async ({ context, data }) => (await import("./infra.server")).writeOnInfrastructure(context.userId, "contact", data));
export const getOnClouds = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./infra.server")).readOnClouds(context.userId));
export const saveOnCloud = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: CloudInput | Archive) => data)
  .handler(async ({ context, data }) => (await import("./infra.server")).writeOnInfrastructure(context.userId, "cloud", data));
