import { applyReportDiff, endOfPeriod, isInactiveReportProcess, snapshotBeforePeriodClose, type Check, type Completeness, type ReportInput, type ReportOverride,
  type ReportRow, type ReportSection, type ReportSnapshot, type SectionId } from "./report-model.ts";

export const rowRef = (section: SectionId, key: string) => `${section}:${key}`;
export const included = (row: ReportRow) => !row.removed && row.fields.length > 0;
export const manualRow = (key: string) => key.startsWith("manual:");

export function evaluateReport(raw: ReportSnapshot, input: ReportInput, previous: ReportSection[] | null, overrides: ReportOverride[] = []) {
  const full = input.period === "Y" || input.full;
  const checks: Check[] = [];
  const add = (key: string, message: string, level: Check["level"], section?: SectionId) => checks.push({ key, message, level, section });
  const changed = new Map<string, Set<string>>();
  const sections = raw.sections.map(section => {
    const items = new Map(section.rows.filter(r => !r.removed).map(r => [r.key, { ...r, values: { ...r.values } }]));
    for (const cell of overrides.filter(item => item.section === section.id)) {
      if (!items.has(cell.rowKey) && manualRow(cell.rowKey) && section.id === "4") {
        items.set(cell.rowKey, { key: cell.rowKey, values: {}, fields: [] });
      }
      const row = items.get(cell.rowKey);
      if (!row) continue;
      row.values[cell.column] = cell.value;
      const key = rowRef(section.id, row.key);
      const fields = changed.get(key) ?? new Set<string>();
      fields.add(cell.column);
      changed.set(key, fields);
    }
    return { ...section, rows: [...items.values()] };
  });
  const mapped = applyReportDiff(sections, previous, full);
  const asOf = endOfPeriod(input.year, input.period);
  const notFinished = snapshotBeforePeriodClose(raw, asOf);
  add("period", notFinished ? "Отчётный квартал ещё не завершён. Пересоберите срез после окончания периода." : "Отчётный квартал завершён",
    notFinished ? "error" : "ok");
  const hours = mapped.find(section => section.id === "1")?.rows.filter(r => !r.removed) ?? [];
  const active = new Set(hours.filter(row => {
    const confirmed = Boolean(row.confirmedMinutes || changed.get(rowRef("1", row.key))?.has("minutes"));
    return !isInactiveReportProcess(row.values.minutes, confirmed);
  }).map(row => row.values.code));
  const applicable = new Set(hours.map(row => row.values.code).filter(Boolean));
  if (hours.length !== applicable.size) add("duplicate-codes", "Укажите уникальный код ТПр для каждой строки раздела 1.", "error", "1");
  add("families", hours.length ? "Определён набор применимых кодов ТПр" : "Для выбранных видов деятельности нет кодов ТПр",
    hours.length ? "ok" : "error", "1");
  if (!full && !previous) add("baseline", "Утверждённого пакета за предыдущий квартал нет. Включены все показатели.", "warning");
  const validCode = (v: ReportRow["values"]) => typeof v.code === "string" && active.has(v.code);
  for (const section of mapped) {
    const rows = section.rows.filter(row => !row.removed && row.key !== "absence");
    const id = section.id;
    if (id === "3" || id === "5" || id === "6") {
      const reason = input.exclusions[id];
      if (rows.length && reason) add(`absent:${id}`, "Уберите отметку об отсутствии данных: в разделе есть записи.", "error", id);
      if (!rows.length) {
        const required = active.size > 0 && (full || !previous);
        add(`section:${id}`, reason ? `Отсутствие данных объяснено: ${reason}` : required ? "Заполните раздел или объясните отсутствие данных." : "Данных для раздела нет.",
          reason ? "ok" : required ? "error" : "warning", id);
      }
    }
    if (id === "4" && !rows.length) add("contacts", "Реестр клиентских контактов пуст. Проверьте раздел 4.", "warning", id);
    for (const item of rows) {
      const v = item.values;
      const key = rowRef(id, item.key);
      const manual = changed.get(key);
      if (id === "1") {
        const confirmed = (item.confirmedMinutes || manual?.has("minutes")) && v.minutes != null && (v.minutes !== 0 || v.description);
        add(`hours:${v.code}`, `${v.code} · ${confirmed ? "минуты заполнены" : "подтвердите минуты и поясните нулевое значение"}`, confirmed ? "ok" : "error", id);
      } else if (id === "2") {
        const ready = validCode(v) && v.actual != null && v.allowed != null && v.total != null && v.share != null && Number(v.total) >= Number(v.allowed);
        add(`metrics:${v.code}`, `${v.code} · ${ready ? "пороги и суммарный факт заполнены" : "заполните пороги и суммарный факт"}`, ready ? "ok" : "error", id);
        if (item.overlappingEvents) add(`overlap:${v.code}`, `${v.code} · события пересекаются. Сверьте суммарный факт с реестром инцидентов.`, "warning", id);
        if (item.openEvents) add(`open:${v.code}`, `${v.code} · открытых событий: ${item.openEvents}`, "warning", id);
      } else if (id === "4" && manual && !(v.domain || v.uri || v.ipv4 || v.ipv6 || v.phone)) {
        add(key, "Укажите домен, адрес или телефон в ручной строке.", "error", id);
      } else if (included(item) && (id === "3" || id === "5" || id === "6")) {
        const ready = id === "3" ? validCode(v) && v.segment && v.object && (v.ipv4 || v.ipv6) && v.operator && v.tax
          : id === "5" ? validCode(v) && v.segment && v.app && v.information
          : validCode(v) && v.segment && v.provider && v.functionality && v.category && v.address && v.tax && (v.sla !== "Да" || v.resilience);
        add(key, `${v.object || v.app || v.provider || "Строка"} · ${ready ? "заполнено" : "проверьте обязательные реквизиты и связи"}`, ready ? "ok" : "error", id);
      }
    }
  }
  const reportRows = mapped.find(section => section.id === "2")?.rows.filter(row => !row.removed) ?? [];
  const reportCodes = new Set(reportRows.map(row => row.values.code));
  if (reportRows.length !== reportCodes.size || active.size !== reportCodes.size || [...active].some(code => !reportCodes.has(code))) {
    add("scope-mismatch", "Коды разделов 1 и 2 расходятся. Исправьте применимость ТПр в источнике и пересоберите пакет.", "error", "2");
  }
  if (applicable.size && !active.size) add("inactive", "Все коды ТПр отмечены как неосуществляемые. Разделы 2–6 проверяются по применимости.", "warning");
  const errors = checks.filter(item => item.level === "error").length;
  const warnings = checks.filter(item => item.level === "warning").length;
  const count = checks.length - warnings;
  const completeness: Completeness = { checks, errors, warnings, percent: count ? Math.round(100 * (count - errors) / count) : 100 };
  return { snapshot: { ...raw, sections: mapped }, completeness };
}
