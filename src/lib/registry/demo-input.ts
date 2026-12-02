import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { authMiddleware } from "@/lib/auth/middleware";

export const DEMO_RECORD_LIMIT = 50;
export const DEMO_RECORD_KINDS = ["process", "risk", "control", "kri", "incident"] as const;
type DemoRecordKind = (typeof DEMO_RECORD_KINDS)[number];

const startsWithFormula = /^[\s\p{Cf}]*[-=+@＝＋＠－]/u;
const plainText = z.string().trim().refine((value) => !startsWithFormula.test(value), {
  message: "Начните название и описание с обычного текста.",
});

const demoRecord = z.object({
  kind: z.enum(DEMO_RECORD_KINDS),
  name: plainText.pipe(z.string().min(1).max(120)),
  description: plainText.pipe(z.string().max(1000)),
});

export const getDemoInputLimits = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const { registryDemoEnabled, registryDemoUserId } = await import("@/lib/env.server");
    if (!registryDemoEnabled() || context.userId !== registryDemoUserId) return null;

    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const [status] = await sql<{ enabled: boolean }>`
      select has_schema_privilege(to_regnamespace('demo_input'), 'USAGE') is true as enabled
    `;
    if (!status.enabled) return null;

    const rows = await sql<{ kind: DemoRecordKind; used: number }>`
      select kind, used from demo_input.quota
    `;
    return Object.fromEntries(rows.map(({ kind, used }) => [kind, used])) as Partial<
      Record<DemoRecordKind, number>
    >;
  });

export const addDemoRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => demoRecord.parse(data))
  .handler(async ({ context, data }) => {
    const { registryDemoEnabled, registryDemoUserId } = await import("@/lib/env.server");
    if (!registryDemoEnabled() || context.userId !== registryDemoUserId) {
      throw new Error("Добавление пробных записей доступно только в демо.");
    }

    const { getSql } = await import("@/lib/db");
    const sql = await getSql();
    const [row] = await sql<{ id: string | null }>`
      select demo_input.create_record(${data.kind}, ${data.name}, ${data.description}) as id
    `;
    if (!row.id) throw new Error("Лимит пробных записей для этого раздела исчерпан.");
    return { id: row.id };
  });
