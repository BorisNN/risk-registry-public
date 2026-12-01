const STEPS = ["Низкий", "Средний", "Высокий", "Критический"] as const;

export type Grade = "none" | "works" | "partial" | "failed";

export function stepOf(level: string): number {
  const value = level.toLowerCase();
  if (value.includes("крит")) return 3;
  if (value.includes("выс")) return 2;
  if (value.includes("сред")) return 1;
  if (value.includes("низ")) return 0;
  return -1;
}

export function stepName(index: number): string {
  const bounded = Math.max(0, Math.min(STEPS.length - 1, index));
  return STEPS[bounded] ?? "Средний";
}

/** Результативный снижает как заявлено, частичный — не больше чем на ступень, нерезультативный снижение отменяет. */
export function gradeOf(value: string): Grade {
  const text = value.trim().toLowerCase();
  if (!text) return "none";
  if (text.startsWith("нерез") || text.includes("неработ")) return "failed";
  if (text.startsWith("част")) return "partial";
  return text.startsWith("рез") ? "works" : "none";
}

export function effectiveAfter(before: string, claimed: string, marks: string[]): { level: string; note: string } {
  const from = stepOf(before);
  const base = from < 0 ? stepOf("Средний") : from;
  const wantRaw = stepOf(claimed);
  const want = wantRaw < 0 ? base : wantRaw;
  const grades = marks.map(gradeOf).filter((grade) => grade !== "none");
  if (grades.length === 0) {
    return { level: claimed || before || "Средний", note: "Оценки контролей нет: остаётся заявленный уровень." };
  }
  if (want >= base) return { level: stepName(want), note: "Заявленный уровень не ниже исходного." };
  if (!grades.includes("works") && !grades.includes("partial")) {
    return { level: stepName(base), note: "Снижение не принято: связанные контроли нерезультативны." };
  }
  if (!grades.includes("works")) {
    return {
      level: stepName(Math.max(want, base - 1)),
      note: "Частично результативный контроль снижает не больше чем на одну ступень.",
    };
  }
  return { level: stepName(want), note: "Есть результативный контроль: заявленное снижение принято." };
}
