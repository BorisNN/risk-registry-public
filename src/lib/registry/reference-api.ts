import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";
import { REFERENCE_GROUPS, type ReferenceFilter, type ReferenceInput } from "./reference";

const kinds = z.enum(REFERENCE_GROUPS.map(group => group.kind));
const row = z.object({
  kind: kinds, id: z.string().regex(/^(?:[0-9]{1,10}|EMP-[A-Za-z0-9-]{1,50})$/).optional(), version: z.number().int().positive().optional(),
  name: z.string().max(300).optional(), parent: z.string().max(100).optional(), active: z.boolean().optional(),
  employee: z.object({ email: z.string().max(200).optional(), title: z.string().max(200).optional() }).optional(),
});

export const getReferenceRows = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./reference-workbook.server")).getReferenceWorkspace(context.userId));

export const saveReferenceRows = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ReferenceInput[]) => row.array().min(1).max(5000).parse(data))
  .handler(async ({ context, data }) => (await import("./store")).editReferenceRows(context.userId, data, "table"));

export const exportReferences = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { filter: ReferenceFilter; template: boolean }) => z.object({
    filter: z.object({
      kind: kinds.optional(), status: z.enum(["active", "inactive", "all"]).optional(),
      query: z.string().max(200).optional(),
    }),
    template: z.boolean(),
  }).parse(data))
  .handler(async ({ context, data }) => (await import("./reference-workbook.server")).createReferenceWorkbook(context.userId, data.filter, data.template));

export const previewOrImportReferences = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { content: string; confirmation?: string; legacy?: boolean }) => z.object({
    content: z.string().max(4_000_000), confirmation: z.string().length(64).optional(), legacy: z.boolean().optional(),
  }).parse(data))
  .handler(async ({ context, data }) => (await import("./reference-workbook.server")).importReferenceWorkbook(context.userId, data.content, data.confirmation, data.legacy));
