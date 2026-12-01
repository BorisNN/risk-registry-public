/**
 * Чтение и запись книг XLSX без внешних программ: ZIP через node:zlib и разбор XML листов.
 * Заменяет прежнюю утилиту на Python (openpyxl), которой нет на хостинге.
 *
 * Чтение повторяет прежнее поведение: первая строка листа — заголовки, значения — текст,
 * даты по формату ячейки — ГГГГ-ММ-ДД, строки-примеры «(пример)» и пустые строки пропускаются.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { deflateRawSync, inflateRawSync } from "node:zlib";

export type SheetGrid = { name: string; columns: string[]; rows: unknown[][] };
export type SheetRows = Record<string, Record<string, string>[]>;

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/** ZIP-архив из файлов (сжатие deflate). */
export function zip(files: { name: string; data: Buffer }[]): Buffer {
  const locals: Buffer[] = [];
  const central: Buffer[] = [];
  let offset = 0;
  // 2024-01-01 00:00 в формате DOS — фиксированная дата делает файл воспроизводимым.
  const dosTime = 0;
  const dosDate = ((2024 - 1980) << 9) | (1 << 5) | 1;
  for (const file of files) {
    const name = Buffer.from(file.name, "utf8");
    const packed = deflateRawSync(file.data);
    const crc = crc32(file.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4);
    local.writeUInt16LE(0x0800, 6);
    local.writeUInt16LE(8, 8);
    local.writeUInt16LE(dosTime, 10);
    local.writeUInt16LE(dosDate, 12);
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(packed.length, 18);
    local.writeUInt32LE(file.data.length, 22);
    local.writeUInt16LE(name.length, 26);
    local.writeUInt16LE(0, 28);
    locals.push(local, name, packed);
    const head = Buffer.alloc(46);
    head.writeUInt32LE(0x02014b50, 0);
    head.writeUInt16LE(20, 4);
    head.writeUInt16LE(20, 6);
    head.writeUInt16LE(0x0800, 8);
    head.writeUInt16LE(8, 10);
    head.writeUInt16LE(dosTime, 12);
    head.writeUInt16LE(dosDate, 14);
    head.writeUInt32LE(crc, 16);
    head.writeUInt32LE(packed.length, 20);
    head.writeUInt32LE(file.data.length, 24);
    head.writeUInt16LE(name.length, 28);
    head.writeUInt32LE(offset, 42);
    central.push(head, name);
    offset += local.length + name.length + packed.length;
  }
  const centralBuf = Buffer.concat(central);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(centralBuf.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, centralBuf, end]);
}

