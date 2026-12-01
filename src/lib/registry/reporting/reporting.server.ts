import { logDecision, type Sql } from "../audit/programs";
import { confirmReportRow, ownerReportRows, packConfirmStats } from "./confirm-data";
import { listOverrides, overrideCell, validateOverride } from "./override-data";
import { getSql } from "@/lib/db";
import { canReadRecommendations, continuityAccess, onAccess, ownerWorkAccess } from "@/lib/registry/access";
import { fetchAccess } from "@/lib/registry/store";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { exchangeError } from "@/lib/registry/exchange-error";
import { validated } from "@/lib/registry/on/tech.server";
import { textField } from "@/lib/registry/on/tech";
import { dateOnly } from "@/lib/registry/on/resilience";
import { listTechCodes } from "@/lib/registry/on/tech-data";
import { getPack, listPacks, savePack, stepPack } from "./report-data";
import { export0420721, exportStress, type ReportFormat } from "./report-export";
import { lastCompletedPeriod, validatePack } from "./report-model";
import { archiveStress, listStress, saveStress } from "./stress-data";
import { listFindings, listProtocols, listRuns, markFindingReview, saveFinding, saveProtocol, saveRun } from "./stress-run-data";
import { reportId, validateStress } from "./stress-model";
import { queueAcceptanceSignal, signalRegisteredDocument } from "@/lib/registry/acceptance-signal";

async function scope(userId: string) {
  const access = await fetchAccess(userId);
  const on = onAccess(access);
  if (!on.read) throw exchangeError(403, "Для вашей роли раздел недоступен");
  return { access, rights: { edit: on.write, approve: access.role === "eio" && Boolean(access.allows["act.report_pack.final"]) },
    actor: { id: userId, label: access.label } };
}

function requireEdit(edit: boolean) {
  if (!edit) throw exchangeError(403, "Для вашей роли изменение данных недоступно");
}

function stressLinkAccess(access: Awaited<ReturnType<typeof fetchAccess>>) {
  const see = (key: string) => Boolean(access.isAdmin || access.allows[key]);
  return {
    recommendationId: canReadRecommendations(access),
    planId: see("view.bcp"),
    riskId: see("view.risks"),
    documentId: see("act.accept") || see("view.risks"),
    appetiteVersionId: see("view.appetite"),
    processId: see("view.processes"),
    systemId: see("view.assets"),
  };
}

async function readStressScenarios(sql: Sql, visible: ReturnType<typeof stressLinkAccess>) {
  const [rows, processes] = await Promise.all([
    listStress(sql),
    visible.processId ? sql<{ id: string; name: string }>`select id, name from processes where archived_at is null order by name, id` : [],
  ]);
  return {
    rows: rows.map(row => ({
      ...row,
      processIds: visible.processId ? row.processIds : [],
      appetiteVersion: visible.appetiteVersionId ? row.appetiteVersion : null,
    })),
    processes,
  };
}

export async function readStress(userId: string) {
  const { access } = await scope(userId);
  const sql = await getSql();
  const visible = stressLinkAccess(access);
  const canViewExercises = continuityAccess(access).calendar;
  const [scenarios, codes, runs, protocols, findings, risks, systems, plans, recommendations, appetites, documents] = await Promise.all([
    readStressScenarios(sql, visible),
    listTechCodes(sql),
    listRuns(sql),
    listProtocols(sql),
    listFindings(sql),
    visible.riskId ? sql<{ id: string; name: string }>`select id, name from risks where archived_at is null order by name, id limit 200` : [],
    visible.systemId ? sql<{ id: string; name: string }>`select id, name from it_systems where archived_at is null order by name, id limit 200` : [],
    visible.planId ? sql<{ id: number; name: string }>`select id, title as name from continuity_plans where status <> 'archived' and not is_template order by title, id limit 200` : [],
    visible.recommendationId ? sql<{ id: string; name: string }>`select id, title as name from recommendations where archived_at is null order by title, id limit 200` : [],
    visible.appetiteVersionId ? sql<{ id: number; name: string }>`select id, title || ' · v' || version as name from risk_appetite_versions order by version desc limit 50` : [],
    visible.documentId
      ? sql<{ id: string; name: string }>`select id, number || ' · ' || title as name from acceptance_documents order by created_at desc limit 100` : [],
  ]);
  const visibleFindings = findings.map(finding => ({
    ...finding,
    recommendationId: visible.recommendationId ? finding.recommendationId : "",
    planId: visible.planId ? finding.planId : null,
    riskId: visible.riskId ? finding.riskId : "",
    documentId: visible.documentId ? finding.documentId : "",
    appetiteVersionId: visible.appetiteVersionId ? finding.appetiteVersionId : null,
    processId: visible.processId ? finding.processId : "",
    systemId: visible.systemId ? finding.systemId : "",
    reviewNote: ((!visible.riskId && finding.riskId) || (!visible.documentId && finding.documentId)) ? "" : finding.reviewNote,
  }));
  return {
    ...scenarios, codes,
    runs: canViewExercises ? runs : runs.map(run => ({ ...run, exerciseLineId: null })),
    protocols: visible.appetiteVersionId ? protocols : protocols.map(protocol => ({
      ...protocol, appetiteVersionId: null, appetiteLabel: "",
    })),
    findings: visibleFindings, links: { risks, systems, plans, recommendations, appetites, documents },
    canViewProcesses: visible.processId, canViewExercises, today: mskToday(),
  };
}

