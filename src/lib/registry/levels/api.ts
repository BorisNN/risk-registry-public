import { createServerFn } from "@tanstack/react-start";
import { authMiddleware } from "@/lib/auth/middleware";

export const getLevels = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./levels.server")).readLevels(context.userId));

export const putLevelAction = createServerFn({ method: "POST" }).middleware([authMiddleware])
  .validator((data: string) => {
    if (typeof data !== "string" || data.length > 160000) throw new Error("Проверьте размер запроса");
    return data;
  })
  .handler(async ({ context, data }) => {
    const result = await (await import("./levels.server")).changeLevels(context.userId, JSON.parse(data));
    return JSON.stringify(result);
  });

export const getLevelExport = createServerFn({ method: "GET" }).middleware([authMiddleware])
  .validator((data: { id: number; format: "html" | "docx" }) => data)
  .handler(async ({ context, data }) => (await import("./levels.server")).downloadLevel(context.userId, data.id, data.format));
