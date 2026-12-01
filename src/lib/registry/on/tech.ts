export const OPERATOR_FAMILIES = {
  OIP: "Инвестиционная платформа", FP: "Финансовая платформа", OIS: "Информационная система",
  OOCFA: "Обмен ЦФА", CUSTOM: "Внутренний код",
} as const;

export type OperatorFamily = keyof typeof OPERATOR_FAMILIES;
export type TechCode = { code: string; family: OperatorFamily; title: string; description: string; active: boolean; sortOrder: number };
export type TechSegment = { code: string; title: string; description: string };
export type TechTarget = { kind: "process" | "subprocess"; id: string };
export type Quarter = { year: number; quarter: number };
export type TechProfile = TechCode & {
  descriptionOverride: string; owner: string; hours: number | null; minutes: number | null; confirmedAt: string | null;
  processes: { id: string; parentId: string | null; name: string; primary?: boolean }[];
};
export type ProfileInput = Quarter & { code: string; descriptionOverride: string; owner: string; hours: number | null; confirm: boolean };

export function textField(value: unknown, max: number, label: string, required = false) {
  if (typeof value !== "string" || value.length > max || (required && !value.trim())) throw new Error(`Проверьте поле «${label}»`);
  return value.trim();
}

export function codeField(value: unknown) {
  const code = textField(value, 48, "Код ТПр", true);
  if (!/^[\p{L}\d][\p{L}\d_.-]*$/u.test(code)) throw new Error("Код может содержать буквы, цифры, точку, дефис и подчёркивание");
  return code;
}

export function validateQuarter(input: unknown): Quarter {
  const period = (input ?? {}) as Quarter;
  if (!Number.isInteger(period.year) || period.year < 2000 || period.year > 2100 ||
      !Number.isInteger(period.quarter) || period.quarter < 1 || period.quarter > 4) throw new Error("Выберите год и квартал");
  return { year: period.year, quarter: period.quarter };
}

export function nextQuarter(today: string): Quarter {
  const year = Number(today.slice(0, 4));
  const month = Number(today.slice(5, 7));
  return month > 9 ? { year: year + 1, quarter: 1 } : { year, quarter: Math.ceil(month / 3) + 1 };
}

export function validateProfile(input: unknown): ProfileInput {
  const raw = (input ?? {}) as ProfileInput;
  const period = validateQuarter(raw);
  const start = Date.UTC(period.year, (period.quarter - 1) * 3, 1);
  const end = Date.UTC(period.year, period.quarter * 3, 1);
  const maxHours = (end - start) / 3600000;
  if (typeof raw.confirm !== "boolean" || (raw.hours !== null &&
    (typeof raw.hours !== "number" || !Number.isFinite(raw.hours) || raw.hours < 0 || raw.hours > maxHours))) {
    throw new Error(`Укажите число часов от 0 до ${maxHours}`);
  }
  if (raw.confirm && raw.hours === null) throw new Error("Заполните часы перед подтверждением");
  const descriptionOverride = textField(raw.descriptionOverride, 4000, "Описание");
  if (raw.confirm && raw.hours === 0 && !descriptionOverride) throw new Error("Поясните в описании, почему процесс не выполняется");
  return { ...period, code: codeField(raw.code), hours: raw.hours, confirm: raw.confirm, descriptionOverride,
    owner: textField(raw.owner, 200, "Ответственный") };
}
