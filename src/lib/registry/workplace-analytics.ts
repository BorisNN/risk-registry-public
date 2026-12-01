import { gradeOf, stepName, stepOf, type Grade } from "./effect.ts";

type Risk = { id: string; levelBefore: string; levelAfter: string };
type ControlLink = { id: string; riskId: string; surResult: string; auditResult: string };
type Change = "lower" | "same" | "higher" | "unknown";

export function summarizeWorkplace(risks: Risk[], controlLinks: ControlLink[] | null) {
  const levels = [3, 2, 1, 0].map((step) => ({ level: stepName(step), count: 0 }));
  const unassessed = { level: "Не оценено", count: 0 };
  const change: Record<Change, number> = { lower: 0, same: 0, higher: 0, unknown: 0 };
  const countedRisks = new Set<string>();
  for (const risk of risks) {
    if (countedRisks.has(risk.id)) continue;
    countedRisks.add(risk.id);
    const before = stepOf(risk.levelBefore);
    const after = stepOf(risk.levelAfter);
    const level = after < 0 ? unassessed : levels[3 - after];
    level.count++;
    const direction = before < 0 || after < 0 ? "unknown" : after < before ? "lower" : after > before ? "higher" : "same";
    change[direction]++;
  }

  const controlCounts: Record<Grade, number> = { works: 0, partial: 0, failed: 0, none: 0 };
  const controls = new Map<string, Grade>();
  const affectedRisks = new Set<string>();
  for (const link of controlLinks ?? []) {
    if (!countedRisks.has(link.riskId)) continue;
    let grade: Grade = "none";
    const results = [gradeOf(link.surResult), gradeOf(link.auditResult)];
    if (results.includes("failed")) grade = "failed";
    else if (results.includes("partial")) grade = "partial";
    else if (results.includes("works")) grade = "works";
    controls.set(link.id, grade);
    if (grade === "failed") affectedRisks.add(link.riskId);
  }
  for (const grade of controls.values()) controlCounts[grade]++;

  return {
    residual: [...levels, unassessed],
    riskCount: countedRisks.size,
    change,
    controls: controlLinks === null ? null : {
      counts: controlCounts,
      total: controls.size,
      risksWithFailedControls: affectedRisks.size,
    },
  };
}