/** Файлы ZIP-архива по оглавлению (central directory). */
export function unzip(data: Buffer, maxUnpackedBytes = 32_000_000): Map<string, Buffer> {
  let end = -1;
  for (let i = data.length - 22; i >= Math.max(0, data.length - 22 - 0xffff); i--) {
    if (data.readUInt32LE(i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error("Файл не похож на книгу XLSX");
  const count = data.readUInt16LE(end + 10);
  if (count > 512) throw new Error("Слишком много файлов в книге");
  let at = data.readUInt32LE(end + 16);
  const files = new Map<string, Buffer>();
  let unpackedBytes = 0;
  for (let i = 0; i < count; i++) {
    if (data.readUInt32LE(at) !== 0x02014b50) throw new Error("Повреждено оглавление книги XLSX");
    const method = data.readUInt16LE(at + 10);
    const packedSize = data.readUInt32LE(at + 20);
    const nameLength = data.readUInt16LE(at + 28);
    const extraLength = data.readUInt16LE(at + 30);
    const commentLength = data.readUInt16LE(at + 32);
    const localAt = data.readUInt32LE(at + 42);
    const name = data.subarray(at + 46, at + 46 + nameLength).toString("utf8");
    const localName = data.readUInt16LE(localAt + 26);
    const localExtra = data.readUInt16LE(localAt + 28);
    const start = localAt + 30 + localName + localExtra;
    const packed = data.subarray(start, start + packedSize);
    const remaining = maxUnpackedBytes - unpackedBytes;
    if (remaining < 1 || data.readUInt32LE(at + 24) > remaining || (method === 0 && packed.length > remaining)) {
      throw new Error("Распакованная книга превышает допустимый размер");
    }
    let contents: Buffer;
    if (method === 0) contents = Buffer.from(packed);
    else if (method === 8) contents = inflateRawSync(packed, { maxOutputLength: remaining });
    else throw new Error("Книга сжата неподдерживаемым способом");
    unpackedBytes += contents.length;
    if (unpackedBytes > maxUnpackedBytes) {
      throw new Error("Распакованная книга превышает допустимый размер");
    }
    files.set(name, contents);
    at += 46 + nameLength + extraLength + commentLength;
  }
  return files;
}

function escapeXml(value: string): string {
  // Управляющие символы недопустимы в XML 1.0 — убираем их, как это делал openpyxl при записи.
  let clean = "";
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code >= 0x20 || code === 0x09 || code === 0x0a || code === 0x0d) clean += char;
  }
  return clean
    .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function unescapeXml(value: string): string {
  return value.replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (_, code: string) => {
    const lower = code.toLowerCase();
    if (lower === "amp") return "&";
    if (lower === "lt") return "<";
    if (lower === "gt") return ">";
    if (lower === "quot") return "\"";
    if (lower === "apos") return "'";
    const n = lower.startsWith("#x") ? parseInt(lower.slice(2), 16) : parseInt(lower.slice(1), 10);
    return Number.isFinite(n) ? String.fromCodePoint(n) : "";
  });
}

function columnName(index: number): string {
  let name = "";
  for (let n = index + 1; n > 0; n = Math.floor((n - 1) / 26)) name = String.fromCharCode(65 + ((n - 1) % 26)) + name;
  return name;
}

function columnIndex(ref: string): number {
  let n = 0;
  for (const char of ref.toUpperCase()) {
    if (char < "A" || char > "Z") break;
    n = n * 26 + (char.charCodeAt(0) - 64);
  }
  return n - 1;
}

function sheetTitle(name: unknown, index: number, used: Set<string>): string {
  let base = String(name ?? "").replace(/[[\]:*?/\\]/g, " ").trim().slice(0, 31) || `Лист${index + 1}`;
  let title = base;
  for (let n = 2; used.has(title.toLowerCase()); n++) title = `${base.slice(0, 31 - String(n).length - 1)} ${n}`;
  used.add(title.toLowerCase());
  base = title;
  return base;
}

/** Книга XLSX: жирные заголовки, ширина колонок по содержимому (12–42 знака), все значения — текст. */
export function writeWorkbook(sheets: SheetGrid[], options?: { numeric?: boolean }): Buffer {
  if (!sheets.length) throw new Error("В книге нет листов");
  const used = new Set<string>();
  const titles = sheets.map((sheet, index) => sheetTitle(sheet.name, index, used));
  const files: { name: string; data: Buffer }[] = [];
  const xml = (text: string) => Buffer.from(`<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${text}`, "utf8");
  files.push({ name: "[Content_Types].xml", data: xml(
    `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">`
    + `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>`
    + `<Default Extension="xml" ContentType="application/xml"/>`
    + `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>`
    + `<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>`
    + sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")
    + `</Types>`) });
  files.push({ name: "_rels/.rels", data: xml(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>`
    + `</Relationships>`) });
  files.push({ name: "xl/workbook.xml", data: xml(
    `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"><sheets>`
    + titles.map((title, i) => `<sheet name="${escapeXml(title)}" sheetId="${i + 1}" r:id="rId${i + 1}"/>`).join("")
    + `</sheets></workbook>`) });
  files.push({ name: "xl/_rels/workbook.xml.rels", data: xml(
    `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">`
    + sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join("")
    + `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>`
    + `</Relationships>`) });
  files.push({ name: "xl/styles.xml", data: xml(
    `<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
    + `<fonts count="2"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font></fonts>`
    + `<fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills>`
    + `<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>`
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>`
    + `<cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>`
    + `<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>`
    + `</styleSheet>`) });
  sheets.forEach((sheet, i) => {
    const grid = [(sheet.columns ?? []).map((value) => String(value ?? "")), ...(sheet.rows ?? []).map((row) => (row ?? []).map((value) => value == null ? "" : options?.numeric && typeof value === "number" && Number.isFinite(value) ? value : String(value)))];
    const width = Math.max(0, ...grid.map((row) => row.length));
    const cols = Array.from({ length: width }, (_, c) => {
      const longest = Math.min(Math.max(12, ...grid.map((row) => String(row[c] ?? "").length)), 42);
      return `<col min="${c + 1}" max="${c + 1}" width="${Math.max(longest + 2, 14)}" customWidth="1"/>`;
    }).join("");
    const rows = grid.map((row, r) => `<row r="${r + 1}">` + row.map((value, c) => {
      const ref = `${columnName(c)}${r + 1}`;
      const style = r === 0 ? ` s="1"` : "";
      if (typeof value === "number") return `<c r="${ref}"><v>${value}</v></c>`;
      return value === "" ? (r === 0 ? `<c r="${ref}"${style}/>` : "")
        : `<c r="${ref}"${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(value)}</t></is></c>`;
    }).join("") + `</row>`).join("");
    files.push({ name: `xl/worksheets/sheet${i + 1}.xml`, data: xml(
      `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">`
      + (cols ? `<cols>${cols}</cols>` : "") + `<sheetData>${rows}</sheetData></worksheet>`) });
  });
  return zip(files);
}

function attr(tag: string, name: string): string | null {
  const match = new RegExp(`\\s${name}="([^"]*)"`).exec(tag) ?? new RegExp(`\\s${name}='([^']*)'`).exec(tag);
  return match ? unescapeXml(match[1]) : null;
}

/** Текст элемента с учётом форматированных фрагментов; фонетические подсказки (rPh) пропускаются. */
function richText(xml: string): string {
  return [...xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "").matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>|<t(?:\s[^>]*)?\/>/g)]
    .map((match) => unescapeXml(match[1] ?? "")).join("");
}

const DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);

function isDateFormat(code: string): boolean {
  const plain = code.replace(/"[^"]*"/g, "").replace(/\[[^\]]*\]/g, "").replace(/\\./g, "").split(";")[0];
  return /[dmyhs]/i.test(plain) && !/^general$/i.test(plain.trim());
}

function dateStyles(styles: string | undefined): boolean[] {
  if (!styles) return [];
  const custom = new Map<number, string>();
  for (const match of styles.matchAll(/<numFmt\b[^>]*>/g)) {
    const id = Number(attr(match[0], "numFmtId"));
    const code = attr(match[0], "formatCode") ?? "";
    custom.set(id, code);
  }
  const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] ?? "";
  return [...xfs.matchAll(/<xf\b[^>]*\/?>/g)].map((match) => {
    const id = Number(attr(match[0], "numFmtId") ?? 0);
    return custom.has(id) ? isDateFormat(custom.get(id)!) : DATE_FORMATS.has(id);
  });
}

function serialToDate(serial: number, date1904: boolean, dateTime: boolean): string {
  let days = Math.floor(serial);
  // В системе 1900 Excel считает несуществующее 29.02.1900; openpyxl сдвигает даты до него на день.
  if (!date1904 && days < 60) days += 1;
  const base = date1904 ? Date.UTC(1904, 0, 1) : Date.UTC(1899, 11, 30);
  const seconds = dateTime ? Math.round((serial - Math.floor(serial)) * 86400) : 0;
  return new Date(base + days * 86400000 + seconds * 1000).toISOString().slice(0, dateTime ? 19 : 10);
}

