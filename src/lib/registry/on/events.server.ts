import { getSql } from "@/lib/db";
import { incidentEventAccess } from "@/lib/registry/access";
import { exchangeError, responseFor } from "@/lib/registry/exchange-error";
import { fetchAccess } from "@/lib/registry/store";
import { listTechCodes } from "./tech-data";
import { validated } from "./tech.server";
import { activeEventCodes, eventOverlapMessage, eventTargets, importEventConflicts, importEventNumbers, listEvents, lockEventWrites, saveEvent } from "./events-data";
import { eventWorkbook, parseEventWorkbook } from "./events-import";
import { validateEvent, type ValidEvent } from "./events";

async function eventActor(userId: string) {
  const access = await fetchAccess(userId);
  return { rights: incidentEventAccess(access), actor: { id: userId, label: access.label } };
}

export async function readEvents(userId: string) {
  const { rights } = await eventActor(userId);
  if (!rights.view && !rights.own) throw exchangeError(403, "Для вашей роли события ОН недоступны");
  return listEvents(await getSql(), rights.own ? userId : null, rights.manage);
}

export async function readEventOptions(userId: string) {
  const { rights } = await eventActor(userId);
  if (!rights.manage && !rights.own) throw exchangeError(403, "Для вашей роли регистрация событий ОН недоступна");
  const sql = await getSql();
  const targets = await eventTargets(sql, rights.own ? userId : null);
  const codes = (await listTechCodes(sql)).filter(code => !rights.own || targets.some(target => target.code === code.code));
  return { targets, codes };
}

export async function writeEvent(userId: string, raw: unknown) {
  const { rights, actor } = await eventActor(userId);
  if (!rights.manage && !rights.own) throw exchangeError(403, "Для вашей роли регистрация событий ОН недоступна");
  const row = validated(() => validateEvent(raw, rights.own));
  return (await getSql()).transaction(async tx => {
    await lockEventWrites(tx);
    const targets = await eventTargets(tx, rights.own ? userId : null);
    return saveEvent(tx, actor, row, rights.own, targets);
  });
}

export async function eventTemplate(userId: string) {
  if (!(await eventActor(userId)).rights.manage) throw exchangeError(403, "Для вашей роли импорт событий ОН недоступен");
  return eventWorkbook();
}

function overlaps(a: ValidEvent, b: ValidEvent) {
  return a.code === b.code && a.affectsMetrics && b.affectsMetrics && a.kind !== "other" && b.kind !== "other" &&
    a.startedAt !== a.endedAt && b.startedAt !== b.endedAt &&
    (!a.endedAt || b.startedAt < a.endedAt) && (!b.endedAt || a.startedAt < b.endedAt);
}

export async function importEvents(userId: string, raw: unknown) {
  const { rights, actor } = await eventActor(userId);
  if (!rights.manage) throw exchangeError(403, "Для вашей роли импорт событий ОН недоступен");
  const input = (raw ?? {}) as { filename?: unknown; contentBase64?: unknown; apply?: unknown };
  if (typeof input.apply !== "boolean") throw exchangeError(400, "Укажите режим проверки или загрузки");
  const { apply, filename, contentBase64 } = input;
  const rows = parseEventWorkbook(filename, contentBase64);
  return (await getSql()).transaction(async tx => {
    if (apply) await lockEventWrites(tx);
    else await tx`set transaction isolation level repeatable read read only`;
    const validRows = rows.flatMap(({ event }) => event ? [event] : []);
    const codes = await activeEventCodes(tx, [...new Set(validRows.map(event => event.code))], apply);
    const numbers = await importEventNumbers(tx, [...new Set(validRows.map(event => event.externalNo))]);
    const byNumber = new Map(numbers.map(item => [item.raw, item]));
    const periods = rows.flatMap(({ result, event }) => event && event.kind !== "other" && event.affectsMetrics
      && codes.has(event.code) && !byNumber.get(event.externalNo)?.exists
      ? [{ row: result.row, code: event.code, startedAt: event.startedAt, endedAt: event.endedAt }] : []);
    const conflicts = new Map((await importEventConflicts(tx, periods)).map(item => [item.row, item.id]));
    const accepted: { row: number; event: ValidEvent }[] = [];
    const acceptedNumbers = new Map<string, number>();
    for (const { result, event } of rows) {
      if (!event) continue;
      try {
        if (!codes.has(event.code)) throw exchangeError(400, "Выберите действующий код ТПр");
        const number = byNumber.get(event.externalNo)!;
        if (number.exists) throw exchangeError(409, "Событие с таким внешним номером уже есть");
        const conflict = conflicts.get(result.row);
        if (conflict) throw exchangeError(409, eventOverlapMessage(conflict));
        const duplicate = acceptedNumbers.get(number.normalized);
        if (duplicate !== undefined) throw exchangeError(409, `Внешний номер уже указан в строке ${duplicate}`);
        const overlap = accepted.find(item => overlaps(item.event, event));
        if (overlap) throw exchangeError(409, `Период пересекается со строкой ${overlap.row} по тому же коду ТПр`);
        accepted.push({ row: result.row, event });
        acceptedNumbers.set(number.normalized, result.row);
      } catch (error) {
        const failure = responseFor(error);
        if (failure.status >= 500) throw error;
        result.error = failure.message;
      }
    }
    if (apply && !rows.some(({ result }) => result.error)) {
      for (const { result, event } of rows) {
        if (event) result.id = (await saveEvent(tx, actor, event, false, [], true)).id;
      }
    }
    return { rows: rows.map(({ result }) => result), saved: rows.filter(({ result }) => result.id).length };
  });
}
