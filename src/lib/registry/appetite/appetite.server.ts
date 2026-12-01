import { getSql } from "@/lib/db";
import { appetiteAccess } from "@/lib/registry/access";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { refreshAppetiteSignals } from "@/lib/registry/audit/signals";
import { exchangeError } from "@/lib/registry/exchange-error";
import { validated } from "@/lib/registry/on/tech.server";
import { textField } from "@/lib/registry/on/tech";
import { fetchAccess } from "@/lib/registry/store";
import { canReportKri, listKriFacts, saveKriFact } from "./fact-data";
import { integerId, validateFact, validateLimit, validateVersion } from "./model";
import { closeAppetiteSignal, listAppetiteSignals } from "./signal-data";
import { activeVersion, appetiteOptions, listVersions, removeLimit, saveLimit, saveVersion, stepVersion } from "./version-data";

async function scope(userId: string) {
  const access = await fetchAccess(userId);
  return { access, rights: appetiteAccess(access), actor: { id: userId, label: access.label } };
}

function requireRight(right: boolean) {
  if (!right) throw exchangeError(403, "Для вашей роли действие недоступно");
}

export async function readAppetite(userId: string) {
  const { rights, access } = await scope(userId);
  requireRight(rights.view);
  const sql = await getSql();
  const today = mskToday();
  const [versions, options, active] = await Promise.all([listVersions(sql), appetiteOptions(sql, access.allows), activeVersion(sql, today)]);
  return { versions, options, activeId: active?.id ?? null, today };
}

export async function writeAppetite(userId: string, raw: unknown) {
  const { actor, rights } = await scope(userId);
  requireRight(rights.edit);
  const input = validated(() => validateVersion(raw));
  return (await getSql()).transaction(tx => saveVersion(tx, actor, input));
}

export async function writeAppetiteLimit(userId: string, raw: unknown) {
  const { actor, rights, access } = await scope(userId);
  requireRight(rights.edit);
  const body = (raw ?? {}) as { versionId?: unknown; limit?: unknown; removeId?: unknown };
  const id = validated(() => integerId(body.versionId));
  const sql = await getSql();
  if (body.removeId !== undefined) {
    const limitId = validated(() => integerId(body.removeId));
    return sql.transaction(tx => removeLimit(tx, actor, id, limitId));
  }
  const limit = validated(() => validateLimit(body.limit));
  const grants = { risk_type: "view.risks", process: "view.processes", tech_process: "view.on_report", kri: "view.kri" } as const;
  requireRight(access.isAdmin || Boolean(access.allows[grants[limit.scope]]));
  return sql.transaction(tx => saveLimit(tx, actor, id, limit));
}

export async function changeAppetite(userId: string, raw: unknown) {
  const { actor, rights } = await scope(userId);
  requireRight(rights.edit || rights.approve);
  const body = (raw ?? {}) as { id?: unknown; action?: unknown; comment?: unknown };
  const input = validated(() => ({ id: integerId(body.id), action: textField(body.action, 30, "Действие", true),
    comment: textField(body.comment ?? "", 2000, "Комментарий") }));
  const today = mskToday();
  return (await getSql()).transaction(async tx => {
    const result = await stepVersion(tx, actor, rights, input, today);
    if (input.action === "approve") await refreshAppetiteSignals(tx, today);
    return result;
  });
}

export async function readKriFactCard(userId: string, raw: unknown) {
  const { rights, access } = await scope(userId);
  requireRight(Boolean(access.allows["view.kri"]) || rights.fact || rights.view);
  const kriId = validated(() => textField(raw, 80, "КИР", true));
  const sql = await getSql();
  const allowed = rights.fact && await canReportKri(sql, kriId, rights.factAll ? null : userId);
  return { ...await listKriFacts(sql, kriId, mskToday()), editable: allowed };
}

export async function writeKriFact(userId: string, raw: unknown) {
  const { actor, rights } = await scope(userId);
  requireRight(rights.fact);
  const input = validated(() => validateFact(raw));
  const today = mskToday();
  return (await getSql()).transaction(async tx => {
    const saved = await saveKriFact(tx, actor, input, rights.factAll, today);
    await refreshAppetiteSignals(tx, today);
    return saved;
  });
}

export async function readAppetiteSignals(userId: string, history = false) {
  const { rights } = await scope(userId);
  requireRight(rights.view);
  return (await getSql()).transaction(async tx => {
    await refreshAppetiteSignals(tx, mskToday());
    return listAppetiteSignals(tx, history);
  });
}

export async function resolveAppetiteSignal(userId: string, raw: unknown) {
  const { actor, rights } = await scope(userId);
  requireRight(rights.close);
  const body = (raw ?? {}) as { id?: unknown; note?: unknown };
  const { id, note } = validated(() => ({ id: integerId(body.id), note: textField(body.note, 2000, "Комментарий к закрытию", true) }));
  return (await getSql()).transaction(tx => closeAppetiteSignal(tx, actor, id, note));
}
