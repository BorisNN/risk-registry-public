import { format } from "date-fns";
import { ru } from "date-fns/locale";

export function formatWhen(value: string | Date | null | undefined): string {
  if (!value) return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return format(date, "d MMM yyyy, HH:mm", { locale: ru });
}

export function downloadCsv(filename: string, columns: string[], rows: string[][]) {
  const esc = (cell: string) => `"${cell.replaceAll('"', '""')}"`;
  const body = [columns, ...rows].map((row) => row.map((cell) => esc(cell ?? "")).join(";")).join("\n");
  const blob = new Blob([`\uFEFF${body}`], { type: "text/csv;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

export function downloadBase64(filename: string, contentBase64: string, mime: string) {
  const binary = atob(contentBase64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
  const blob = new Blob([bytes], { type: mime });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}
export function assessedLine(label: string, on: string | undefined, prev: string | undefined): string {
  if (!on && !prev) return `${label}: ещё не было`;
  return `${label}: ${on || "—"}${prev ? ` · предыдущая ${prev}` : ""}`;
}

export function messageOf(error: unknown): string {
  if (error instanceof Error && error.message) return error.message;
  return "Не удалось выполнить действие";
}

export function dictValues(dictionaries: { kind: string; value: string }[] | undefined, kind: string): string[] {
  return (dictionaries ?? []).filter((item) => item.kind === kind).map((item) => item.value);
}

export const FREQUENCY_HINT = "«Ежедневно» и «ежедневный» — одно значение, так же для недели, месяца, квартала и года. «По событию», «по запросу» и «по заявке» не объединяются.";

export function dictChoices(
  dictionaries: { kind: string; value: string }[] | undefined,
  kind: string,
  current = "",
  aliases: { kind: string; alias: string; canonical: string }[] = [],
): string[] {
  const values = dictValues(dictionaries, kind);
  const mine = aliases.filter((item) => item.kind === kind);
  const aliasOf = new Set(mine.map((item) => item.alias));
  const kept = values.filter((value) => value === current || !aliasOf.has(value));
  for (const item of mine) {
    if (!kept.includes(item.canonical)) kept.push(item.canonical);
  }
  if (current && !kept.includes(current)) kept.unshift(current);
  return kept;
}

export type PathNode = { id: string; parentId?: string; parentSubId?: string; name: string; code?: string };

/** Путь подпроцесса: код ТПр, процесс и все родители. Обход не обрезается раньше 32 уровней. */
export function subprocessPath(
  rows: PathNode[],
  processes: { id: string; name: string }[],
  id: string,
): string {
  const byId = new Map(rows.map((row) => [row.id, row]));
  const names: string[] = [];
  const guard = new Set<string>();
  let cursor = byId.get(id);
  const code = (cursor?.code || "").trim();
  let depth = 0;
  while (cursor && !guard.has(cursor.id) && depth < 40) {
    guard.add(cursor.id);
    names.push(cursor.name);
    cursor = cursor.parentSubId ? byId.get(cursor.parentSubId) : undefined;
    depth += 1;
  }
  names.reverse();
  const parentId = byId.get(id)?.parentId ?? "";
  const processName = processes.find((item) => item.id === parentId)?.name ?? "";
  const path = [processName, ...names].filter(Boolean).join(" › ");
  return code ? `${code} · ${path}` : path;
}
