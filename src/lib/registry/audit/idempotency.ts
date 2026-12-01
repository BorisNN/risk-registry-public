/**
 * Ключ запроса на создание проверки. Форма создаёт ключ один раз; повторная отправка
 * (двойное нажатие, повтор после обрыва сети) возвращает уже созданную проверку, а не вторую.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import type { Sql } from "./programs.ts";

export function requestKeyOf(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const key = value.trim();
  return /^[A-Za-z0-9_-]{8,80}$/.test(key) ? key : null;
}

export async function auditByRequest(sql: Sql, actorId: string, key: string | null): Promise<{ id: string } | null> {
  if (!key) return null;
  return (await sql<{ id: string }>`
    select id from audit_plans where created_by = ${actorId} and request_key = ${key} limit 1
  `)[0] ?? null;
}
