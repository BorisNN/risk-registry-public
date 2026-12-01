import { getSql } from "@/lib/db";
import { canReadRecommendations, consolidationAccess, continuityAccess, resilienceAccess } from "@/lib/registry/access";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { exchangeError } from "@/lib/registry/exchange-error";
import { validated } from "@/lib/registry/on/tech.server";
import { textField } from "@/lib/registry/on/tech";
import { fetchAccess } from "@/lib/registry/store";
import { canEditExercise, exerciseResult, listExercises, saveExercise } from "./exercise-data";
import { positiveId, validateExercise, validatePlan } from "./model";
import { approvedContinuityChoices, continuityProcesses, listContinuity, saveContinuity, stepContinuity } from "./plan-data";
import { readRollup, saveRollup, saveSequence, approveRollup } from "./consolidation-data";

async function scope(userId: string) {
  const access = await fetchAccess(userId);
  const rights = continuityAccess(access);
  if (!rights.view) throw exchangeError(403, "Для вашей роли планы непрерывности недоступны");
  return { access, rights, actor: { id: userId, label: access.label } };
}

export async function readContinuity(userId: string) {
  const { rights, access, actor } = await scope(userId);
  const sql = await getSql();
  const own = rights.owner ? userId : null;
  const [rows, processes] = await Promise.all([listContinuity(sql, own), continuityProcesses(sql, own, resilienceAccess(access).view)]);
  return { rows, processes, actorId: actor.id };
}

export async function writeContinuity(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  const input = validated(() => validatePlan(raw));
  return (await getSql()).transaction(tx => saveContinuity(tx, actor, rights, input));
}

export async function changeContinuity(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  const row = (raw ?? {}) as { id?: unknown; action?: unknown; comment?: unknown };
  const input = validated(() => ({ id: positiveId(row.id), action: textField(row.action, 25, "Действие", true),
    note: textField(row.comment ?? "", 4000, "Комментарий") }));
  return (await getSql()).transaction(tx => stepContinuity(tx, actor, rights, input.id, input.action, input.note));
}

export async function readConsolidation(userId: string) {
  const { access } = await scope(userId);
  if (!consolidationAccess(access).view) throw exchangeError(403, "Для просмотра общего плана нужен доступ к BIA, процессам и ИТ-активам");
  return readRollup(await getSql());
}

export async function writeConsolidation(userId: string, raw: unknown) {
  const { access, actor } = await scope(userId);
  if (!consolidationAccess(access).manage) throw exchangeError(403, "Для вашей роли изменение общего плана недоступно");
  const body = (raw ?? {}) as { title?: unknown; action?: unknown; id?: unknown; sequence?: unknown; conflicts?: unknown };
  const action = body.action === "approve" || body.action === "sequence" ? body.action : "record";
  return (await getSql()).transaction(async (tx) => {
    if (action === "approve") return approveRollup(tx, actor, validated(() => positiveId(body.id)));
    if (action === "sequence") return saveSequence(tx, actor, validated(() => positiveId(body.id)), body.sequence, body.conflicts);
    const title = validated(() => textField(body.title ?? "Состав локальных планов", 200, "Название", true));
    return saveRollup(tx, actor, title);
  });
}

export async function readContinuityChoices(userId: string) {
  const { rights } = await scope(userId);
  if (!rights.exercise) throw exchangeError(403, "Для вашей роли планирование испытаний недоступно");
  return approvedContinuityChoices(await getSql());
}

export async function readExercises(userId: string, lineId?: unknown) {
  const { rights, access } = await scope(userId);
  if (!rights.calendar) throw exchangeError(403, "Для вашей роли календарь испытаний недоступен");
  const sql = await getSql();
  if (lineId !== undefined) {
    const id = validated(() => positiveId(lineId));
    const [results, recommendations, canEdit] = await Promise.all([
      exerciseResult(sql, id),
      canReadRecommendations(access)
        ? sql<{ id: string; title: string; status: string }>`select id, title, status from recommendations
            where continuity_line_id = ${id} and archived_at is null order by updated_at desc, id` : [],
      rights.exercise && canEditExercise(sql, id),
    ]);
    return { rows: [], result: results[0] ?? null, recommendations, canEdit, today: mskToday() };
  }
  return { rows: await listExercises(sql), result: null, recommendations: [], canEdit: false, today: mskToday() };
}

export async function writeExercise(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  if (!rights.exercise) throw exchangeError(403, "Для вашей роли редактирование испытаний недоступно");
  const input = validated(() => validateExercise(raw, mskToday()));
  return (await getSql()).transaction(tx => saveExercise(tx, actor, input));
}
