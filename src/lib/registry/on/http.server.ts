import { readBoundedBody } from "@/lib/registry/http-body.server";
import { changeLevels, downloadLevel, readLevels } from "../levels/levels.server";
import { readOnJournal } from "./journal.server";
import { readOwnerInbox, readOwnerRecommendations, writeOwnerRecommendation } from "../owner/owner.server";
import { changeReportCell, readOwnerReportRows, saveOwnerReportConfirmation, changePack, downloadPack, downloadStress, readPack, readPacks, readStress, writePack, writeStress } from "../reporting/reporting.server";
import { changeContinuity, readContinuity, readExercises, writeContinuity, writeExercise } from "../continuity/continuity.server";
import { changeAppetite, readAppetite, readAppetiteSignals, readKriFactCard, resolveAppetiteSignal, writeAppetite, writeAppetiteLimit, writeKriFact } from "../appetite/appetite.server";
import { actBia, actThreshold, readBia, readMetrics, readThresholds, writeBia, writeThreshold } from "./resilience.server";
import { readEventOptions, readEvents, writeEvent } from "./events.server";
import { readOnAssets, readOnClouds, readOnContacts, writeOnAsset, writeOnInfrastructure } from "./infra.server";
import { assertSameSiteRequest, CrossSiteRequestError } from "@/lib/auth/isolation.server";
import { getSessionUser } from "@/lib/auth/verify.server";
import { exchangeError, responseFor } from "@/lib/registry/exchange-error";
import { readItSegments, readTechCatalog, readTechLink, readTechProfiles, writeItSegments, writeTechCode, writeTechLink, writeTechProfile, writeTechSegment } from "./tech.server";

export async function onHttp(request: Request, resource: string): Promise<Response> {
  try {
    assertSameSiteRequest();
    const user = await getSessionUser();
    if (!user) return Response.json({ error: "Войдите в систему" }, { status: 401 });
    const id = user.id;
    if (request.method === "GET") {
      const p = new URL(request.url).searchParams;
      switch (resource) {
        case "levels": return Response.json(await readLevels(id));
        case "level-export": return Response.json(await downloadLevel(id, Number(p.get("id")), p.get("format")));
        case "journal": return Response.json(await readOnJournal(id, p.get("filter") ?? undefined, p.has("before") ? Number(p.get("before")) : null));
        case "stress": return Response.json(await readStress(id));
        case "stress-export": return Response.json(await downloadStress(id));
        case "owner-inbox": return Response.json(await readOwnerInbox(id));
        case "owner-recommendations": return Response.json(await readOwnerRecommendations(id, p.get("id") ?? undefined));
        case "owner-report-rows": return Response.json(await readOwnerReportRows(id, p.has("id") ? Number(p.get("id")) : undefined));
        case "report-packs": return Response.json(p.has("id") ? await readPack(id, Number(p.get("id"))) : await readPacks(id));
        case "report-export": return Response.json(await downloadPack(id, { id: Number(p.get("id")), format: p.get("format") }));
        case "continuity": return Response.json(await readContinuity(id));
        case "exercises": return Response.json(await readExercises(id, p.has("lineId") ? Number(p.get("lineId")) : undefined));
        case "appetite": return Response.json(await readAppetite(id));
        case "appetite-signals": return Response.json(await readAppetiteSignals(id, p.get("history") === "true"));
        case "kri-facts": return Response.json(await readKriFactCard(id, p.get("id")));
        case "bia": return Response.json(await readBia(id));
        case "thresholds": return Response.json(await readThresholds(id));
        case "metrics": return Response.json(await readMetrics(id, { asOf: p.get("asOf") ?? undefined, period: p.get("period") ?? undefined }));
        case "events": return Response.json(await readEvents(id));
        case "event-options": return Response.json(await readEventOptions(id));
        case "assets": return Response.json(await readOnAssets(id));
        case "contacts": return Response.json(await readOnContacts(id));
        case "clouds": return Response.json(await readOnClouds(id));
        case "catalog": return Response.json(await readTechCatalog(id));
        case "profiles": return Response.json(await readTechProfiles(id, p.has("year") || p.has("quarter")
          ? { year: Number(p.get("year")), quarter: Number(p.get("quarter")) } : undefined));
        case "process-link": return Response.json(await readTechLink(id, { kind: p.get("kind"), id: p.get("id") }));
        case "it-segments": return Response.json(await readItSegments(id, p.get("id")));
        default: throw exchangeError(404, "Раздел API не найден");
      }
    }
    if (request.method !== "PUT") throw exchangeError(405, "Метод не поддерживается");
    const raw = await readBoundedBody(request, resource === "levels" ? 160_000 : 20_000);
    let body: unknown;
    try { body = JSON.parse(raw); }
    catch { throw exchangeError(400, "Тело запроса должно быть JSON"); }
    switch (resource) {
      case "levels": return Response.json(await changeLevels(id, body));
      case "stress": return Response.json(await writeStress(id, body));
      case "report-packs": return Response.json(await writePack(id, body));
      case "report-cell": return Response.json(await changeReportCell(id, body));
      case "owner-recommendations": return Response.json(await writeOwnerRecommendation(id, body));
      case "owner-report-rows": return Response.json(await saveOwnerReportConfirmation(id, body));
      case "report-transition": return Response.json(await changePack(id, body));
      case "continuity": return Response.json(await writeContinuity(id, body));
      case "continuity-transition": return Response.json(await changeContinuity(id, body));
      case "exercises": return Response.json(await writeExercise(id, body));
      case "appetite": return Response.json(await writeAppetite(id, body));
      case "appetite-transition": return Response.json(await changeAppetite(id, body));
      case "appetite-limits": return Response.json(await writeAppetiteLimit(id, body));
      case "appetite-signals": return Response.json(await resolveAppetiteSignal(id, body));
      case "kri-facts": return Response.json(await writeKriFact(id, body));
      case "bia": return Response.json(await writeBia(id, body));
      case "bia-transition": return Response.json(await actBia(id, body));
      case "thresholds": return Response.json(await writeThreshold(id, body));
      case "threshold-transition": return Response.json(await actThreshold(id, body));
      case "events": return Response.json(await writeEvent(id, body));
      case "assets": return Response.json(await writeOnAsset(id, body));
      case "contacts": return Response.json(await writeOnInfrastructure(id, "contact", body));
      case "clouds": return Response.json(await writeOnInfrastructure(id, "cloud", body));
      case "codes": return Response.json(await writeTechCode(id, body));
      case "segments": return Response.json(await writeTechSegment(id, body));
      case "profiles": return Response.json(await writeTechProfile(id, body));
      case "process-link": return Response.json(await writeTechLink(id, body));
      case "it-segments": return Response.json(await writeItSegments(id, body));
      default: throw exchangeError(404, "Раздел API не найден");
    }
  } catch (error) {
    if (error instanceof CrossSiteRequestError) return Response.json({ error: "Запрос с другого сайта запрещён" }, { status: 403 });
    const { message, status } = responseFor(error);
    return Response.json({ error: message }, { status });
  }
}
