import { readBoundedBody } from "@/lib/registry/http-body.server";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { getSessionUser } from "@/lib/auth/verify.server";
import { exchangeError, responseFor } from "@/lib/registry/exchange-error";
import { FRAMEWORKS, isFrameworkCode } from "./catalog";
import { fetchMeasures, putMeasure, requireCatalogAccess } from "./catalog.server";

export async function frameworkHttp(request: Request, code?: string): Promise<Response> {
  try {
    assertSameSiteRequest();
    const user = await getSessionUser();
    if (!user) return Response.json({ error: "Войдите в систему" }, { status: 401 });
    if (request.method === "GET") {
      if (code === undefined) {
        await requireCatalogAccess(user.id);
        return Response.json(Object.entries(FRAMEWORKS).map(([code, { title, source }]) => ({ code, title, source })));
      }
      return Response.json(await fetchMeasures(user.id, code));
    }
    if (request.method !== "PUT") return Response.json({ error: "Метод не поддерживается" }, { status: 405 });
    if (!isFrameworkCode(code)) throw exchangeError(404, "Документ не найден");
    const body = await readBoundedBody(request, 16_000);
    let input;
    try { input = JSON.parse(body); }
    catch { throw exchangeError(400, "Тело запроса должно быть JSON"); }
    return Response.json(await putMeasure(user.id, { ...input, frameworkCode: code }));
  } catch (error) {
    if (error instanceof CrossSiteRequestError) return Response.json({ error: "Запрос с другого сайта запрещён" }, { status: 403 });
    const { message, status } = responseFor(error);
    return Response.json({ error: message }, { status });
  }
}
