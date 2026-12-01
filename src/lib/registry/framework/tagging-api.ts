import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";
import type { TagKind, TagSelection } from "./tagging";

export const getTagPreview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { kind?: TagKind; page: number }) => data)
  .handler(async ({ context, data }) => (await import("./tagging.server")).fetchTagPreview(context.userId, data));

export const getTagJournal = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((page: number) => page)
  .handler(async ({ context, data }) => (await import("./tagging.server")).fetchTagJournal(context.userId, data));

export const applyFrameworkTags = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: TagSelection[]) => data)
  .handler(async ({ context, data }) => (await import("./tagging.server")).applyTagSelection(context.userId, data));

export const rollbackFrameworkTags = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: number) => id)
  .handler(async ({ context, data }) => (await import("./tagging.server")).rollbackTagBatch(context.userId, data));
