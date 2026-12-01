import { COMPANY_LEVEL_PROFILES, type Activity, type Calendar, type Cap, type CapSeed, type Evaluation, type Level, type LevelInput,
  type Pack, type Proposal, type ReportFlag, type ResultStatus, type Rule } from "./model.ts";

const rank: Record<Level, number> = { minimal: 1, standard: 2, enhanced: 3 };
export const higherLevel = (a: Level, b: Level) => rank[a] >= rank[b] ? a : b;
export const inInterval = (rule: Rule, asOf: string) => rule.effectiveFrom <= asOf && (!rule.effectiveTo || rule.effectiveTo >= asOf);
export const isProductive = (rule: Rule, asOf: string, verified: boolean) => verified && inInterval(rule, asOf)
  && (rule.legalStatus === "in_force" || rule.legalStatus === "published_future");
export const capKey = (item: Pick<Cap, "code" | "scope" | "unit" | "metric">) => JSON.stringify([item.code, item.scope, item.unit, item.metric]);
export const capHoursToMinutes = (hours: number) => hours * 60;

export function strictestCaps(rows: Cap[]) {
  const result = new Map<string, Cap>();
  for (const row of rows) {
    const key = capKey(row);
    const prior = result.get(key);
    if (!prior || (row.value !== null && (prior.value === null || row.value < prior.value))) result.set(key, row);
  }
  return [...result.values()];
}

export function capFor(code: string, scope: string, floor: Level | null, seeds: CapSeed[], rule: Rule | undefined, hasAppendix: boolean): Cap {
  const seed = hasAppendix ? seeds.find(row => row.code === code) : undefined;
  const value = seed && floor && rule ? floor === "minimal" ? seed.minimalMinutes : seed.standardMinutes : null;
  return { code, label: seed?.shortName ?? code, status: !hasAppendix || !seed ? "no_row" : !rule || !floor ? "unresolved"
    : value === null ? "not_applicable" : "numeric", value, unit: "minutes", scope, metric: "downtime", comparator: "lte",
    clause: rule && seed ? `Приложение 779-П, строка ${seed.appendixRow}` : null, ruleId: rule?.id ?? null,
    source: rule?.source ?? null, effectiveFrom: rule?.effectiveFrom ?? null, effectiveTo: rule?.effectiveTo ?? null };
}

export function thresholdProblems(proposal: Proposal, cap: Cap) {
  const failures: string[] = [];
  if (cap.status === "unresolved") failures.push("Сначала уточните применимый нормативный предел");
  if (cap.value !== null && proposal.downtime > cap.value) failures.push(`Порог одного события превышает ${cap.value} мин`);
  if (cap.value !== null && proposal.controlValue !== null && proposal.controlValue > cap.value) failures.push(`Контрольное значение превышает ${cap.value} мин`);
  if (proposal.signalValue !== null && proposal.controlValue !== null && proposal.signalValue > proposal.controlValue) failures.push("Сигнальное значение выше контрольного");
  if (!proposal.reason) failures.push("Обоснуйте корпоративные пороги доли и суммарного времени");
  return failures;
}

function combineFlags(flags: ReportFlag[]): ReportFlag {
  return flags.includes("applicable") ? "applicable" : flags.includes("unknown") ? "unknown" : "not_applicable";
}

export function addMonths(date: string, months: number) {
  const [year, month, day] = date.split("-").map(Number);
  const last = new Date(Date.UTC(year, month + months, 0)).getUTCDate();
  return new Date(Date.UTC(year, month + months - 1, Math.min(day, last))).toISOString().slice(0, 10);
}

