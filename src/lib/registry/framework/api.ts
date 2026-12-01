import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { FilePayload } from "@/lib/registry/types";
import type { MeasureInput } from "./catalog";

export const getFrameworkMeasures = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./catalog.server")).fetchMeasures(context.userId));

export const saveFrameworkMeasure = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { measure: MeasureInput; createOnly: boolean }) => input)
  .handler(async ({ context, data }) => (await import("./catalog.server")).putMeasure(context.userId, data?.measure, data?.createOnly === true));

export const downloadFrameworkMeasures = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }): Promise<FilePayload> => (await import("./catalog.server")).exportMeasures(context.userId));

export const uploadFrameworkMeasures = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((input: { filename: string; contentBase64: string }) => input)
  .handler(async ({ context, data }) => (await import("./catalog.server")).importMeasures(context.userId, data));
