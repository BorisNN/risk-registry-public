import { getSql } from "@/lib/db";
import { exchangeError } from "@/lib/registry/exchange-error";
import { fetchAccess } from "@/lib/registry/store";
import { textField } from "./tech";
import { confirmProcessDependency, listIncoming, listOutgoing, listProcessChoices, removeProcessDependency } from "./process-deps-data";

function validated<T>(work: () => T) {
  try { return work(); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
}

async function gate(userId: string, write: boolean) {
  const access = await fetchAccess(userId);
  if (!access.isAdmin && !access.allows["view.processes"]) throw exchangeError(403, "Для вашей роли процессы недоступны");
  if (write && !access.isAdmin && !access.allows["act.edit"]) throw exchangeError(403, "Подтвердить зависимость может тот, кто ведёт карточку");
  return access;
}

export async function readProcessDependencies(userId: string, raw: unknown) {
  await gate(userId, false);
  const processId = validated(() => textField(raw, 80, "Процесс", true));
  const sql = await getSql();
  const [outgoing, incoming, choices] = await Promise.all([
    listOutgoing(sql, processId), listIncoming(sql, processId), listProcessChoices(sql, processId),
  ]);
  return { outgoing, incoming, choices };
}

export async function writeProcessDependency(userId: string, raw: unknown) {
  const access = await gate(userId, true);
  const body = (raw ?? {}) as { processId?: unknown; dependsOnId?: unknown; note?: unknown; remove?: unknown };
  const input = validated(() => ({
    processId: textField(body.processId, 80, "Процесс", true),
    dependsOnId: textField(body.dependsOnId, 80, "Зависимость", true),
    note: textField(body.note ?? "", 500, "Пояснение"),
    remove: body.remove === true,
  }));
  const actor = { id: userId, label: access.label };
  return (await getSql()).transaction((tx) => input.remove
    ? removeProcessDependency(tx, actor, input.processId, input.dependsOnId)
    : confirmProcessDependency(tx, actor, input.processId, input.dependsOnId, input.note));
}