export function evaluateLevel(input: LevelInput, pack: Pack, seeds: CapSeed[], processCodes: string[], calendars: Calendar[] = []): Evaluation {
  const { asOf, activities } = input;
  const companyDecision = input.decisionPeriod !== undefined;
  const rules = new Map(pack.rules.map(rule => [rule.id, rule]));
  const active = new Map(pack.rules.filter(rule => isProductive(rule, asOf, !!pack.verifiedAt)).map(rule => [rule.id, rule]));
  const matched = new Map<string, Set<string>>();
  const unknown = new Set<string>();
  function match(id: string, refs: string[] = []) {
    const rule = active.get(id);
    if (rule) matched.set(id, new Set([...(matched.get(id) ?? []), ...refs]));
    else unknown.add(id);
    return rule;
  }

  const problems: string[] = [];
  let status: ResultStatus = "ok";
  const fail = (next: "needs_info" | "insufficient_data" | "needs_legal_review", reason: string) => {
    const severity = ["ok", "needs_info", "insufficient_data", "needs_legal_review"];
    if (severity.indexOf(next) > severity.indexOf(status)) status = next;
    problems.push(reason);
  };
  const regimes = new Set<string>();
  const cadence: Evaluation["cadence"] = [];
  const basis = (kind: LevelInput["bases"][number]["kind"]) => input.bases.find(item => item.kind === kind && item.facts && item.period && item.refs.length);
  let complianceFloor: number | null = null;
  let annual = false;
  const isMarket = (activity: Activity) => activity.profile === "OIS_CFA" || activity.profile === "OOCFA";
  const computed = activities.map(activity => {
    const refs = activity.refs;
    const evidence = [...refs, ...[activity.methodologyRef].filter(Boolean)];
    let floor: Level | null = null;
    let reporting0420721: ReportFlag = "unknown";
    let reporting0420722: ReportFlag = "unknown";
    if (!refs.length) fail("needs_info", "Добавьте документ о виде деятельности");
    if (isMarket(activity)) {
      if (match("R-ON-OIS-FULL", refs)) regimes.add("full_779_1_1_15");
      else fail("needs_legal_review", "Режим ОН не подтверждён правилом на выбранную дату");
      if (match("R-IB-ANNUAL", refs)) annual = true;
      let cohort: "standard" | "minimal" | "unknown" = "unknown";
      if (activity.clientCount === null) fail("insufficient_data", "Укажите число лиц с договорами");
      else if (!activity.countingMethodology || !activity.methodologyRef) fail("needs_info", "Добавьте методику уникального подсчёта и документ");
      else if (activity.periodRef !== `${Number(asOf.slice(0, 4)) - 1}-12-31`) fail("needs_info", "Подтвердите факты по состоянию на 31 декабря предыдущего года");
      else cohort = activity.clientCount > 25000 ? "standard" : "minimal";
      if (cohort !== "unknown") {
        const rule = match(cohort === "standard" ? "R-IB-OIS-STD" : "R-IB-OIS-MIN", evidence);
        if (rule) floor = cohort;
        else fail("needs_legal_review", "На выбранную дату нет действующего правила определения минимума");
      }
      if (floor && match("R-REP-0420721", evidence)) reporting0420721 = cohort === "standard" ? "applicable" : "not_applicable";
      if (floor && match("R-REP-0420722", evidence)) {
        reporting0420722 = cohort === "minimal" || activity.assessment15 === false ? "not_applicable"
          : activity.assessment15 ? "applicable" : "unknown";
      }
      if (floor === "standard" && match("R-IB-COMPLIANCE", refs)) complianceFloor = 4;
    } else if (activity.profile === "DIGITAL_DEPOSITORY_APPLICANT") {
      if (match("R-CD-APPLICANT-890", refs)) {
        floor = "standard"; complianceFloor = 4; regimes.add("applicant_890_ch2");
        reporting0420721 = reporting0420722 = "not_applicable";
      } else fail("needs_legal_review", "Правило для заявителя цифрового депозитария не действует на выбранную дату");
    } else if (activity.profile === "DIGITAL_DEPOSITORY_OPERATING" || activity.profile === "TRANSITIONAL_ART55") {
      if (input.scenario && rules.get("R-CD-DRAFT")?.legalStatus === "draft_project" && activity.profile !== "TRANSITIONAL_ART55") floor = "standard";
      fail("needs_legal_review", "Для действующего цифрового депозитария требуется правовая проверка; условия 890-П для заявителя не переносятся");
    } else if (activity.in779Scope === false && basis("expert_justification") && match("R-ON-LIGHT", refs)) {
      regimes.add("light_779_1_16");
      cadence.push({ ruleId: "R-ON-LIGHT", label: "Анализ не реже раза в три года", due: addMonths(asOf, 36), calendarVersion: null });
    } else if (activity.in779Scope === true && basis("by_law") && match("R-ON-OIS-FULL", refs)) {
      regimes.add("full_779_1_1_15");
    } else fail("needs_legal_review", "Подтвердите применимость п. 1.2 или мотивированное решение по п. 1.16");
    return { profile: activity.profile, floor, reporting0420721, reporting0420722 };
  });

  let floor: Level | null = computed.length === 1 ? computed[0].floor : null;
  if (companyDecision) {
    const [ois, depository] = COMPANY_LEVEL_PROFILES.map(profile => computed.find(item => item.profile === profile)?.floor);
    floor = status === "ok" && ois && depository ? higherLevel(ois, depository) : null;
  } else if (input.profile === "COMBINED" && input.sharedInfrastructure) {
    if (!basis("combined_shared_ii")) fail("needs_info", "Приложите основание совмещения на общей инфраструктуре");
    else if (!match("R-IB-COMBINE", basis("combined_shared_ii")!.refs) || !computed.every(item => item.floor)) {
      fail("needs_legal_review", "Обязательный минимум общей инфраструктуры не подтверждён по всем основаниям");
    } else floor = computed.map(item => item.floor!).reduce<Level>(higherLevel, "minimal");
  }
  if (input.adopted && !floor) fail("needs_info", "Уточните обязательный минимум до выбора утверждаемого уровня");
  if (input.adopted && floor && higherLevel(input.adopted, floor) !== input.adopted) fail("needs_info", "Утверждаемый уровень ниже обязательного минимума");
  const adopted = companyDecision ? floor : input.adopted ?? floor;
  if (adopted && floor && adopted !== floor && !basis("voluntary_uplift")) fail("needs_info", "Обоснуйте добровольное повышение и приложите документ");
  if (adopted && adopted !== "minimal" && activities.some(isMarket) && match("R-IB-COMPLIANCE", activities.flatMap(a => a.refs))) complianceFloor = 4;

  const market = activities.some(isMarket);
  const appendix = market ? match("R-CAP-MIN-SAME-SCOPE", activities.flatMap(a => a.refs)) : undefined;
  const proposalCodes = input.proposals.map(p => p.code);
  const codes = [...new Set([...processCodes, ...proposalCodes])];
  if (!codes.length) {
    codes.push(...seeds.filter(seed => activities.some(activity =>
      (activity.profile === "OIS_CFA" && seed.code.startsWith("ТПрОИС")) ||
      (activity.profile === "OOCFA" && seed.code.startsWith("ТПрООЦФА")))).map(seed => seed.code));
  }
  const caps = strictestCaps((codes.length ? codes : ["—"]).map(code => {
    const profile = code.startsWith("ТПрООЦФА") ? "OOCFA" : code.startsWith("ТПрОИС") ? "OIS_CFA" : null;
    const item = computed.find(row => row.profile === profile);
    return capFor(code, input.scope, item?.floor ?? null, seeds, appendix, !!item);
  }));
  for (const proposal of input.proposals) {
    const cap = caps.find(row => row.code === proposal.code)!;
    if (seeds.some(seed => seed.code === proposal.code) && cap.status === "no_row") {
      fail("needs_legal_review", `${proposal.code} · код не соответствует подтверждённому виду деятельности`);
    }
    for (const message of thresholdProblems(proposal, cap)) fail("needs_info", `${proposal.code} · ${message}`);
  }
  const quarterlyReview = regimes.has("full_779_1_1_15") && !!active.get("R-ON-7221");
  if (quarterlyReview) {
    match("R-ON-7221");
    cadence.push({ ruleId: "R-ON-7221", label: "Пересмотр не реже раза в три месяца", due: addMonths(asOf, 3), calendarVersion: null });
  }
  if (annual) {
    const year = Number(asOf.slice(0, 4)) + 1;
    const cal = calendars.find(item => item.year === year);
    cadence.push({ ruleId: "R-IB-ANNUAL", label: "До десятого рабочего дня следующего года",
      due: cal?.workingDays[9] ?? null, calendarVersion: cal?.version ?? null });
  }
  const recommendationRule = rules.get("R-ON-7MR");
  const recommendation = recommendationRule?.legalStatus === "recommendation" && inInterval(recommendationRule, asOf) && input.recommendationRef
    ? input.recommendation : "unknown";
  if (recommendation !== "unknown") matched.set("R-ON-7MR", new Set([input.recommendationRef]));
  const isProjection = input.scenario && rules.get("R-CD-DRAFT")?.legalStatus === "draft_project";
  const trace = pack.rules.map(rule => ({ ...rule, refs: [...(matched.get(rule.id) ?? [])],
    outcome: (isProjection && rule.id === "R-CD-DRAFT" ? "scenario" : matched.has(rule.id) ? "matched" : unknown.has(rule.id) ? "unknown" : "unmatched") as Evaluation["trace"][number]["outcome"],
    reason: rule.id === "R-CD-DRAFT" ? "Проект. Продуктивная активация исключена."
      : !inInterval(rule, asOf) ? "Вне интервала на дату оценки" : !pack.verifiedAt ? "Версия пакета не подтверждена" : "" }));
  const basisRule = { activity_type: "R-ON-OIS-FULL", by_law: "R-ON-OIS-FULL", client_threshold: "R-IB-OIS-STD",
    combined_shared_ii: "R-IB-COMBINE", voluntary_uplift: null, expert_justification: "R-ON-LIGHT" };
  const basisTrace: Evaluation["basisTrace"] = input.bases.map(b => {
    const rule = trace.find(r => r.id === basisRule[b.kind] && r.outcome === "matched");
    return { ...b, ruleId: rule?.id ?? null, clause: rule?.clause ?? null };
  });
  for (const [i, activity] of activities.entries()) {
    const outcome = computed[i];
    const id = isMarket(activity) ? outcome.floor === "standard" ? "R-IB-OIS-STD" : "R-IB-OIS-MIN"
      : activity.profile === "DIGITAL_DEPOSITORY_APPLICANT" ? "R-CD-APPLICANT-890" : null;
    const rule = outcome.floor ? trace.find(r => r.id === id && r.outcome === "matched") : undefined;
    basisTrace.push({ kind: "activity_type", period: asOf, facts: activity.profile, refs: activity.refs, ruleId: rule?.id ?? null, clause: rule?.clause ?? null });
    if (isMarket(activity)) basisTrace.push({ kind: "client_threshold", period: activity.periodRef ?? "Не указан",
      facts: activity.clientCount === null ? "Число лиц не указано" : `Число лиц: ${activity.clientCount} · ${activity.countingMethodology}`,
      refs: activity.methodologyRef ? [activity.methodologyRef] : [], ruleId: rule?.id ?? null, clause: rule?.clause ?? null });
  }
  // A blocked company decision can still display the partial results for each activity.
  const companyBlocked = companyDecision && status !== "ok";
  return { basisTrace, status: input.scenario ? "scenario_only" : status, floor: companyBlocked ? null : floor,
    adopted: companyBlocked ? null : adopted, regimes: [...regimes], complianceFloor,
    reporting0420721: input.scenario ? "unknown" : combineFlags(computed.map(a => a.reporting0420721)),
    reporting0420722: input.scenario ? "unknown" : combineFlags(computed.map(a => a.reporting0420722)),
    recommendation, recommendationStatus: recommendation === "unknown" ? "needs_info" : recommendation === "n_a" ? "not_applicable" : "ok",
    caps, trace, problems, quarterlyReview, cadence, activities: computed };
}
