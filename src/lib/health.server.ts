import { getSql } from "./db";
import { pendingMigrations } from "../../scripts/migration-plan.mjs";

const expected = Object.keys(import.meta.glob("/migrations/*.sql"));

export async function health() {
  let ready = false;
  try {
    const sql = await getSql();
    const applied = await sql<{ name: string }>`select name from _migrations`;
    ready =
      expected.length > 0 &&
      pendingMigrations(
        expected,
        applied.map((row) => row.name),
      ).length === 0;
  } catch {
    // Клиенту достаточно состояния, подробности SQL остаются в журнале.
  }
  return Response.json(
    { status: ready ? "ok" : "unavailable" },
    {
      status: ready ? 200 : 503,
      headers: { "cache-control": "no-store" },
    },
  );
}
