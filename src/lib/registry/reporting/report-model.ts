import { PERIOD_MONTH, type ReportPeriod } from "../on/resilience.ts";
import { OPERATOR_FAMILIES, textField } from "../on/tech.ts";
import { reportId } from "./stress-model.ts";

export const REPORT_FAMILIES = { OIP: OPERATOR_FAMILIES.OIP, FP: OPERATOR_FAMILIES.FP, OIS: OPERATOR_FAMILIES.OIS, OOCFA: OPERATOR_FAMILIES.OOCFA };
export const PERIOD_LABELS = { Q1: "I квартал", H1: "II квартал", "9M": "III квартал", Y: "IV квартал" } as const;
export const PACK_STATUS = { draft: "Черновик", ready: "К сдаче · у ЕИО", approved: "Утверждён" } as const;
export const SECTION_NAMES = { "1": "Технологические процессы", "2": "Показатели операционной надёжности",
  "3": "Объекты информатизации", "4": "Электронные адреса и телефоны", "5": "Автоматизированные системы", "6": "Облачные решения" } as const;
export type SectionId = keyof typeof SECTION_NAMES;
export type Family = keyof typeof REPORT_FAMILIES;
export type SectionAbsence = Partial<Record<"3" | "5" | "6", string>>;
export type ReportInput = { id?: number; period: ReportPeriod; year: number; organization: string; families: Family[]; full: boolean; exclusions: SectionAbsence };
export function isInactiveReportProcess(minutes: ReportCell | undefined, confirmed: boolean) {
  return confirmed && minutes === 0;
}

export type ReportCell = string | number | null;
export type ReportRow = { key: string; values: Record<string, ReportCell>; fields: string[]; removed?: boolean; sourceCode?: string; assetIds?: string[]; confirmedMinutes?: boolean; openEvents?: number; overlappingEvents?: boolean };
export type ReportSection = { id: SectionId; rows: ReportRow[] };
export type ReportSnapshot = { sections: ReportSection[]; nextQuarter: { year: number; quarter: number }; generatedOn?: string };
export type Check = { key: string; section?: SectionId; level: "ok" | "warning" | "error"; message: string };
export type Completeness = { checks: Check[]; percent: number; errors: number; warnings: number };
export type PackSummary = Omit<ReportInput, "id"> & { id: number; asOf: string; status: keyof typeof PACK_STATUS; author: string;
  approvedBy: string | null; approvedAt: string | null; note: string; baselineId: number | null; updatedAt: string; percent: number; errors: number };
export type ReportPack = PackSummary & { snapshot: ReportSnapshot; completeness: Completeness };
export type ReportOverride = { section: SectionId; rowKey: string; column: string; value: ReportCell; author: string; reason: string; updatedAt: string };
export type OverrideInput = { id: number; section: SectionId; rowKey?: string; column: string; value?: ReportCell; reason: string; action: "save" | "reset" | "add" };
export type Confirmation = { rowKey: string; fingerprint: string; confirmedBy: string; confirmedAt: string; note: string };
export type ConfirmInput = { id: number; rowKey: string; fingerprint: string; note: string };
export type OwnerReportRow = { key: string; section: SectionId; values: ReportRow["values"]; fingerprint: string; confirmed: boolean };


