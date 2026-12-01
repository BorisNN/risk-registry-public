export const CONTINUITY_KIND_LABEL = {
  BCP: "План непрерывности (BCP / ОНиВД)",
  DR: "План восстановления ИТ (DR)",
} as const;

const BCP_ALIASES = new Set(["bcp", "onivd", "онивд", "план непрерывности", "план онивд"]);

/** BCP и ОНиВД — один канонический вид. DR остаётся связанным планом восстановления ИТ. */
export function canonicalPlanKind(raw: unknown): "BCP" | "DR" {
  const value = String(raw ?? "").trim();
  const folded = value.toLowerCase().replace(/ё/g, "е");
  if (value === "DR" || folded === "dr") return "DR";
  if (value === "BCP" || value === "ONIVD" || BCP_ALIASES.has(folded)) return "BCP";
  throw new Error("Выберите тип плана");
}
