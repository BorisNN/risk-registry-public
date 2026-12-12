export function csvCell(value: string | number | null) {
  const plain = value == null ? "" : String(value);
  const safe = typeof value === "string" && /^(?:[\t\r\n]|\s*[=+@-])/.test(plain) ? "'" + plain : plain;
  return '"' + safe.replaceAll('"', '""') + '"';
}