export async function writeStress(userId: string, raw: unknown) {
  const { rights, actor, access } = await scope(userId);
  requireEdit(rights.edit);
  const input = (raw ?? {}) as { archive?: unknown; id?: unknown };
  const sql = await getSql();
  if (input.archive === true) {
    requireEdit(access.isAdmin || Boolean(access.allows["act.archive"]));
    const id = validated(() => reportId(input.id));
    return sql.transaction(tx => archiveStress(tx, actor, id));
  }
  const canViewProcesses = stressLinkAccess(access).processId;
  const row = validated(() => validateStress(raw, mskToday(), !canViewProcesses));
  if (row.processIds.length && !canViewProcesses) throw exchangeError(403, "Для вашей роли процессы недоступны");
  return sql.transaction(tx => saveStress(tx, actor, row, canViewProcesses));
}

function minutesOrNull(value: unknown) {
  if (value == null || value === "") return null;
  const number = typeof value === "string" && /^\d+$/.test(value.trim()) ? Number(value) : value;
  if (typeof number !== "number" || !Number.isInteger(number) || number < 0 || number > 527040) {
    throw new Error("Проверьте длительность в минутах");
  }
  return number;
}

function evidenceOf(raw: unknown) {
  if (raw == null) return [];
  if (!Array.isArray(raw) || raw.length > 20) throw new Error("Проверьте список «Ссылки»");
  return [...new Set(raw.map((value) => textField(value, 500, "Ссылка", true)))];
}

function recordedStressDate(raw: unknown, label: string) {
  if (raw == null || raw === "") return "";
  const date = dateOnly(raw, label);
  if (date > mskToday()) throw new Error(`«${label}» не может быть позже сегодняшней даты`);
  return date;
}

function stressExerciseLineId(raw: unknown) {
  if (raw == null || raw === "") return null;
  const number = typeof raw === "string" && /^[1-9][0-9]{0,9}$/.test(raw.trim()) ? Number(raw) : raw;
  return reportId(number);
}

export async function writeStressRun(userId: string, raw: unknown) {
  const { access, rights, actor } = await scope(userId);
  requireEdit(rights.edit);
  const body = (raw ?? {}) as Record<string, unknown>;
  const row = validated(() => ({
    scenarioId: reportId(body.scenarioId),
    conductedOn: recordedStressDate(body.conductedOn, "Дата прогона"),
    kind: textField(body.kind, 20, "Вид прогона", true),
    perimeter: textField(body.perimeter ?? "", 2000, "Периметр"),
    downtimeMinutes: minutesOrNull(body.downtimeMinutes),
    recoveryMinutes: minutesOrNull(body.recoveryMinutes),
    lossNote: textField(body.lossNote ?? "", 2000, "Потери"),
    methodNote: textField(body.methodNote ?? "", 2000, "Метод"),
    expert: body.expert !== false,
    breach: body.breach === true || body.breach === false ? body.breach : null,
    uncertainty: textField(body.uncertainty ?? "", 2000, "Неопределённость"),
    result: textField(body.result ?? "", 8000, "Результат"),
    exerciseLineId: stressExerciseLineId(body.exerciseLineId),
  }));
  if (row.exerciseLineId != null && !continuityAccess(access).calendar) {
    throw exchangeError(403, "Для вашей роли календарь испытаний недоступен");
  }
  return (await getSql()).transaction((tx) => saveRun(tx, actor, row));
}

