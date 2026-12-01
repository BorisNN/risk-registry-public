import ExcelJS from "exceljs";
import { unzip, zip } from "./xlsx";
import { kindFromLabel } from "./workbook";
import { editReferenceRows, fetchAccess, listReferenceRows } from "./store";
import { REFERENCE_GROUPS, matchesReference, type ReferenceFilter, type ReferenceInput, type ReferenceRow } from "./reference";

const INSTRUCTION = "Инструкция";
const METADATA = "_Формат";
const LOOKUP = "_Типы рисков";
const MAX_UPLOAD = 3_000_000;
const MAX_EXPANDED = 25_000_000;
const HEADER = { id: "ID", version: "Версия", key: "Ключ строки", name: "Наименование", active: "Активность", parent: "ID или ключ типа риска" };
const EMP = { unit: "ID подразделения", unitName: "Подразделение", email: "Рабочая почта", title: "Должность", provider: "Источник", externalId: "Внешний ID", state: "Состояние источника", available: "Доступен для назначения" };
const COLUMNS = Object.values(HEADER);

async function referenceAccess(userId: string) {
  const access = await fetchAccess(userId);
  if (!access.isAdmin && !access.allows["view.refs"]) throw new Error("Нет доступа к справочникам");
  return access;
}

export async function getReferenceWorkspace(userId: string) {
  const access = await referenceAccess(userId);
  return listReferenceRows(undefined, access.isAdmin);
}

export async function createReferenceWorkbook(userId: string, filter: ReferenceFilter, template: boolean) {
  const access = await referenceAccess(userId);
  if (!access.isAdmin && filter.kind === "employee") throw new Error("Сотрудников выгружает администратор");
  const rows = await listReferenceRows(undefined, access.isAdmin);
  const workbook = new ExcelJS.Workbook();
  const help = workbook.addWorksheet(INSTRUCTION);
  help.getColumn(1).width = 115;
  for (const line of [
    "Справочники реестра",
    "Сохраняйте ID и версию существующих записей. Для создания оставьте их пустыми.",
    "Укажите «Активна» или «Неактивна». Пустой статус сохраняет текущее значение или создаёт активную запись.",
    "Подтип указывает ID существующего типа либо уникальный ключ новой строки типа в этой книге.",
    "Пропущенные строки не удаляются. В редактируемых ячейках используйте только значения.",
  ]) help.addRow([line]);
  const meta = workbook.addWorksheet(METADATA, { state: "veryHidden" });
  meta.addRow(["Версия формата", 1]);
  meta.addRow(["Дата выгрузки", new Date().toISOString()]);
  const types = rows.filter(row => row.kind === "risk_type");
  const lookup = workbook.addWorksheet(LOOKUP, { state: "hidden" });
  for (const row of types) lookup.addRow([row.id, row.name]);
  for (const group of REFERENCE_GROUPS) {
    if (filter.kind && group.kind !== filter.kind || group.kind === "employee" && !access.isAdmin) continue;
    const sheet = workbook.addWorksheet(group.title, { views: [{ state: "frozen", ySplit: 1 }] });
    const isSubtype = group.kind === "risk_subtype";
    const columns = COLUMNS.filter(column => column !== HEADER.parent || isSubtype);
    if (isSubtype) columns.push("Тип риска");
    if (group.kind === "employee") columns.push(...Object.values(EMP));
    sheet.columns = columns.map(header => ({ header, width: header === "Наименование" ? 50 : header === "Версия" ? 12 : 38 }));
    sheet.getRow(1).font = { bold: true };
    const records = template ? [] : rows.filter(row => row.kind === group.kind && matchesReference(row, filter));
    for (const row of records) {
      const values: (string | number)[] = [row.id, row.version, "", row.name, row.active ? "Активна" : "Неактивна"];
      if (isSubtype) values.push(row.parent, types.find(type => type.id === row.parent)?.name ?? "");
      if (row.employee) values.push(row.parent, row.employee.unitName, row.employee.email, row.employee.title,
        row.employee.provider, row.employee.externalId, row.employee.state, row.employee.available ? "Да" : "Нет");
      sheet.addRow(values);
    }
    sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: Math.max(2, sheet.rowCount), column: columns.length } };
    for (let index = 2; index <= Math.min(5000, Math.max(201, sheet.rowCount)); index += 1) {
      sheet.getCell(index, 5).dataValidation = { type: "list", allowBlank: true, formulae: ['"Активна,Неактивна"'] };
      if (isSubtype && types.length) sheet.getCell(index, 6).dataValidation = {
        type: "list", allowBlank: true, showErrorMessage: false,
        formulae: [`'${LOOKUP}'!$A$1:$A$${types.length}`],
      };
    }
  }
  return Buffer.from(await workbook.xlsx.writeBuffer()).toString("base64");
}

