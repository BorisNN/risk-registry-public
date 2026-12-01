import { getSql } from "@/lib/db";
import { onAccess } from "@/lib/registry/access";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { exchangeError } from "@/lib/registry/exchange-error";
import { fetchAccess } from "@/lib/registry/store";
import { codeField, nextQuarter, textField, validateProfile, validateQuarter, type TechCode, type TechTarget } from "./tech";
import { getItSegments, getTechLink, listTechCodes, listTechProfiles, listTechSegments, saveTechCode, saveTechProfile, saveTechSegment, setItSegments, setProcessExtras, setTechLink } from "./tech-data";

export async function accessFor(userId: string, permission: "read" | "write" | "catalog") {
  const access = await fetchAccess(userId);
  if (!onAccess(access)[permission]) throw exchangeError(403, "Для вашей роли действие с данными операционной надёжности недоступно");
  return access;
}

export function validated<T>(work: () => T) {
  try { return work(); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
}

function targetOf(raw: unknown): TechTarget {
  const input = (raw ?? {}) as TechTarget;
  if (input.kind !== "process" && input.kind !== "subprocess") throw new Error("Выберите тип карточки");
  return { kind: input.kind, id: textField(input.id, 80, "Карточка", true) };
}

export function needView(access: Awaited<ReturnType<typeof fetchAccess>>, key: "view.processes" | "view.assets") {
  if (!access.isAdmin && !access.allows[key]) throw exchangeError(403, "Карточка недоступна для вашей роли");
}

export async function readTechCatalog(userId: string) {
  await accessFor(userId, "read");
  const sql = await getSql();
  const [codes, segments] = await Promise.all([listTechCodes(sql), listTechSegments(sql)]);
  return { codes, segments };
}

export async function readTechProfiles(userId: string, raw?: unknown) {
  const access = await accessFor(userId, "read");
  const period = raw === undefined ? nextQuarter(mskToday()) : validated(() => validateQuarter(raw));
  return { period, rows: await listTechProfiles(await getSql(), period, access.isAdmin || access.allows["view.processes"]) };
}

export async function writeTechProfile(userId: string, raw: unknown) {
  const access = await accessFor(userId, "write");
  return (await getSql()).transaction(tx => saveTechProfile(tx, { id: userId, label: access.label }, validated(() => validateProfile(raw))));
}

export async function writeTechCode(userId: string, raw: unknown) {
  const access = await accessFor(userId, "catalog");
  const row = (raw ?? {}) as TechCode & { create: boolean };
  const input = validated(() => {
    if (typeof row.create !== "boolean" || typeof row.active !== "boolean" || !Number.isInteger(row.sortOrder) ||
        row.sortOrder < 0 || row.sortOrder > 1000000) throw new Error("Проверьте статус и порядок кода");
    return { code: codeField(row.code), title: textField(row.title, 240, "Название", true),
      description: textField(row.description, 2000, "Описание"), active: row.active, sortOrder: row.sortOrder };
  });
  return (await getSql()).transaction(tx => saveTechCode(tx, { id: userId, label: access.label }, input, row.create));
}

export async function writeTechSegment(userId: string, raw: unknown) {
  const access = await accessFor(userId, "catalog");
  const row = (raw ?? {}) as { code: string; title: string; description: string };
  const input = validated(() => ({ code: codeField(row.code), title: textField(row.title, 240, "Название", true),
    description: textField(row.description, 2000, "Описание") }));
  return (await getSql()).transaction(tx => saveTechSegment(tx, { id: userId, label: access.label }, input));
}

export async function readTechLink(userId: string, raw: unknown) {
  const access = await accessFor(userId, "read");
  needView(access, "view.processes");
  return getTechLink(await getSql(), validated(() => targetOf(raw)));
}

export async function writeTechLink(userId: string, raw: unknown) {
  const access = await accessFor(userId, "write");
  needView(access, "view.processes");
  const target = validated(() => targetOf(raw));
  const { code, incidentOwnerId } = raw as { code?: unknown; incidentOwnerId?: unknown };
  const next = code === null ? null : validated(() => codeField(code));
  const ownerId = incidentOwnerId == null ? incidentOwnerId : validated(() => textField(incidentOwnerId, 200, "Владелец процесса", true));
  return (await getSql()).transaction(tx => setTechLink(tx, { id: userId, label: access.label }, target, next, ownerId));
}

export async function writeProcessExtras(userId: string, raw: unknown) {
  const access = await accessFor(userId, "write");
  needView(access, "view.processes");
  const body = (raw ?? {}) as { processId?: unknown; extras?: unknown };
  const processId = validated(() => textField(body.processId, 80, "Процесс", true));
  const extras = validated(() => {
    if (!Array.isArray(body.extras) || body.extras.length > 12) throw new Error("Дополнительных кодов не больше двенадцати");
    return [...new Set(body.extras.map((code) => codeField(code)))];
  });
  return (await getSql()).transaction(tx => setProcessExtras(tx, { id: userId, label: access.label }, processId, extras));
}

export async function readItSegments(userId: string, id: unknown) {
  const access = await accessFor(userId, "read");
  needView(access, "view.assets");
  return getItSegments(await getSql(), validated(() => textField(id, 80, "ИТ-объект", true)));
}

export async function writeItSegments(userId: string, raw: unknown) {
  const access = await accessFor(userId, "write");
  needView(access, "view.assets");
  const input = (raw ?? {}) as { id: string; codes: string[] };
  const id = validated(() => textField(input.id, 80, "ИТ-объект", true));
  const codes = validated(() => {
    if (!Array.isArray(input.codes) || input.codes.length > 5) throw new Error("Выберите до пяти технологических участков");
    return [...new Set(input.codes.map(codeField))];
  });
  return (await getSql()).transaction(tx => setItSegments(tx, { id: userId, label: access.label }, id, codes));
}
