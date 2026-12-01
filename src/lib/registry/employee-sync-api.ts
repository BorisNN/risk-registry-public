import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";

export const getEmployeeSyncSettings = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./employee-sync.server")).employeeSyncSettings(context.userId));

export const probeEmployeeSync = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./employee-sync.server")).probeEmployeeSource(context.userId));

export const previewEmployeeSync = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./employee-sync.server")).previewEmployeeSync(context.userId));

export const confirmEmployeeSync = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { fingerprint: string; matches: Record<string, string> }) => z.object({
    fingerprint: z.string().regex(/^[0-9a-f]{64}$/),
    matches: z.record(z.string().max(200), z.string().max(60)),
  }).parse(data))
  .handler(async ({ context, data }) => (await import("./employee-sync.server")).confirmEmployeeSync(context.userId, data.fingerprint, data.matches));