export async function importReferenceWorkbook(userId: string, content: string, confirmation?: string, legacy = false) {
  const access = await referenceAccess(userId);
  if (!access.isAdmin && !["sur", "sur_head"].includes(access.role)) throw new Error("Нет права импортировать справочники");
  if (content.length > Math.ceil(MAX_UPLOAD / 3) * 4) throw new Error("Размер книги превышает 3 МБ");
  const buffer = Buffer.from(content, "base64");
  let normalized: Buffer;
  try {
    const files = unzip(buffer, MAX_EXPANDED);
    normalized = zip(Array.from(files, ([name, data]) => ({ name, data })));
  } catch {
    throw new Error("Выберите корректную книгу XLSX с распакованным размером до 25 МБ");
  }
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(normalized).buffer);
  const ignored: string[] = [];
  const errors: string[] = [];
  const input: ReferenceInput[] = [];
  if (legacy) {
    const sheet = workbook.getWorksheet("Справочники");
    if (!sheet) throw new Error("В режиме совместимости нужен лист «Справочники» с колонками «Тип» и «Значение»");
    if (sheet.rowCount > 5001 || sheet.columnCount > 40) throw new Error("Допустимо до 5000 строк данных и 40 колонок");
    for (const name of workbook.worksheets.map(item => item.name)) {
      if (![sheet.name, INSTRUCTION, METADATA, LOOKUP].includes(name)) ignored.push(name);
    }
    parseLegacyReferences(sheet, await listReferenceRows(undefined, false), input, errors);
    if (errors.length) return { errors, ignored, changes: [], unchanged: 0, confirmationKey: "", applied: false };
    return { ...await editReferenceRows(userId, input, "xlsx", confirmation), ignored };
  }
  if (workbook.getWorksheet(METADATA)?.getCell("B1").value !== 1) {
    errors.push("Формат книги · Выгрузите актуальный шаблон справочников.");
  }
  workbook.eachSheet(sheet => {
    const group = REFERENCE_GROUPS.find(item => item.title === sheet.name);
    if (!group) {
      if (![INSTRUCTION, METADATA, LOOKUP].includes(sheet.name)) ignored.push(sheet.name);
      return;
    }
    if (sheet.rowCount > 5001 || sheet.columnCount > 40) {
      errors.push(`${sheet.name} · Допустимо до 5000 строк данных и 40 колонок.`);
      return;
    }
    const headers = new Map<string, number>();
    sheet.getRow(1).eachCell((cell, index) => {
      const name = cell.text.trim();
      if (![...COLUMNS, ...Object.values(EMP)].includes(name)) return;
      if (headers.has(name)) errors.push(`${sheet.name}, строка 1 · ${name} · Удалите повторяющуюся колонку.`);
      headers.set(name, index);
    });
    if (!headers.has(HEADER.id) && !headers.has(HEADER.name)) {
      errors.push(`${sheet.name}, строка 1 · Добавьте колонку ID или Наименование.`);
      return;
    }
    sheet.eachRow((row, index) => {
      if (index === 1) return;
      const line = `${sheet.name}, строка ${index}`;
      const field = (name: string) => {
        const column = headers.get(name);
        if (!column) return undefined;
        const cell = row.getCell(column);
        if (cell.type === ExcelJS.ValueType.Formula) errors.push(`${line} · ${name} · Замените формулу значением.`);
        return cell.text.trim();
      };
      const id = field(HEADER.id);
      const version = field(HEADER.version);
      const key = field(HEADER.key);
      const name = field(HEADER.name);
      const parent = group.kind === "risk_subtype" ? field(HEADER.parent) : group.kind === "employee" ? field(EMP.unit) : undefined;
      const employee = group.kind === "employee" ? {
        email: field(EMP.email), title: field(EMP.title), provider: field(EMP.provider), externalId: field(EMP.externalId), state: field(EMP.state),
      } : undefined;
      const activeText = field(HEADER.active)?.toLowerCase();
      if (![id, version, key, name, parent, activeText, ...Object.values(employee ?? {})].some(Boolean)) return;
      if (activeText && !["активна", "неактивна"].includes(activeText)) {
        errors.push(`${line} · Активность · Укажите «Активна» или «Неактивна».`);
      }
      input.push({
        kind: group.kind, line,
        ...(employee ? { employee: Object.fromEntries(Object.entries(employee).filter(([key, value]) => value !== undefined && (id || ["email", "title"].includes(key) || value))) } : {}),
        ...(id ? { id } : {}),
        ...(version ? { version: Number(version) } : {}),
        ...(key ? { key } : {}),
        ...(name === undefined ? {} : { name }),
        ...(parent === undefined ? {} : { parent }),
        ...(activeText ? { active: activeText === "активна" } : {}),
      });
    });
  });
  if (errors.length) return { errors, ignored, changes: [], unchanged: 0, confirmationKey: "", applied: false };
  return { ...await editReferenceRows(userId, input, "xlsx", confirmation), ignored };
}

