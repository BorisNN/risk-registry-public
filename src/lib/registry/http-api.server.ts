import { readBoundedBody } from "@/lib/registry/http-body.server";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { UnauthorizedError, getSessionUser } from "@/lib/auth/verify.server";
import { resolveApiKey } from "@/lib/registry/api-keys.server";
import { exchangeError, responseFor } from "@/lib/registry/exchange-error";
import { fetchEffectiveAccess } from "@/lib/registry/store";
import { exportRegistry, importRegistry } from "@/lib/registry/snapshot";

type Caller = { userId: string; scope: "read" | "write"; byKey: boolean };

function cors(request: Request, response: Response): Response {
  const origin = request.headers.get("origin");
  if (!origin) return response;
  const headers = new Headers(response.headers);
  headers.set("Access-Control-Allow-Origin", origin);
  headers.set("Vary", "Origin");
  headers.set("Access-Control-Allow-Headers", "Authorization, Content-Type");
  headers.set("Access-Control-Allow-Methods", "GET, PUT, OPTIONS");
  headers.set("Access-Control-Max-Age", "600");
  return new Response(response.body, { status: response.status, headers });
}

function json(request: Request, body: unknown, status = 200): Response {
  return cors(request, Response.json(body, { status }));
}

function fail(request: Request, error: unknown): Response {
  if (error instanceof UnauthorizedError) return json(request, { error: "Нужна учётная запись или ключ API" }, 401);
  if (error instanceof CrossSiteRequestError) return json(request, { error: "Чужой сайт не может пользоваться сессией браузера" }, 403);
  const mapped = responseFor(error);
  return json(request, { error: mapped.message }, mapped.status);
}

/** Сессия браузера или ключ rk_. Ключ не проходит проверку чужого сайта: cookie у него нет. */
async function callerOf(request: Request): Promise<Caller> {
  const header = request.headers.get("authorization") ?? "";
  const bearer = /^bearer\s+/i.test(header) ? header.replace(/^bearer\s+/i, "").trim() : "";
  if (bearer.startsWith("rk_")) {
    const key = await resolveApiKey(bearer);
    if (!key) throw exchangeError(401, "Ключ не найден или отозван");
    return { userId: key.userId, scope: key.scope, byKey: true };
  }
  assertSameSiteRequest();
  const user = await getSessionUser(bearer || undefined);
  if (!user) throw new UnauthorizedError();
  return { userId: user.id, scope: "write", byKey: false };
}

export async function registryHttp(request: Request): Promise<Response> {
  try {
    if (request.method === "OPTIONS") return cors(request, new Response(null, { status: 204 }));
    if (request.method !== "GET" && request.method !== "PUT") {
      return json(request, { error: "Метод не поддерживается" }, 405);
    }
    const caller = await callerOf(request);
    const access = await fetchEffectiveAccess(caller.userId);
    const canRead = access.isAdmin || access.allows["view.exchange"];
    const canWrite = access.isAdmin || (access.allows["view.exchange"] && access.allows["act.edit"]);
    if (request.method === "GET") {
      if (!canRead || (caller.byKey && caller.scope !== "read" && caller.scope !== "write")) {
        return json(request, { error: "Для этой роли чтение реестра по API закрыто" }, 403);
      }
      return json(request, await exportRegistry());
    }
    if (!canWrite || (caller.byKey && caller.scope !== "write")) {
      return json(request, { error: "Для записи нужен ключ с правом записи или роль, которой можно менять реестр" }, 403);
    }
    const raw = await readBoundedBody(request, 2_000_000);
    let body: unknown;
    try {
      body = raw ? JSON.parse(raw) : {};
    } catch {
      throw exchangeError(400, "Тело не является JSON");
    }
    return json(request, await importRegistry(caller.userId, body, access.isAdmin));
  } catch (error) {
    return fail(request, error);
  }
}
