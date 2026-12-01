export type RecoveryStep = {
  id: string;
  title: string;
  after: string[];
  parallelGroup: string;
  minutes: number | null;
  resource: string;
};

export type RecoveryOutlook = {
  possible: boolean;
  minutes: number | null;
  path: string[];
  reason: string;
  conflicts: string[];
};

export function parseRecoverySteps(raw: unknown): RecoveryStep[] {
  if (!Array.isArray(raw) || raw.length > 40) throw new Error("Проверьте последовательность. Допустимо до 40 шагов.");
  return raw.map((item, index) => {
    const row = (item ?? {}) as Partial<RecoveryStep> & { minutes?: unknown };
    const title = String(row.title ?? "").trim().slice(0, 300);
    if (!title) throw new Error("Укажите название шага восстановления");
    const rawMinutes = (row as { minutes?: unknown }).minutes;
    const minutes = rawMinutes == null || rawMinutes === "" ? null : Number(rawMinutes);
    if (minutes != null && (!Number.isInteger(minutes) || minutes < 0 || minutes > 527040)) {
      throw new Error("Длительность шага укажите в минутах или оставьте пустой");
    }
    const after = Array.isArray(row.after) ? row.after.map((id) => String(id).slice(0, 40)).filter(Boolean).slice(0, 10) : [];
    return {
      id: String(row.id || `S${index + 1}`).slice(0, 40),
      title,
      after,
      parallelGroup: String(row.parallelGroup ?? "").slice(0, 40),
      minutes,
      resource: String(row.resource ?? "").trim().slice(0, 200),
    };
  });
}

function ancestorsOf(steps: Map<string, RecoveryStep>, id: string, stack: string[]): Set<string> | null {
  if (stack.includes(id)) return null;
  const step = steps.get(id);
  const found = new Set<string>();
  if (!step) return found;
  for (const prev of step.after) {
    const nested = ancestorsOf(steps, prev, [...stack, id]);
    if (!nested) return null;
    found.add(prev);
    for (const item of nested) found.add(item);
  }
  return found;
}

/** Сумма самой длинной заданной цепочки. Локальные ЦВВ сюда не подставляются и не сводятся минимумом. */
export function recoveryOutlook(steps: RecoveryStep[]): RecoveryOutlook {
  const conflicts: string[] = [];
  if (!steps.length) {
    return { possible: false, minutes: null, path: [], reason: "Расчёт невозможен: последовательность восстановления не задана.", conflicts };
  }
  const byId = new Map(steps.map((step) => [step.id, step]));
  const ancestors = new Map<string, Set<string>>();
  for (const step of steps) {
    const chain = ancestorsOf(byId, step.id, []);
    if (!chain) {
      return { possible: false, minutes: null, path: [], reason: "Расчёт невозможен: в последовательности есть цикл.", conflicts };
    }
    ancestors.set(step.id, chain);
  }
  for (let i = 0; i < steps.length; i += 1) {
    for (let j = i + 1; j < steps.length; j += 1) {
      const left = steps[i];
      const right = steps[j];
      if (!left.resource || left.resource !== right.resource) continue;
      const ordered = ancestors.get(right.id)?.has(left.id) || ancestors.get(left.id)?.has(right.id);
      if (!ordered) conflicts.push(`Ресурс «${left.resource}» нужен шагам «${left.title}» и «${right.title}» без заданной очереди.`);
    }
  }
  if (steps.some((step) => step.minutes == null)) {
    return { possible: false, minutes: null, path: [], reason: "Расчёт невозможен: не у каждого шага своя длительность. Локальные ЦВВ не подставляются.", conflicts };
  }
  if (conflicts.length) {
    return { possible: false, minutes: null, path: [], reason: "Расчёт невозможен: общий ресурс не упорядочен. Минимум локальных сроков не подставляется.", conflicts };
  }
  const memo = new Map<string, { minutes: number; path: string[] }>();
  const best = (id: string): { minutes: number; path: string[] } => {
    const cached = memo.get(id);
    if (cached) return cached;
    const step = byId.get(id);
    if (!step) return { minutes: 0, path: [] };
    let top = { minutes: 0, path: [] as string[] };
    for (const prev of step.after) {
      if (!byId.has(prev)) continue;
      const item = best(prev);
      if (item.minutes > top.minutes) top = item;
    }
    const value = { minutes: top.minutes + (step.minutes ?? 0), path: [...top.path, step.title] };
    memo.set(id, value);
    return value;
  };
  let winner = { minutes: 0, path: [] as string[] };
  for (const step of steps) {
    const item = best(step.id);
    if (item.minutes >= winner.minutes) winner = item;
  }
  return {
    possible: true,
    minutes: winner.minutes,
    path: winner.path,
    reason: "Это сумма самой длинной заданной цепочки шагов. Не минимум и не максимум локальных ЦВВ.",
    conflicts,
  };
}
