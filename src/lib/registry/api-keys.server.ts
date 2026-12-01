import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { getSql } from "@/lib/db";

export type ApiKeyRow = {
  id: string;
  label: string;
  prefix: string;
  scope: "read" | "write";
  createdAt: string;
  lastUsedAt: string;
  revokedAt: string;
};

export type ResolvedKey = { id: string; userId: string; scope: "read" | "write" };

// Отметка последнего использования обновляется не чаще одного раза в пять минут.
const LAST_USED_INTERVAL = "5 minutes";

function hashToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

async function requireAdmin(userId: string): Promise<void> {
  const { fetchEffectiveAccess } = await import("./store");
  const access = await fetchEffectiveAccess(userId);
  if (!access.isAdmin) throw new Error("Ключи выпускает администратор");
}

export async function listApiKeys(userId: string): Promise<ApiKeyRow[]> {
  const { fetchEffectiveAccess } = await import("./store");
  const access = await fetchEffectiveAccess(userId);
  if (!access.isAdmin) return [];
  const sql = await getSql();
  return sql<ApiKeyRow>`
    select id, label, prefix, scope, created_at::text as "createdAt",
           coalesce(last_used_at::text, '') as "lastUsedAt",
           coalesce(revoked_at::text, '') as "revokedAt"
    from api_keys
    order by created_at desc
  `;
}

export async function createApiKey(
  userId: string,
  label: string,
  scope: string,
): Promise<{ id: string; prefix: string; token: string; scope: "read" | "write" }> {
  await requireAdmin(userId);
  const name = label.trim().slice(0, 120);
  if (name.length < 2) throw new Error("Назовите ключ, чтобы потом его узнать");
  const mode: "read" | "write" = scope === "write" ? "write" : "read";
  const token = `rk_${randomBytes(24).toString("base64url")}`;
  const prefix = token.slice(0, 10);
  const id = `KEY-${randomBytes(4).toString("hex")}`;
  const sql = await getSql();
  await sql`
    insert into api_keys (id, label, prefix, token_hash, scope, created_by)
    values (${id}, ${name}, ${prefix}, ${hashToken(token)}, ${mode}, ${userId})
  `;
  return { id, prefix, token, scope: mode };
}

export async function revokeApiKey(userId: string, id: string): Promise<void> {
  await requireAdmin(userId);
  const sql = await getSql();
  const rows = await sql<{ id: string }>`
    update api_keys set revoked_at = now()
    where id = ${id.slice(0, 40)} and revoked_at is null
    returning id
  `;
  if (!rows[0]) throw new Error("Ключ не найден или уже отозван");
}

export async function resolveApiKey(token: string): Promise<ResolvedKey | null> {
  if (!token.startsWith("rk_") || token.length < 20 || token.length > 80) return null;
  const sql = await getSql();
  const rows = await sql<{ id: string; userId: string; scope: string; tokenHash: string; touchDue: boolean }>`
    select id, created_by as "userId", scope, token_hash as "tokenHash",
           (last_used_at is null or last_used_at <= now() - ${LAST_USED_INTERVAL}::interval) as "touchDue"
    from api_keys
    where prefix = ${token.slice(0, 10)} and revoked_at is null
  `;
  const digest = Buffer.from(hashToken(token), "hex");
  for (const row of rows) {
    const stored = Buffer.from(row.tokenHash, "hex");
    if (stored.length === digest.length && timingSafeEqual(stored, digest)) {
      if (row.scope !== "read" && row.scope !== "write") return null;
      if (row.touchDue) {
        await sql`
          update api_keys set last_used_at = now()
          where id = ${row.id} and revoked_at is null
            and (last_used_at is null or last_used_at <= now() - ${LAST_USED_INTERVAL}::interval)
        `;
      }
      return { id: row.id, userId: row.userId, scope: row.scope };
    }
  }
  return null;
}
