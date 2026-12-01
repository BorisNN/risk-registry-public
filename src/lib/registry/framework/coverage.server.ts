import { getSql } from "@/lib/db";
import { canAccessAuditPlan } from "@/lib/registry/access";
import { exchangeError } from "@/lib/registry/exchange-error";
import { fetchAccess } from "@/lib/registry/store";
import { requireCatalogAccess } from "./catalog.server";
import { coverageFilter, coverageInput, visibleKinds } from "./coverage";
import { createCoverage, listCoverage, removeCoverage, updateCoverage } from "./coverage-data";

export { visibleKinds };

function checked<T>(validate: () => T): T {
  try { return validate(); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
}

export async function fetchCoverage(userId: string, input: unknown) {
  const access = await requireCatalogAccess(userId);
  const filter = checked(() => coverageFilter(input));
  return listCoverage(await getSql(), filter, visibleKinds(access), !access.isAdmin && access.role === "owner" ? userId : null);
}

export async function requireCoverageEditor(userId: string) {
  const access = await requireCatalogAccess(userId);
  if (!access.isAdmin && !((access.role === "sur" || access.role === "sur_head") && access.allows["act.framework"])) {
    throw exchangeError(403, "Покрытие стандартов ведут СУРиВК и администратор");
  }
  return access;
}

export async function changeCoverage(userId: string, action: "add" | "update" | "remove", input: unknown) {
  const access = await requireCoverageEditor(userId);
  const raw = (input ?? {}) as { id?: number };
  const target = checked(() => action === "remove" ? coverageFilter(input) : coverageInput(input));
  if (!target.entityKind || !target.entityId) throw exchangeError(400, "Укажите тип и номер карточки");
  const { entityKind, entityId } = target;
  if (!visibleKinds(access).includes(entityKind) ||
      (entityKind === "plan_line" && !canAccessAuditPlan(access, "act.plan"))) {
    throw exchangeError(403, "Для вашей роли карточка недоступна");
  }
  const id = raw.id ?? 0;
  if (action !== "add" && (!Number.isInteger(id) || id < 1 || id > 2147483647)) {
    throw exchangeError(400, "Укажите номер связи");
  }
  const sql = await getSql();
  const actor = { id: userId, label: access.label };
  return sql.transaction(async tx => {
    if (action === "remove") {
      if (!await removeCoverage(tx, actor, id, { entityKind, entityId })) {
        throw exchangeError(404, "Связь не найдена");
      }
      return { id };
    }
    const measure = target as ReturnType<typeof coverageInput>;
    const result = action === "add" ? await createCoverage(tx, actor, measure) : await updateCoverage(tx, actor, id, measure);
    if (!result) throw exchangeError(action === "add" ? 409 : 404, action === "add"
      ? "Связь уже есть либо карточка или мера недоступна" : "Связь не найдена или карточка недоступна");
    return result;
  });
}
