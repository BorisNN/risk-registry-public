import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { ProfileInput, Quarter, TechCode, TechSegment, TechTarget } from "./tech";

export const getTechCatalog = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./tech.server")).readTechCatalog(context.userId));
export const getTechProfiles = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: Quarter | undefined) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).readTechProfiles(context.userId, data));
export const getTechLink = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: TechTarget) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).readTechLink(context.userId, data));
export const getItSegments = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: string) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).readItSegments(context.userId, data));

export const saveTechProfile = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: ProfileInput) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).writeTechProfile(context.userId, data));
export const saveTechCode = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: Omit<TechCode, "family"> & { create: boolean }) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).writeTechCode(context.userId, data));
export const saveTechSegment = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: TechSegment) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).writeTechSegment(context.userId, data));
export const saveTechLink = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: TechTarget & { code: string | null; incidentOwnerId?: string | null }) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).writeTechLink(context.userId, data));
export const saveProcessTechExtras = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { processId: string; extras: string[] }) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).writeProcessExtras(context.userId, data));
export const getProcessDependencies = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: string) => data)
  .handler(async ({ context, data }) => (await import("./process-deps.server")).readProcessDependencies(context.userId, data));
export const saveProcessDependency = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { processId: string; dependsOnId: string; note?: string; remove?: boolean }) => data)
  .handler(async ({ context, data }) => (await import("./process-deps.server")).writeProcessDependency(context.userId, data));
export const saveItSegments = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: { id: string; codes: string[] }) => data)
  .handler(async ({ context, data }) => (await import("./tech.server")).writeItSegments(context.userId, data));
