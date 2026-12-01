import { codeField, textField } from "./tech.ts";

export const EVENT_KINDS = { downtime: "Простой", degradation: "Деградация", other: "Другое событие" } as const;
export const ON_EVENT_COLUMNS = ["code", "start", "end", "kind", "degradation_share", "external_no", "open"] as const;
export const ON_EVENT_SHEET = "События ОН";
export type EventKind = keyof typeof EVENT_KINDS;
export type EventTarget = { kind: "process" | "subprocess"; id: string };
export type EventInput = {
  incidentId?: string;
  name: string;
  code: string;
  kind: EventKind;
  startedAt: string;
  endedAt: string;
  open: boolean;
  degradationPct: string;
  affectsMetrics: boolean;
  recovery: string;
  rootCause: string;
  comment: string;
  externalNo: string;
  target: EventTarget | null;
  assetId: string;
};
export type SavedEvent = EventInput & { durationMinutes: number | null; rtoBreached: boolean; reportedBy: string; editable: boolean };
export type EventTargetOption = EventTarget & { name: string; code: string; assets: { id: string; name: string }[] };
export type EventImportRow = { row: number; externalNo: string; error?: string; id?: string };
export type EventWorkbookInput = { filename: string; contentBase64: string; apply: boolean };

export function eventTime(value: unknown, label: string): string {
  const raw = textField(value, 40, label, true);
  const match = /^(\d{4}-\d\d-\d\d)[T ](\d\d:\d\d)(:\d\d)?(Z|[+-]\d\d:\d\d)?$/.exec(raw);
  if (!match) throw new Error(`Проверьте поле «${label}». Укажите дату и время.`);
  const [, day, time, sec = ":00", zone = "+03:00"] = match;
  const iso = `${day}T${time}${sec}`;
  const local = new Date(iso + "Z");
  const instant = new Date(iso + zone);
  if (!Number.isFinite(+local) || !Number.isFinite(+instant) || !local.toISOString().startsWith(iso) ||
      Number(day.slice(0, 4)) < 1900 || Number(day.slice(0, 4)) > 2100) throw new Error(`Проверьте поле «${label}»`);
  return instant.toISOString();
}

export function validateEvent(raw: unknown, owner: boolean) {
  const row = (raw ?? {}) as EventInput;
  if (typeof row.kind !== "string" || !Object.hasOwn(EVENT_KINDS, row.kind) || (owner && row.kind === "other")) throw new Error("Выберите тип события");
  if (typeof row.open !== "boolean" || (!owner && typeof row.affectsMetrics !== "boolean")) throw new Error("Проверьте статус события");
  const startedAt = eventTime(row.startedAt, "Начало");
  const end = textField(row.endedAt, 40, "Восстановление");
  if (row.open === Boolean(end)) throw new Error("Укажите время восстановления или отметьте, что событие продолжается");
  const endedAt = row.open ? null : eventTime(end, "Восстановление");
  if (endedAt && endedAt < startedAt) throw new Error("Восстановление не может быть раньше начала");
  const percent = textField(row.degradationPct ?? "", 25, "Доля деградации").replace(",", ".");
  if (row.kind === "degradation" && owner && !percent) throw new Error("Укажите долю деградации");
  if (percent && (!/^\d+(?:\.\d+)?$/.test(percent) || Number(percent) > 100)) throw new Error("Укажите долю деградации от 0 до 100%");
  const target = row.target == null ? null : {
    kind: row.target.kind, id: textField(row.target.id, 80, "Процесс или подпроцесс", true),
  };
  if (target && !["process", "subprocess"].includes(target.kind)) throw new Error("Выберите процесс или подпроцесс");
  if (owner && !target) throw new Error("Выберите свой процесс или подпроцесс");
  return {
    incidentId: textField(row.incidentId ?? "", 80, "Инцидент"), name: textField(row.name ?? "", 300, "Событие", true),
    code: codeField(row.code), kind: row.kind, startedAt, endedAt, share: row.kind === "degradation" && percent ? Number(percent) / 100 : null,
    affectsMetrics: owner ? true : row.affectsMetrics, recovery: textField(row.recovery ?? "", 4000, "Действия по восстановлению"),
    rootCause: owner ? "" : textField(row.rootCause ?? "", 4000, "Корневая причина"),
    comment: textField(row.comment ?? "", 4000, "Описание"), externalNo: textField(row.externalNo ?? "", 80, "Внешний номер"),
    assetId: textField(row.assetId ?? "", 80, "ИТ-система"), target,
  };
}

export type ValidEvent = ReturnType<typeof validateEvent>;

export function moscowLocal(iso: string) {
  const date = new Date(iso);
  date.setUTCHours(date.getUTCHours() + 3);
  return date.toISOString().slice(0, 19);
}
