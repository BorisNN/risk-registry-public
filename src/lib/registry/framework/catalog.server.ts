import { getSql } from "@/lib/db";
import { fetchAccess } from "@/lib/registry/store";
import { readWorkbook, writeWorkbook } from "@/lib/registry/xlsx";
import { exchangeError } from "@/lib/registry/exchange-error";
import { isFrameworkCode, measureGrid, MEASURE_SHEET, parseMeasureRows, validateMeasure } from "./catalog";
import { listMeasures, saveMeasure } from "./data";

export async function requireCatalogAccess(userId: string, write = false) {
  const access = await fetchAccess(userId);
  if (!access.isAdmin && (write || !access.allows["view.framework"])) {
    throw exchangeError(403, write ? "Справочник меняет администратор" : "Для вашей роли справочник недоступен");
  }
  return access;
}

export async function fetchMeasures(userId: string, code?: unknown) {
  const access = await requireCatalogAccess(userId);
  if (code !== undefined && !isFrameworkCode(code)) throw exchangeError(404, "Документ не найден");
  return listMeasures(await getSql(), code ?? "", access.isAdmin);
}

export async function putMeasure(userId: string, input: unknown, createOnly = false) {
  await requireCatalogAccess(userId, true);
  let row;
  try { row = validateMeasure(input); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
  const saved = await saveMeasure(await getSql(), row, createOnly);
  if (!saved) throw exchangeError(409, "Мера с таким пунктом уже существует");
  return saved;
}

export async function exportMeasures(userId: string) {
  const rows = await fetchMeasures(userId);
  const [columns, ...gridRows] = measureGrid(rows);
  const workbook = writeWorkbook([{ name: MEASURE_SHEET, columns, rows: gridRows }]);
  return { filename: "меры-стандартов.xlsx", mime: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    contentBase64: workbook.toString("base64") };
}

export async function importMeasures(userId: string, file: { filename: string; contentBase64: string }) {
  await requireCatalogAccess(userId, true);
  if (!file || typeof file.filename !== "string" || !file.filename.toLowerCase().endsWith(".xlsx") ||
      typeof file.contentBase64 !== "string" || file.contentBase64.length > 3_000_000) {
    throw exchangeError(400, "Загрузите книгу XLSX размером до 2 МБ");
  }
  const content = Buffer.from(file.contentBase64, "base64");
  if (content.length > 2_000_000) throw exchangeError(413, "Размер книги превышает 2 МБ");
  let sheets;
  try { sheets = readWorkbook(content, 16_000_000); }
  catch { throw exchangeError(400, "Не удалось прочитать книгу XLSX. Проверьте формат и объём данных."); }
  let rows;
  try { rows = parseMeasureRows(sheets[MEASURE_SHEET] ?? []); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
  const sql = await getSql();
  await sql.transaction(async tx => {
    for (const row of rows) await saveMeasure(tx, row);
  });
  return { count: rows.length };
}