type Column = { key: string; label: string; identity?: boolean; always?: boolean };
const ident = (key: string, label: string): Column => ({ key, label, identity: true });
const data = (key: string, label: string, always = false): Column => ({ key, label, always });
const code = ident("code", "Код технологического процесса");
const segment = ident("segment", "Код технологического участка");
export const COLUMNS: Record<SectionId, Column[]> = {
  "1": [code, data("description", "Описание технологического процесса"), data("minutes", "Продолжительность работы в следующем квартале, мин", true)],
  "2": [code, data("allowed", "Допустимое время простоя и деградации, мин"), data("share", "Допустимая доля деградации"),
    data("total", "Допустимое суммарное время простоя и деградации, мин"), data("actual", "Суммарное время простоя и деградации, мин", true)],
  "3": [code, ident("object", "Наименование объекта информатизации"), segment,
    data("ipv4", "IPv4-адреса и подсети"), data("ipv6", "IPv6-адреса и подсети"), data("asn", "Номер автономной системы"),
    data("operator", "Наименование оператора связи"), data("tax", "ИНН или TIN оператора связи")],
  "4": [ident("domain", "Доменное имя"), ident("uri", "URI-адрес"), data("ipv4", "IPv4-адрес или подсеть"),
    data("ipv6", "IPv6-адрес или подсеть"), data("phone", "Номер телефона"), data("note", "Примечание")],
  "5": [code, segment, ident("app", "Идентификатор автоматизированной системы или приложения"),
    data("information", "Информация об автоматизированной системе или приложении")],
  "6": [code, segment, ident("provider", "Оператор центра обработки данных"), ident("app", "Идентификатор автоматизированной системы или приложения"),
    data("functionality", "Коды функциональности"), data("category", "Коды категорий"), data("address", "Адрес центра обработки данных"),
    data("tax", "ИНН или TIN оператора центра обработки данных"), data("certification", "Сведения о сертификации"),
    data("sla", "Наличие соглашения об уровне обслуживания"), data("resilience", "Параметры надёжности и отказоустойчивости"),
    data("information", "Информация об автоматизированной системе или приложении"), data("note", "Примечание")],
};

export function endOfPeriod(year: number, period: ReportPeriod) {
  return new Date(Date.UTC(year, PERIOD_MONTH[period], 0)).toISOString().slice(0, 10);
}
export function snapshotBeforePeriodClose(snapshot: ReportSnapshot, asOf: string) {
  return Boolean(snapshot.generatedOn && snapshot.generatedOn <= asOf);
}
export function priorPeriod(year: number, period: ReportPeriod): { year: number; period: ReportPeriod } {
  const periods = Object.keys(PERIOD_MONTH) as ReportPeriod[];
  const index = periods.indexOf(period);
  return index === 0 ? { year: year - 1, period: "Y" } : { year, period: periods[index - 1] };
}
export function lastCompletedPeriod(today: string) {
  const year = Number(today.slice(0, 4));
  const quarter = Math.ceil(Number(today.slice(5, 7)) / 3);
  return priorPeriod(year, (Object.keys(PERIOD_MONTH) as ReportPeriod[])[quarter - 1]);
}

export function validatePack(raw: unknown): ReportInput {
  const input = (raw ?? {}) as ReportInput;
  if (typeof input.period !== "string" || !Object.hasOwn(PERIOD_MONTH, input.period) || !Number.isInteger(input.year) || input.year < 2000 || input.year > 2100) {
    throw new Error("Выберите квартал и год отчёта");
  }
  if (typeof input.full !== "boolean" || !Array.isArray(input.families) || input.families.length < 1 ||
      input.families.length > 4 || input.families.some(key => typeof key !== "string" || !Object.hasOwn(REPORT_FAMILIES, key))) throw new Error("Выберите виды деятельности организации");
  const exclusions: SectionAbsence = {};
  for (const key of ["3", "5", "6"] as const) {
    const reason = textField(input.exclusions?.[key] ?? "", 1000, "Причина отсутствия данных");
    if (reason) exclusions[key] = reason;
  }
  return { id: input.id === undefined ? undefined : reportId(input.id), year: input.year, period: input.period,
    organization: textField(input.organization, 300, "Организация", true), families: [...new Set(input.families)].sort(),
    full: input.full, exclusions };
}

export function applyReportDiff(current: ReportSection[], prior: ReportSection[] | null, full: boolean): ReportSection[] {
  return current.map(section => {
    const columns = COLUMNS[section.id];
    const previous = new Map((prior?.find(item => item.id === section.id)?.rows ?? []).filter(row => !row.removed).map(row => [row.key, row]));
    const rows = section.rows.map(row => {
      const before = previous.get(row.key);
      previous.delete(row.key);
      const fields = columns.filter(column =>
        (before && (before.values[column.key] ?? null) !== (row.values[column.key] ?? null)) ||
        (!column.identity && (full || !prior || column.always || !before)))
        .map(column => column.key);
      return { ...row, fields };
    });
    if (!full && prior) for (const row of previous.values()) rows.push({ ...row, fields: [], removed: true });
    return { ...section, rows };
  });
}
