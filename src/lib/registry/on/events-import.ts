import { exchangeError } from "../exchange-error.ts";
import { readWorkbook, writeWorkbook } from "../xlsx.ts";
import { EVENT_KINDS, ON_EVENT_COLUMNS, ON_EVENT_SHEET, validateEvent, type EventImportRow, type EventKind, type ValidEvent } from "./events.ts";

export function eventWorkbook() {
  const content = writeWorkbook([
    { name: ON_EVENT_SHEET, columns: [...ON_EVENT_COLUMNS], rows: [] },
    { name: "Инструкция", columns: ["Колонка", "Как заполнить"], rows: [
      ["code", "Действующий код из справочника ТПр"],
      ["start / end", "Дата и время по Москве (ГГГГ-ММ-ДД ЧЧ:ММ:СС) или ISO 8601 с часовым поясом. end пусто только для открытого события."],
      ["kind", "downtime — простой, degradation — деградация, other — другое событие"],
      ["degradation_share", "Для деградации. Доля от 0 до 1 (например, 0,25 для 25%)."],
      ["external_no", "Уникальный номер события в источнике"],
      ["open", "Да для открытого события, пусто или Нет для завершённого"],
    ] },
  ]);
  return { filename: "События-ОН.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", contentBase64: content.toString("base64") };
}

type ParsedRow = { result: EventImportRow; event?: ValidEvent };

export function parseEventWorkbook(filename: unknown, contentBase64: unknown): ParsedRow[] {
  if (typeof filename !== "string" || !/\.xlsx$/i.test(filename)) throw exchangeError(400, "Загрузите файл XLSX по шаблону событий ОН");
  if (typeof contentBase64 !== "string" || !contentBase64.length || contentBase64.length > 2_700_000) {
    throw exchangeError(400, "Загрузите книгу XLSX размером до 2 МБ");
  }
  const items: { row: number; cells: Record<string, string> }[] = [];
  let sheets;
  try {
    sheets = readWorkbook(Buffer.from(contentBase64, "base64"), 16_000_000, {
      dateTime: true,
      onRow: (name, row, cells) => { if (name === ON_EVENT_SHEET) items.push({ row, cells }); },
    });
  } catch {
    throw exchangeError(400, "Не удалось прочитать книгу XLSX");
  }
  if (!Object.hasOwn(sheets, ON_EVENT_SHEET)) throw exchangeError(400, `В книге нужен лист «${ON_EVENT_SHEET}»`);
  if (!items.length || items.length > 300) throw exchangeError(400, "В книге должна быть от 1 до 300 строк с событиями");
  if (ON_EVENT_COLUMNS.slice(0, 6).some(column => !Object.hasOwn(items[0].cells, column))) {
    throw exchangeError(400, "Используйте заголовки из шаблона событий ОН");
  }
  return items.map(({ row, cells }) => {
    const result: EventImportRow = { row, externalNo: cells.external_no.slice(0, 80) };
    try {
      const kind = cells.kind.toLowerCase() as EventKind;
      const open = (cells.open ?? "").toLowerCase();
      const share = cells.degradation_share.replace(",", ".");
      if (!result.externalNo) throw new Error("Укажите внешний номер");
      if (!["", "да", "нет", "true", "false", "1", "0"].includes(open)) throw new Error("Для open укажите Да или Нет");
      if (kind === "degradation" && (!/^\d+(?:\.\d+)?$/.test(share) || Number(share) > 1)) {
        throw new Error("Укажите долю деградации от 0 до 1");
      }
      const event = validateEvent({ name: `${EVENT_KINDS[kind] ?? "Событие"} · ${cells.code}`, code: cells.code, kind,
        startedAt: cells.start, endedAt: cells.end, open: ["да", "true", "1"].includes(open),
        affectsMetrics: true, externalNo: cells.external_no }, false);
      if (kind === "degradation") event.share = Number(share);
      return { result, event };
    } catch (error) {
      return { result: { ...result, error: (error as Error).message } };
    }
  });
}
