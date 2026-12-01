import { getSql } from "@/lib/db";
import { appetiteAccess, canAccessAuditPlan, canReadOnJournal, consolidationAccess, continuityAccess, incidentEventAccess, resilienceAccess } from "@/lib/registry/access";
import { exchangeError } from "@/lib/registry/exchange-error";
import { fetchAccess } from "@/lib/registry/store";
import { coverageEntity, visibleKinds } from "../framework/coverage";
import { JOURNAL_FILTERS, readJournal, type JournalFilter } from "./journal-data";

export async function readOnJournal(userId: string, filter = "all", before: number | null = null) {
  const access = await fetchAccess(userId);
  if (!canReadOnJournal(access)) throw exchangeError(403, "Для вашей роли журнал ОН недоступен");
  if (!Object.hasOwn(JOURNAL_FILTERS, filter) || (before !== null && (!Number.isSafeInteger(before) || before < 1))) {
    throw exchangeError(400, "Проверьте фильтр журнала");
  }
  const coverageEntities = access.isAdmin || access.allows["view.framework"]
    ? ["framework", ...visibleKinds(access).map(coverageEntity)] : [];
  return readJournal(await getSql(), filter as JournalFilter, before, {
    plan: canAccessAuditPlan(access, "view.plan"),
    appetite: appetiteAccess(access).view,
    bia: resilienceAccess(access).view,
    continuity: continuityAccess(access).view,
    consolidation: consolidationAccess(access).view,
    incidents: incidentEventAccess(access).view,
    coverageEntities,
  });
}
