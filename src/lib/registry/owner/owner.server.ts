import { dueLevelFacts } from "@/lib/registry/levels/data";
import { getSql } from "@/lib/db";
import { ownerWorkAccess } from "@/lib/registry/access";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { exchangeError } from "@/lib/registry/exchange-error";
import { validated } from "@/lib/registry/on/tech.server";
import { textField } from "@/lib/registry/on/tech";
import { fetchAccess } from "@/lib/registry/store";
import { ownRecommendation, ownRecommendations, ownerInbox, updateRemediation } from "./data";
import type { RemediationInput } from "./model";

async function scope(userId: string) {
  const access = await fetchAccess(userId);
  const rights = ownerWorkAccess(access);
  if (!rights.owner) throw exchangeError(403, "Очередь предназначена для владельцев процессов и рисков");
  return { access, rights, actor: { id: userId, label: access.label } };
}

export async function readOwnerInbox(userId: string) {
  const { access, rights } = await scope(userId);
  const today = mskToday();
  const sql = await getSql();
  const rows = await ownerInbox(sql, userId, today, {
    bia: Boolean(access.allows["view.bia"] && access.allows["act.bia"]),
    bcp: Boolean(access.allows["view.bcp"] && access.allows["act.bcp"]),
    remediation: rights.remediate, confirm: rights.confirm,
    attestation: Boolean(access.allows["view.controls"] && access.allows["view.processes"] && access.allows["act.control_attest"]),
  });
  const levelFacts = access.allows["view.processes"] ? await dueLevelFacts(sql, userId, today) : [];
  const all = [...rows, ...levelFacts.map(task => ({ ...task, kind: "level" as const }))];
  all.sort((a, b) => Number(b.overdue) - Number(a.overdue) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.key.localeCompare(b.key));
  return { rows: all, today };
}

export async function readOwnerRecommendations(userId: string, id?: unknown) {
  const { rights } = await scope(userId);
  if (!rights.remediate) throw exchangeError(403, "Для вашей роли рекомендации недоступны");
  const sql = await getSql();
  if (id === undefined) return { rows: await ownRecommendations(sql, userId), selected: null };
  const key = validated(() => textField(id, 80, "Рекомендация", true));
  const selected = await ownRecommendation(sql, userId, key);
  if (!selected) throw exchangeError(404, "Рекомендация недоступна");
  return { rows: [], selected };
}

export async function writeOwnerRecommendation(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  if (!rights.remediate) throw exchangeError(403, "Для вашей роли исполнение рекомендации недоступно");
  const row = (raw ?? {}) as { id?: unknown; status?: unknown; note?: unknown };
  const input = validated<RemediationInput>(() => {
    if (row.status !== "В работе" && row.status !== "Выполнена") throw new Error("Выберите статус исполнения");
    return { id: textField(row.id, 80, "Рекомендация", true), status: row.status,
      note: textField(row.note ?? "", 2000, "Комментарий к исполнению", row.status === "Выполнена") };
  });
  return (await getSql()).transaction(tx => updateRemediation(tx, actor, input));
}
