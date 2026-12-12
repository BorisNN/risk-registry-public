/**
 * RR-152: журнал изменений прав, ключей API и событий входа в audit_events.
 *
 * Запись идёт в той же транзакции, что и изменение права: если журнал не записался,
 * изменение откатывается. Секрет ключа API и его префикс в журнал не попадают —
 * только id, название, область и владелец.
 */
import type { Sql } from "@/lib/db";

export type AccessActor = { id: string; label: string };

export type AccessAuditEntity = "access_admin" | "access_role" | "access_expert" | "access_grant" | "api_key" | "auth" | "access_revoke";

const MAX_VALUE = 4000;

function json(value: unknown): string | null {
  if (value === undefined || value === null) return null;
  const text = JSON.stringify(value);
  return text.length > MAX_VALUE ? JSON.stringify({ truncated: true }) : text;
}

export async function writeAccessAudit(
  sql: Sql,
  actor: AccessActor,
  event: { entity: AccessAuditEntity; entityId: string; action: string; summary: string; before?: unknown; after?: unknown },
): Promise<void> {
  await sql`
    insert into audit_events (entity, entity_id, action, summary, actor_id, actor_label, before_value, after_value)
    values (${event.entity}, ${event.entityId.slice(0, 200)}, ${event.action}, ${event.summary.slice(0, 1000)},
            ${actor.id}, ${actor.label}, ${json(event.before)}::jsonb, ${json(event.after)}::jsonb)
  `;
}

export async function actorLabel(sql: Sql, userId: string): Promise<AccessActor> {
  const [row] = await sql<{ name: string | null; email: string | null }>`select name, email from "user" where id = ${userId} limit 1`;
  return { id: userId, label: row?.name || row?.email || userId };
}