function resolveTarget(target: string): string {
  if (target.startsWith("/")) return target.slice(1);
  const parts = `xl/${target}`.split("/");
  const out: string[] = [];
  for (const part of parts) {
    if (part === "..") out.pop();
    else if (part && part !== ".") out.push(part);
  }
  return out.join("/");
}

/** Листы книги как строки-объекты по заголовкам первой строки. */
export function readWorkbook(data: Buffer, maxUnpackedBytes?: number, options?: {
  dateTime?: boolean;
  onRow?: (sheet: string, rowNumber: number, item: Record<string, string>) => void;
}): SheetRows {
  const files = unzip(data, maxUnpackedBytes);
  const text = (name: string) => files.get(name)?.toString("utf8");
  const workbook = text("xl/workbook.xml");
  if (!workbook) throw new Error("В книге нет описания листов");
  const date1904 = /<workbookPr\b[^>]*\sdate1904="(1|true)"/.test(workbook);
  const rels = new Map<string, string>();
  for (const match of (text("xl/_rels/workbook.xml.rels") ?? "").matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attr(match[0], "Id");
    const target = attr(match[0], "Target");
    if (id && target) rels.set(id, resolveTarget(target));
  }
  const shared = [...(text("xl/sharedStrings.xml") ?? "").matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)].map((match) => richText(match[1] ?? ""));
  const dates = dateStyles(text("xl/styles.xml"));
  const sheets: SheetRows = {};
  for (const match of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const title = attr(match[0], "name") ?? "";
    const rid = attr(match[0], "r:id");
    const xml = rid ? text(rels.get(rid) ?? "") : undefined;
    const grid = new Map<number, Map<number, string>>();
    for (const rowMatch of (xml ?? "").matchAll(/<row\b([^>]*)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
      const rowNumber = Number(attr(rowMatch[0].slice(0, rowMatch[0].indexOf(">") + 1), "r")) || grid.size + 1;
      const cells = new Map<number, string>();
      let next = 0;
      for (const cellMatch of (rowMatch[2] ?? "").matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
        const open = `<c${cellMatch[1]}>`;
        const ref = attr(open, "r");
        const col = ref ? columnIndex(ref) : next;
        next = col + 1;
        const type = attr(open, "t") ?? "n";
        const body = cellMatch[2] ?? "";
        const raw = /<v>([\s\S]*?)<\/v>/.exec(body)?.[1];
        let value = "";
        if (type === "s") value = shared[Number(raw)] ?? "";
        else if (type === "inlineStr") value = richText(/<is>([\s\S]*?)<\/is>/.exec(body)?.[1] ?? "");
        else if (type === "str" || type === "e") value = unescapeXml(raw ?? "");
        else if (type === "b") value = raw === undefined ? "" : raw === "1" ? "True" : "False";
        else if (raw !== undefined && raw !== "") {
          const number = Number(raw);
          const style = Number(attr(open, "s") ?? 0);
          value = dates[style] && Number.isFinite(number) ? serialToDate(number, date1904, Boolean(options?.dateTime)) : raw;
        }
        cells.set(col, value.trim());
      }
      grid.set(rowNumber, cells);
    }
    const order = [...grid.keys()].sort((a, b) => a - b);
    const items: Record<string, string>[] = [];
    if (order.length) {
      const headerRow = grid.get(order[0])!;
      const headers = [...headerRow.entries()].filter(([, value]) => value).sort((a, b) => a[0] - b[0]);
      for (const rowNumber of order.slice(1)) {
        const cells = grid.get(rowNumber)!;
        const item: Record<string, string> = {};
        for (const [col, header] of headers) item[header] = cells.get(col) ?? "";
        const values = Object.values(item);
        if (values.some((value) => value === "(пример)")) continue;
        if (values.some(Boolean)) {
          items.push(item);
          options?.onRow?.(title, rowNumber, item);
        }
      }
    }
    sheets[title] = items;
  }
  return sheets;
}
