import { Pool, types } from "pg";
import { journal } from "./request-context.server";

const shared = globalThis as typeof globalThis & { __registryPgPool?: Pool };

function integer(name: string, fallback: number, min: number) {
  const value = Number(process.env[name] ?? fallback);
  if (!Number.isSafeInteger(value) || value < min || value > 2147483647)
    throw new Error(`Некорректный параметр ${name}`);
  return value;
}

export function getPostgresPool(connectionString: string) {
  if (shared.__registryPgPool) return shared.__registryPgPool;
  types.setTypeParser(20, Number);
  types.setTypeParser(1082, (value) => value);
  types.setTypeParser(1186, (value) => value);
  shared.__registryPgPool = new Pool({
    connectionString,
    max: integer("PG_POOL_MAX", 10, 1),
    idleTimeoutMillis: integer("PG_IDLE_TIMEOUT_MS", 10000, 0),
    statement_timeout: integer("PG_STATEMENT_TIMEOUT_MS", 30000, 0),
    connectionTimeoutMillis: integer("PG_CONNECT_TIMEOUT_MS", 5000, 1),
  });
  shared.__registryPgPool.on("error", error => journal("error", 503, "idle_connection_error", error.message));
  return shared.__registryPgPool;
}
