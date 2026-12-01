import { readBoundedBody } from "@/lib/registry/http-body.server";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { getSessionUser } from "@/lib/auth/verify.server";
import { exchangeError, responseFor } from "@/lib/registry/exchange-error";
import { changeCoverage, fetchCoverage } from "./coverage.server";

export async function coverageHttp(request: Request): Promise<Response> {
  try {
    assertSameSiteRequest();
    const user = await getSessionUser();
    if (!user) return Response.json({ error: "Войдите в систему" }, { status: 401 });
    if (request.method === "GET") {
      const params = new URL(request.url).searchParams;
      return Response.json(await fetchCoverage(user.id, {
        entityKind: params.get("entity_kind") ?? undefined,
        entityId: params.get("entity_id") ?? undefined,
        framework: params.get("framework") ?? undefined,
        status: params.get("status") ?? undefined,
        measureId: params.has("measure_id") ? Number(params.get("measure_id")) : undefined,
      }));
    }
    const action = { POST: "add", PATCH: "update", DELETE: "remove" }[request.method];
    if (action !== "add" && action !== "update" && action !== "remove") {
      return Response.json({ error: "Метод не поддерживается" }, { status: 405 });
    }
    const raw = await readBoundedBody(request, 16_000);
    let body;
    try { body = JSON.parse(raw); }
    catch { throw exchangeError(400, "Тело запроса должно быть JSON"); }
    const result = await changeCoverage(user.id, action, body);
    return Response.json(result, { status: action === "add" ? 201 : 200 });
  } catch (error) {
    if (error instanceof CrossSiteRequestError) return Response.json({ error: "Запрос с другого сайта запрещён" }, { status: 403 });
    const { message, status } = responseFor(error);
    return Response.json({ error: message }, { status });
  }
}
