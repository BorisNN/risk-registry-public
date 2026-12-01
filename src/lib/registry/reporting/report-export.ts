import { writeWorkbook, zip, type SheetGrid } from "../xlsx.ts";
import { COLUMNS, PACK_STATUS, PERIOD_LABELS, type ReportPack, type ReportCell } from "./report-model.ts";
import { SCENARIO_TYPES, type StressRow } from "./stress-model.ts";

export type ReportFormat = "xlsx" | "csv" | "xbrl";
const QUARTER = { Q1: "Q1", H1: "Q2", "9M": "Q3", Y: "Q4" } as const;
const XLSX_MIME = "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet";

function csvCell(value: ReportCell) {
  const plain = value == null ? "" : String(value);
  const safe = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@-])/.test(plain) ? "'" + plain : plain;
  return '"' + safe.replaceAll('"', '""') + '"';
}

export function exportXbrl0420721(_pack: ReportPack) {
  return { available: false as const, message: "Подключите и проверьте таксономию Банка России для выбранного отчётного периода." };
}

export function export0420721(pack: ReportPack, format: ReportFormat) {
  if (format === "xbrl") return exportXbrl0420721(pack);
  const incremental = !!pack.baselineId && !pack.full && pack.period !== "Y";
  const sheets: SheetGrid[] = pack.snapshot.sections.map(section => ({
    name: `Разд${section.id}`, columns: [...COLUMNS[section.id].map(c => c.label), "Изменение"],
    rows: section.rows.filter(row => row.fields.length || row.removed).map(row => [
      ...COLUMNS[section.id].map(c => row.removed || c.identity || row.fields.includes(c.key) ? row.values[c.key] ?? "" : ""),
      row.removed ? "Исключено" : incremental ? COLUMNS[section.id].filter(c => row.fields.includes(c.key)).map(c => c.label).join(", ") : "",
    ]),
  }));
  const name = `0420721_${pack.year}_${QUARTER[pack.period]}`;
  if (format === "csv") {
    const files = sheets.map(sheet => ({
      name: `${sheet.name}.csv`, data: Buffer.from("\uFEFF" +
        [sheet.columns, ...sheet.rows].map(row => row.map(value => csvCell(value as ReportCell)).join(";")).join("\r\n") + "\r\n", "utf8"),
    }));
    return { available: true as const, filename: `${name}_CSV.zip`, mime: "application/zip", contentBase64: zip(files).toString("base64") };
  }
  const meta: SheetGrid = { name: "Мета", columns: ["Поле", "Значение"], rows: [
    ["Форма", "0420721"], ["Организация", pack.organization], ["Отчётный период", `${PERIOD_LABELS[pack.period]} ${pack.year}`],
    ["Отчётная дата", pack.asOf], ["Статус пакета", PACK_STATUS[pack.status]], ["База сравнения", pack.baselineId ?? ""],
    ["Режим", pack.full || pack.period === "Y" || !pack.baselineId ? "Полный" : "Изменения и обязательные показатели"],
    ...Object.entries(pack.exclusions).map(([section, reason]) => [`Раздел ${section} · отсутствие данных`, reason]),
  ] };
  return { available: true as const, filename: `${name}.xlsx`, mime: XLSX_MIME, contentBase64: writeWorkbook([...sheets, meta], { numeric: true }).toString("base64") };
}

export function exportStress(rows: StressRow[], names: Map<string, string>) {
  const grid: SheetGrid = { name: "Стресс-сценарии", columns: ["Сценарий", "Тип", "Дата", "Процессы", "Коды ТПр", "Допущения",
    "Итоги", "Нарушение аппетита", "Версия аппетита", "Автор"], rows: rows.map(row => [
    row.title, SCENARIO_TYPES[row.type], row.date, row.processIds.map(id => names.get(id) ?? id).join(", "), row.codes.join(", "),
    row.assumptions, row.result, row.breach === null ? "" : row.breach ? "Да" : "Нет", row.appetiteVersion ?? "", row.author,
  ]) };
  return { filename: "стресс-сценарии.xlsx", mime: XLSX_MIME, contentBase64: writeWorkbook([grid]).toString("base64") };
}