export async function writeStressProtocol(userId: string, raw: unknown) {
  const { access, rights, actor } = await scope(userId);
  requireEdit(rights.edit);
  const body = (raw ?? {}) as Record<string, unknown>;
  const row = validated(() => ({
    runId: reportId(body.runId),
    number: textField(body.number ?? "", 80, "Номер"),
    decidedOn: recordedStressDate(body.decidedOn, "Дата протокола"),
    participants: textField(body.participants ?? "", 2000, "Участники"),
    course: textField(body.course ?? "", 8000, "Ход"),
    evidence: evidenceOf(body.evidence),
    itNote: textField(body.itNote ?? "", 2000, "Заключение ИТ"),
    isNote: textField(body.isNote ?? "", 2000, "Заключение ИБ"),
    surNote: textField(body.surNote ?? "", 2000, "Вывод СУР"),
    decisions: textField(body.decisions ?? "", 4000, "Решения"),
    reviewOn: textField(body.reviewOn ?? "", 40, "Пересмотр"),
    origin: body.origin === "external" ? "external" : "system",
    fileUrl: textField(body.fileUrl ?? "", 500, "Ссылка"),
    approve: body.approve === true,
  }));
  const saved = await (await getSql()).transaction((tx) => saveProtocol(tx, actor, row));
  return { ...saved, appetiteVersionId: stressLinkAccess(access).appetiteVersionId ? saved.appetiteVersionId : null };
}

function optionalText(value: unknown) {
  if (value == null || value === "") return null;
  return textField(value, 80, "Связь", true);
}

function optionalReportId(value: unknown) {
  if (value == null || value === "") return null;
  return reportId(value);
}

export async function writeStressFinding(userId: string, raw: unknown) {
  const { access, rights, actor } = await scope(userId);
  requireEdit(rights.edit);
  const body = (raw ?? {}) as Record<string, unknown>;
  const row = validated(() => {
    const input = {
      protocolId: reportId(body.protocolId),
      note: textField(body.note, 4000, "Недостаток", true),
      recommendationId: optionalText(body.recommendationId),
      planId: optionalReportId(body.planId),
      riskId: optionalText(body.riskId),
      documentId: optionalText(body.documentId),
      appetiteVersionId: optionalReportId(body.appetiteVersionId),
      processId: optionalText(body.processId),
      systemId: optionalText(body.systemId),
    };
    if (!input.recommendationId && input.planId == null && !input.riskId && !input.documentId && input.appetiteVersionId == null && !input.processId && !input.systemId) {
      throw new Error("Укажите существующие мероприятие, план, риск, документ пересмотра, версию аппетита, процесс или систему");
    }
    return input;
  });
  const visible = stressLinkAccess(access);
  for (const field of Object.keys(visible) as (keyof typeof visible)[]) {
    if (row[field] != null && !visible[field]) throw exchangeError(403, "Для вашей роли связанная карточка недоступна");
  }
  const sql = await getSql();
  return sql.transaction(async (tx) => {
    const saved = await saveFinding(tx, actor, row);
    const riskSignal = saved.riskId ? await queueAcceptanceSignal(tx, actor, { reason: "stress", sourceKey: `stress:${saved.id}`, riskIds: [saved.riskId] }) : [];
    const documentSignal = saved.documentId ? await signalRegisteredDocument(tx, actor, { documentId: saved.documentId, reason: "stress", sourceKey: `stress-doc:${saved.id}` }) : { opened: false };
    const reviewNote = riskSignal.length || documentSignal.opened
      ? "Сигнал пересмотра записан. Срок принятия не продлён и акцепт не создан."
      : "Связь записана. Задача пересмотра не открыта: нет зарегистрированного документа либо документ не выбран.";
    await markFindingReview(tx, saved.id, reviewNote);
    return { id: saved.id, reviewNote };
  });
}

export async function downloadStressProtocol(userId: string, raw: unknown) {
  const { access } = await scope(userId);
  const canViewAppetite = stressLinkAccess(access).appetiteVersionId;
  const id = validated(() => reportId(raw));
  const sql = await getSql();
  const protocol = (await sql<{
    number: string; status: string; origin: string; participants: string; course: string; decisions: string;
    appetiteLabel: string | null; methodSnapshot: string; comparisonSnapshot: string; scenarioTitle: string;
  }>`
    select p.number, p.status, p.origin, p.participants, p.course, p.decisions,
      case when ${canViewAppetite} then p.appetite_label end as "appetiteLabel",
      p.method_snapshot as "methodSnapshot", p.comparison_snapshot as "comparisonSnapshot",
      s.title as "scenarioTitle"
    from stress_protocols p
    join stress_runs r on r.id = p.run_id
    join stress_scenarios s on s.id = r.scenario_id
    where p.id = ${id} and s.archived_at is null
  `)[0];
  if (!protocol) throw exchangeError(404, "Протокол не найден");
  const { protocolPdf } = await import("./protocol-pdf.ts");
  const bytes = await protocolPdf(protocol);
  return { filename: `protokol-${protocol.number || id}.pdf`, contentBase64: Buffer.from(bytes).toString("base64"), mime: "application/pdf" };
}

