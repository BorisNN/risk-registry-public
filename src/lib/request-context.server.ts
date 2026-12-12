import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";

interface RequestState {
  requestId: string;
  route: string;
  access: Map<string, Promise<unknown>>;
}

const state = globalThis as typeof globalThis & {
  __registryRequests?: AsyncLocalStorage<RequestState>;
};
const requests = (state.__registryRequests ??= new AsyncLocalStorage<RequestState>());

export function cachedAccess<T>(userId: string, load: () => Promise<T>): Promise<T> {
  const cache = requests.getStore()?.access;
  if (!cache) return load();
  const hit = cache.get(userId) as Promise<T> | undefined;
  if (hit) return hit;
  const value = load();
  cache.set(userId, value);
  return value;
}

export function journal(level: "info" | "error", status: number, event: string, detail?: string) {
  const context = requests.getStore();
  const requestId = context?.requestId ?? randomUUID();
  console[level](
    JSON.stringify({
      time: new Date().toISOString(),
      level,
      requestId,
      route: context?.route ?? null,
      status,
      event,
      detail,
    }),
  );
  return requestId;
}

export function databaseFailure(error: unknown) {
  const requestId = journal(
    "error",
    500,
    "database_error",
    error instanceof Error ? error.message : String(error),
  );
  return Object.assign(
    new Error(`Не удалось выполнить операцию с базой данных. Код запроса: ${requestId}`),
    { exchangeStatus: 500 },
  );
}

export function withRequest<T extends { response: Response }>(
  request: Request,
  next: () => T | Promise<T>,
) {
  const requestId = randomUUID();
  return requests.run(
    { requestId, route: new URL(request.url).pathname, access: new Map() },
    async () => {
      try {
        const result = await next();
        const response = new Response(result.response.body, result.response);
        response.headers.set("x-request-id", requestId);
        journal("info", response.status, "request");
        return { ...result, response };
      } catch (error) {
        const status = error instanceof Response ? error.status : 500;
        journal("error", status, "request_failed");
        throw error;
      }
    },
  );
}
