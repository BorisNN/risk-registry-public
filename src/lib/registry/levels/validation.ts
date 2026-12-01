import { dateOnly } from "../on/resilience.ts";
import { textField } from "../on/tech.ts";
import { BASIS, COMPANY_LEVEL_PROFILES, COMPANY_LEVEL_SCOPE, LEGAL_STATUSES, LEVELS, PROFILES, type Activity, type Calendar, type LevelInput, type Pack, type Proposal, type Rule } from "./model.ts";

const text = (value: unknown, label: string, required = false, limit = 4000) => textField(value ?? "", limit, label, required);
const list = (value: unknown, limit: number): unknown[] => {
  if (!Array.isArray(value) || value.length > limit) throw new Error("Проверьте число строк");
  return value;
};
const object = (value: unknown): Record<string, unknown> => {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new Error("Проверьте поля записи");
  return value as Record<string, unknown>;
};
const choice = <T extends string>(value: unknown, keys: readonly T[], label: string): T => {
  if (!keys.includes(value as T)) throw new Error(`Проверьте поле «${label}»`);
  return value as T;
};
export function numberValue(value: unknown, label: string, min = 0, max = 527040, integer = true) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max || (integer && !Number.isInteger(value))) {
    throw new Error(`Проверьте поле «${label}»`);
  }
  return value;
}
export const optionalMinutes = (value: unknown) => value == null ? null : numberValue(value, "Минуты");
function optionalBoolean(value: unknown) {
  if (value == null) return null;
  if (typeof value !== "boolean") throw new Error("Выберите «Да», «Нет» или «Неизвестно»");
  return value;
}
function url(value: unknown) {
  const raw = text(value, "Ссылка", false, 1000);
  if (!raw) return "";
  const parsed = URL.parse(raw);
  if (!parsed || !["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) throw new Error("Укажите ссылку HTTP или HTTPS");
  return parsed.href;
}
const refs = (value: unknown) => [...new Set(list(value ?? [], 12).map(url).filter(Boolean))];
const idText = (value: unknown, label: string) => text(value, label, true, 80);
export const integerId = (value: unknown) => numberValue(value, "Номер записи", 1, 2147483647);

export function validateActivity(raw: unknown): Activity {
  const row = object(raw);
  const profile = choice(row.profile, Object.keys(PROFILES) as (keyof typeof PROFILES)[], "Профиль");
  if (profile === "COMBINED") throw new Error("Укажите конкретный вид деятельности");
  return { profile, refs: refs(row.refs),
    clientCount: row.clientCount == null ? null : numberValue(row.clientCount, "Число лиц", 0, 1e9),
    countingMethodology: text(row.countingMethodology, "Методика подсчёта"), methodologyRef: url(row.methodologyRef),
    periodRef: row.periodRef == null ? null : dateOnly(row.periodRef, "Конец периода подсчёта"),
    in779Scope: optionalBoolean(row.in779Scope), assessment15: optionalBoolean(row.assessment15),
    noThresholds: optionalBoolean(row.noThresholds) ?? false };
}

export function validateLevel(raw: unknown): LevelInput {
  const row = object(raw);
  const organization = idText(row.organization, "Организация");
  const decisionPeriod = row.decisionPeriod == null ? undefined : numberValue(row.decisionPeriod, "Период определения", 2000, 2100);
  const scope = decisionPeriod === undefined ? idText(row.scope, "Контур") : COMPANY_LEVEL_SCOPE;
  const asOf = dateOnly(row.asOf, "Дата оценки");
  const profile = choice(row.profile, Object.keys(PROFILES) as LevelInput["profile"][], "Профиль");
  const activities = list(row.activities, 7).map(validateActivity);
  const unique = new Set(activities.map(item => item.profile));
  if (profile === "COMBINED" ? activities.length < 2 || unique.size !== activities.length : activities.length !== 1 || activities[0].profile !== profile) {
    throw new Error("Укажите виды деятельности, соответствующие профилю");
  }
  const adopted = row.adopted == null ? null : choice(row.adopted, Object.keys(LEVELS) as NonNullable<LevelInput["adopted"]>[], "Утверждаемый уровень");
  if (decisionPeriod !== undefined && (profile !== "COMBINED" || activities.length !== COMPANY_LEVEL_PROFILES.length ||
    !COMPANY_LEVEL_PROFILES.every(item => unique.has(item)) || adopted !== null || row.scenario === true)) {
    throw new Error("Единый уровень определяется по ОИС и действующему цифровому депозитарию на основании проверенных правил");
  }
  const bases = list(row.bases ?? [], 15).map(rawBasis => {
    const item = object(rawBasis);
    return { kind: choice(item.kind, Object.keys(BASIS) as (keyof typeof BASIS)[], "Основание"),
      facts: text(item.facts, "Факты"), period: text(item.period, "Период", false, 150), refs: refs(item.refs) };
  });
  const proposals = list(row.proposals ?? [], 60).map(rawProposal => validateProposal(rawProposal, scope));
  if (new Set(proposals.map(item => item.code)).size !== proposals.length) throw new Error("Оставьте одно предложение на код ТПр в контуре");
  const metadata = row.techEvidence == null ? {} : object(row.techEvidence);
  return { ...(decisionPeriod === undefined ? {} : { decisionPeriod }), organization, scope, asOf, profile, activities, bases, adopted, proposals,
    scenario: optionalBoolean(row.scenario) ?? false, sharedInfrastructure: optionalBoolean(row.sharedInfrastructure) ?? false,
    processIds: [...new Set(list(row.processIds ?? [], 200).map(id => idText(id, "Процесс")))],
    recommendation: choice(row.recommendation ?? "unknown", ["enhanced_on", "standard_on", "minimal_on", "n_a", "unknown"], "Рекомендация 7-МР"),
    recommendationRef: url(row.recommendationRef), techEvidence: {
      oud4Ref: url(metadata.oud4Ref), hsmRef: url(metadata.hsmRef), cryptoClass: text(metadata.cryptoClass, "Класс СКЗИ", false, 80),
    } };
}

export function validateProposal(raw: unknown, scope: string): Proposal {
  const row = object(raw);
  const downtime = numberValue(row.downtime, "Время одного события");
  return { code: idText(row.code, "Код ТПр"), scope, downtime, total: numberValue(row.total, "Суммарное время", downtime),
    degradationPct: numberValue(row.degradationPct, "Доля деградации", 0, 100, false),
    signalValue: optionalMinutes(row.signalValue), controlValue: optionalMinutes(row.controlValue), reason: text(row.reason, "Обоснование порогов") };
}

export function validatePack(raw: unknown, template: Pack) {
  const row = object(raw);
  const version = idText(row.version, "Версия пакета");
  const rules: Rule[] = list(row.rules, 100).map(input => {
    const item = object(input);
    const old = template.rules.find(rule => rule.id === item.id);
    if (!old) throw new Error("Неизвестное правило. Для новой логики нужна новая версия приложения");
    const legalStatus = choice(item.legalStatus, LEGAL_STATUSES, "Правовой статус");
    if (old.legalStatus === "draft_project" && legalStatus !== "draft_project") throw new Error("Проект нельзя активировать изменением статуса");
    if (old.legalStatus === "recommendation" && legalStatus !== "recommendation") throw new Error("Рекомендация не может стать обязательным правилом");
    if (old.legalStatus === "not_verified" && ["in_force", "published_future"].includes(legalStatus)) throw new Error("Для этого пункта расчёт не определён");
    const effectiveFrom = dateOnly(item.effectiveFrom, "Начало действия");
    const effectiveTo = item.effectiveTo == null ? null : dateOnly(item.effectiveTo, "Окончание действия");
    if (effectiveTo && effectiveTo < effectiveFrom) throw new Error("Окончание действия раньше начала");
    const source = url(item.source);
    if (!source) throw new Error("Укажите источник правила");
    return { ...old, source, legalStatus, effectiveFrom, effectiveTo,
      edition: text(item.edition, "Редакция", true, 150), clause: text(item.clause, "Пункт акта", true, 200) };
  });
  if (rules.length !== template.rules.length || new Set(rules.map(rule => rule.id)).size !== rules.length) throw new Error("Сохраните полный набор правил без дублей");
  return { version, rules };
}

export function validateCalendar(raw: unknown): Calendar & { source: string } {
  const row = object(raw);
  const year = numberValue(row.year, "Год", 2000, 2100);
  const workingDays = [...new Set(list(row.workingDays, 366).map(day => dateOnly(day, "Рабочий день")))].sort();
  if (workingDays.length < 10 || workingDays.some(day => !day.startsWith(String(year)))) throw new Error("Нужны рабочие дни выбранного года");
  const source = url(row.source);
  if (!source) throw new Error("Добавьте источник производственного календаря");
  return { version: idText(row.version, "Версия календаря"), year, workingDays, source };
}