export async function downloadStress(userId: string) {
  const { access } = await scope(userId);
  const data = await readStressScenarios(await getSql(), stressLinkAccess(access));
  return exportStress(data.rows, new Map(data.processes.map(row => [row.id, row.name])));
}

export async function readPacks(userId: string) {
  await scope(userId);
  const today = mskToday();
  return { rows: await listPacks(await getSql()), period: lastCompletedPeriod(today), today };
}

export async function readPack(userId: string, raw: unknown) {
  await scope(userId);
  const id = validated(() => reportId(raw));
  return (await getSql()).transaction(async sql => {
    await sql`set transaction isolation level repeatable read read only`;
    const { frozenConfirmations, ...pack } = await getPack(sql, id);
    const [overrides, confirmation] = await Promise.all([listOverrides(sql, id), frozenConfirmations ?? packConfirmStats(sql, id, pack.snapshot)]);
    const missing = confirmation.total - confirmation.confirmed;
    const completeness = missing ? { ...pack.completeness, warnings: pack.completeness.warnings + 1,
      checks: [...pack.completeness.checks, { key: "owner-confirm", level: "warning" as const, message: `Владельцы ещё не подтвердили строк: ${missing}` }] }
      : pack.completeness;
    return { ...pack, completeness, overrides, confirmation };
  });
}

export async function writePack(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  requireEdit(rights.edit);
  const row = validated(() => validatePack(raw));
  return (await getSql()).transaction(tx => savePack(tx, actor, row, mskToday()));
}

export async function changePack(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  if (!rights.edit && !rights.approve) throw exchangeError(403, "Для вашей роли изменение статуса недоступно");
  const row = (raw ?? {}) as { id?: unknown; action?: unknown; comment?: unknown };
  const input = validated(() => ({ id: reportId(row.id), action: textField(row.action, 25, "Действие", true),
    note: textField(row.comment ?? "", 4000, "Комментарий") }));
  return (await getSql()).transaction(tx => stepPack(tx, actor, rights, input.id, input.action, input.note));
}

export async function downloadPack(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  requireEdit(rights.edit);
  const row = (raw ?? {}) as { id?: unknown; format?: unknown };
  const id = validated(() => reportId(row.id));
  if (row.format !== "xlsx" && row.format !== "csv" && row.format !== "xbrl") throw exchangeError(400, "Выберите формат выгрузки");
  const sql = await getSql();
  const pack = await getPack(sql, id);
  const format = row.format as ReportFormat;
  const result = export0420721(pack, format);
  if (result.available) await logDecision(sql, actor, "report_pack", String(id), "report-export", "Выгружен сборник 0420721",
    { format, year: pack.year, period: pack.period, status: pack.status });
  return result;
}

export async function changeReportCell(userId: string, raw: unknown) {
  const { rights, actor } = await scope(userId);
  requireEdit(rights.edit);
  const input = validated(() => validateOverride(raw));
  return (await getSql()).transaction(tx => overrideCell(tx, actor, input));
}

export async function readOwnerReportRows(userId: string, raw?: unknown) {
  if (!ownerWorkAccess(await fetchAccess(userId)).confirm) throw exchangeError(403, "Для вашей роли подтверждение строк недоступно");
  const id = raw === undefined ? undefined : validated(() => reportId(raw));
  return ownerReportRows(await getSql(), userId, id);
}

export async function saveOwnerReportConfirmation(userId: string, raw: unknown) {
  const access = await fetchAccess(userId);
  if (!ownerWorkAccess(access).confirm) throw exchangeError(403, "Для вашей роли подтверждение строк недоступно");
  const body = (raw ?? {}) as { id?: unknown; rowKey?: unknown; fingerprint?: unknown; note?: unknown };
  const input = validated(() => {
    const fingerprint = textField(body.fingerprint, 64, "Отпечаток строки", true);
    if (!/^[a-f0-9]{64}$/.test(fingerprint)) throw new Error("Откройте строку заново");
    return { id: reportId(body.id), rowKey: textField(body.rowKey, 1200, "Строка", true), fingerprint,
      note: textField(body.note ?? "", 2000, "Комментарий") };
  });
  return (await getSql()).transaction(tx => confirmReportRow(tx, { id: userId, label: access.label }, input));
}
