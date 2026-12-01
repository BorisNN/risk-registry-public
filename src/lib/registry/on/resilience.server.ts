import { getSql } from "@/lib/db";
import { resilienceAccess } from "@/lib/registry/access";
import { fetchAccess } from "@/lib/registry/store";
import { exchangeError } from "@/lib/registry/exchange-error";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { biaProcesses, listBia, saveBiaDraft, stepBia } from "./bia-data";
import { eventTargetCodes } from "./events-data";
import { onMetrics } from "./metrics-data";
import { canViewBiaDependency, dateOnly, PERIOD_MONTH, transition, validateBia, validateThreshold, type BiaDependencyAccess, type BiaRow, type ReportPeriod } from "./resilience";
import { listTechCodes } from "./tech-data";
import { textField } from "./tech";
import { validated } from "./tech.server";
import { listThresholds, saveThreshold, stepThreshold, thresholdRtos } from "./threshold-data";

async function scopeFor(userId: string) {
  const access = await fetchAccess(userId);
  const rights = resilienceAccess(access);
  if (!rights.view) throw exchangeError(403, "Для вашей роли раздел недоступен");
  return { rights, actor: { id: userId, label: access.label }, access };
}

function biaDependencyAccess(access: Awaited<ReturnType<typeof fetchAccess>>): BiaDependencyAccess {
  return {
    processes: Boolean(access.isAdmin || access.allows["view.processes"]),
    assets: Boolean(access.isAdmin || access.allows["view.assets"]),
  };
}

function visibleBiaRows(rows: BiaRow[], access: BiaDependencyAccess) {
  return rows.map(row => ({
    ...row,
    dependencies: Array.isArray(row.dependencies)
      ? row.dependencies.filter(dependency => canViewBiaDependency(access, dependency.kind)) : [],
  }));
}

export async function readBia(userId: string) {
  const { rights, access, actor } = await scopeFor(userId);
  const sql = await getSql();
  const own = rights.owner ? userId : null;
  const dependencyAccess = biaDependencyAccess(access);
  const [rows, processes, dependencies, assets] = await Promise.all([
    listBia(sql, own), biaProcesses(sql, own),
    dependencyAccess.processes ? sql<{ id: string; name: string }>`select id, name from processes where archived_at is null order by name, id` : [],
    dependencyAccess.assets ? sql<{ id: string; name: string }>`select id, name from it_systems where archived_at is null order by name, id` : [],
  ]);
  return { rows: visibleBiaRows(rows, dependencyAccess), processes, dependencies, assets, dependencyAccess, actorId: actor.id, today: mskToday() };
}

export async function readProcessBia(userId: string, raw: unknown) {
  const { rights, access } = await scopeFor(userId);
  const id = validated(() => textField(raw, 80, "Процесс", true));
  return visibleBiaRows(await listBia(await getSql(), rights.owner ? userId : null, id), biaDependencyAccess(access));
}

export async function writeBia(userId: string, raw: unknown) {
  const { rights, actor, access } = await scopeFor(userId);
  if (!rights.author) throw exchangeError(403, "Черновик BIA заполняет владелец процесса");
  const input = validated(() => validateBia(raw));
  if (input.assessedOn > mskToday()) throw exchangeError(400, "Дата оценки не может быть позже сегодняшней");
  return (await getSql()).transaction(tx => saveBiaDraft(tx, actor, input, biaDependencyAccess(access)));
}

export async function actBia(userId: string, raw: unknown) {
  const { rights, actor } = await scopeFor(userId);
  const input = validated(() => transition(raw));
  return (await getSql()).transaction(tx => stepBia(tx, actor, rights, input));
}

export async function readThresholds(userId: string) {
  const { rights } = await scopeFor(userId);
  if (!rights.owner && !rights.metrics) throw exchangeError(403, "Для вашей роли пороги ОН недоступны");
  const sql = await getSql();
  const codes = rights.owner ? await eventTargetCodes(sql, userId) : [];
  const rows = await listThresholds(sql, rights.owner ? userId : null, codes);
  const [choices, rtos] = rights.draftThreshold ? await Promise.all([listTechCodes(sql), thresholdRtos(sql)]) : [[], []];
  return { rows, codes: choices, rtos, today: mskToday() };
}

export async function writeThreshold(userId: string, raw: unknown) {
  const { rights, actor } = await scopeFor(userId);
  if (!rights.draftThreshold) throw exchangeError(403, "Черновики порогов готовит СУРиВК");
  const input = validated(() => validateThreshold(raw));
  return (await getSql()).transaction(tx => saveThreshold(tx, actor, input));
}

export async function actThreshold(userId: string, raw: unknown) {
  const { rights, actor } = await scopeFor(userId);
  if (!rights.owner && !rights.metrics) throw exchangeError(403, "Для вашей роли пороги ОН недоступны");
  const input = validated(() => transition(raw));
  return (await getSql()).transaction(async tx => stepThreshold(tx, actor, rights, rights.owner ? await eventTargetCodes(tx, userId) : [], input));
}

export async function readMetrics(userId: string, raw?: unknown) {
  const { rights } = await scopeFor(userId);
  if (!rights.metrics) throw exchangeError(403, "Для вашей роли показатели ОН недоступны");
  const input = (raw ?? {}) as { asOf?: unknown; period?: unknown };
  const period = input.period as ReportPeriod | undefined;
  if (period !== undefined && !Object.hasOwn(PERIOD_MONTH, period)) throw exchangeError(400, "Выберите отчётный период");
  const asOf = input.asOf === undefined ? mskToday() : validated(() => dateOnly(input.asOf, "Дата расчёта"));
  if (period && asOf !== new Date(Date.UTC(Number(asOf.slice(0, 4)), PERIOD_MONTH[period], 0)).toISOString().slice(0, 10)) {
    throw exchangeError(400, "Для отчётного периода укажите дату его окончания");
  }
  return onMetrics(await getSql(), asOf, period);
}