function parseLegacyReferences(sheet: ExcelJS.Worksheet, current: ReferenceRow[], input: ReferenceInput[], errors: string[]) {
  let kindColumn = 0;
  let valueColumn = 0;
  sheet.getRow(1).eachCell((cell, index) => {
    if (cell.text.trim() === "Тип") kindColumn = index;
    if (cell.text.trim() === "Значение") valueColumn = index;
  });
  if (!kindColumn || !valueColumn) {
    errors.push("Справочники, строка 1 · Добавьте колонки «Тип» и «Значение».");
    return;
  }
  const known = current.filter(row => row.kind !== "risk_subtype");
  const types = new Map(known.filter(row => row.kind === "risk_type").map(row => [row.name, row.id]));
  const rows: { kind: ReferenceInput["kind"]; value: string; line: string }[] = [];
  sheet.eachRow((row, index) => {
    if (index === 1) return;
    const line = `Справочники, строка ${index}`;
    const kindCell = row.getCell(kindColumn);
    const valueCell = row.getCell(valueColumn);
    if ([kindCell, valueCell].some(cell => cell.type === ExcelJS.ValueType.Formula)) {
      errors.push(`${line} · Тип или Значение · Замените формулу значением.`);
      return;
    }
    const kindText = kindCell.text.trim();
    const value = valueCell.text.trim();
    if (!kindText && !value || value === "(пример)") return;
    const group = REFERENCE_GROUPS.find(item => item.kind !== "employee" && item.kind === kindFromLabel(kindText));
    if (!group || !value) {
      errors.push(`${line} · Тип или Значение · Заполните оба поля; сотрудники в этом формате не поддерживаются.`);
      return;
    }
    rows.push({ kind: group.kind, value, line });
  });
  for (const { kind, value, line } of rows.filter(item => item.kind !== "risk_subtype")) {
    const existing = known.find(row => row.kind === kind && row.name === value);
    const key = kind === "risk_type" && !existing ? `legacy:${line}` : undefined;
    if (key) types.set(value, key);
    input.push({ kind, line, name: value, ...(key ? { key } : {}), ...(existing ? { id: existing.id, version: existing.version } : {}) });
  }
  for (const { kind, value, line } of rows.filter(item => item.kind === "risk_subtype")) {
    const [type, name, extra] = value.split("|").map(part => part.trim());
    const parent = types.get(type);
    if (!parent || !name || extra !== undefined) {
      errors.push(`${line} · Значение · Для подтипа укажите существующий тип и подтип через разделитель «|».`);
      continue;
    }
    const existing = current.find(row => row.kind === kind && row.parent === parent && row.name === name);
    input.push({ kind, line, parent, name, ...(existing ? { id: existing.id, version: existing.version } : {}) });
  }
}
