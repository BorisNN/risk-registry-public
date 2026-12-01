import { canAccessAssignedAuditResults, canAccessAuditPlan, canReadRecommendations } from "@/lib/registry/access";
import {
  addProcessAuditResultMember, listProcessAuditResultMembers, processAuditResults, removeProcessAuditResultMember,
} from "@/lib/registry/audit/process-results";
import { getSql } from "@/lib/db";
import { actorFor } from "@/lib/registry/audit/programs.server";
import { addMonitoringNote, escalateRecommendation, recommendationDetail, resolveEscalation } from "@/lib/registry/audit/monitoring";
import { dashboard } from "@/lib/registry/audit/dashboard";
import { correctPlanBySignal, decideSignal, listSignals, refreshSignals } from "@/lib/registry/audit/signals";
import { auditScores, latestProcessScores } from "@/lib/registry/audit/score";
import { applyAuditImport, importTemplate, previewAuditImport, type ImportPreview } from "@/lib/registry/audit/import";
import type { AuditScore, PlanSignal, RecommendationCard, SurDashboard } from "@/lib/registry/types";

function id(value: unknown, max = 40): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export async function fetchRecommendationCard(userId: string, recId: string): Promise<RecommendationCard | null> {
  const sql = await getSql();
  const { fetchAccess } = await import("@/lib/registry/store");
  const access = await fetchAccess(userId);
  const canSeePlan = canAccessAuditPlan(access, "view.plan");
  if (!canReadRecommendations(access)) throw new Error("Для вашей роли рекомендации недоступны");
  const rec = (await recommendationDetail(sql, id(recId))) as RecommendationCard | null;
  if (!rec || canSeePlan) return rec;
  return { ...rec, auditId: null, auditName: "", testId: null, test: null };
}

export type MonitoringAction = { id: string; action: "note" | "escalate" | "resolve"; note: string };

export async function changeRecommendationMonitoring(userId: string, input: MonitoringAction): Promise<void> {
  const root = await getSql();
  const actor = await actorFor(root, userId, input.action === "resolve" ? "act.review" : "act.plan");
  const recId = id(input.id);
  await root.transaction(async (sql) => {
    if (input.action === "note") return addMonitoringNote(sql, actor, recId, input.note);
    if (input.action === "escalate") return escalateRecommendation(sql, actor, recId, input.note);
    if (input.action === "resolve") return resolveEscalation(sql, actor, recId, input.note);
    throw new Error("Неизвестное действие");
  });
}

export async function fetchDashboard(userId: string, input: { programId?: string; year?: number }): Promise<SurDashboard> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  return (await dashboard(sql, { programId: id(input?.programId), year: Number(input?.year) || undefined })) as SurDashboard;
}

export async function fetchSignals(userId: string, programId: string): Promise<PlanSignal[]> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  await refreshSignals(sql, id(programId));
  return (await listSignals(sql, id(programId))) as PlanSignal[];
}

export type SignalAction =
  | { signalId: number; action: "accept"; decision: "correction" | "unplanned" | "watch"; note: string }
  | { signalId: number; action: "reject"; note: string }
  | { signalId: number; action: "correct" };

export async function changeSignal(userId: string, input: SignalAction): Promise<void> {
  const root = await getSql();
  const actor = await actorFor(root, userId, input.action === "correct" ? "act.plan" : "act.review", true);
  await root.transaction(async (sql) => {
    if (input.action === "correct") {
      await correctPlanBySignal(sql, actor, input.signalId);
      return;
    }
    await decideSignal(sql, actor, {
      signalId: input.signalId,
      accept: input.action === "accept",
      decision: input.action === "accept" ? input.decision : "",
      note: input.note,
    });
  });
}

export async function fetchAuditScores(userId: string, auditId: string): Promise<AuditScore[]> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  return (await auditScores(sql, id(auditId))) as AuditScore[];
}

export async function fetchLatestScores(userId: string): Promise<AuditScore[]> {
  const sql = await getSql();
  const { fetchAccess } = await import("@/lib/registry/store");
  if (!canAccessAuditPlan(await fetchAccess(userId), "view.plan")) return [];
  return (await latestProcessScores(sql)) as AuditScore[];
}

export async function fetchProcessAuditResults(userId: string, processId: string) {
  const { fetchAccess } = await import("@/lib/registry/store");
  const access = await fetchAccess(userId);
  const canSeePlan = canAccessAuditPlan(access, "view.plan");
  if (!canSeePlan && !canAccessAssignedAuditResults(access)) return [];
  return processAuditResults(await getSql(), id(processId), userId, canSeePlan);
}

export async function fetchProcessAuditResultMembers(userId: string, processId: string) {
  const { fetchAccess } = await import("@/lib/registry/store");
  if (!(await fetchAccess(userId)).isAdmin) throw new Error("Доступ к итогам настраивает администратор");
  return listProcessAuditResultMembers(await getSql(), id(processId));
}

export type ProcessAuditResultMemberChange =
  | { processId: string; action: "add"; email: string }
  | { processId: string; action: "remove"; userId: string };

export async function changeProcessAuditResultMember(userId: string, input: ProcessAuditResultMemberChange) {
  const { fetchAccess } = await import("@/lib/registry/store");
  const access = await fetchAccess(userId);
  if (!access.isAdmin) throw new Error("Доступ к итогам настраивает администратор");
  const processId = id(input?.processId);
  const sql = await getSql();
  await sql.transaction(async tx => {
    let changed: boolean;
    if (input?.action === "add") {
      const email = id(input.email, 320).toLowerCase();
      if (!email.includes("@")) throw new Error("Укажите почту пользователя");
      changed = await addProcessAuditResultMember(tx, processId, email);
    } else if (input?.action === "remove") {
      changed = await removeProcessAuditResultMember(tx, processId, id(input.userId, 255));
    } else {
      throw new Error("Неизвестное действие");
    }
    if (changed) {
      const summary = input.action === "add" ? "Выдан доступ к итогам проверок процесса" : "Отозван доступ к итогам проверок процесса";
      await tx`
        insert into audit_events (entity, entity_id, action, summary, actor_id, actor_label)
        values ('process', ${processId}, 'access', ${summary}, ${userId}, ${access.label})
      `;
    }
  });
}

export async function buildAuditImportTemplate(userId: string, auditId: string) {
  const sql = await getSql();
  await actorFor(sql, userId, "act.plan", true);
  const grids = await importTemplate(sql, id(auditId));
  const { workbookFile } = await import("@/lib/registry/store");
  return workbookFile(grids, `итоги-${id(auditId)}`);
}

async function sheetsOf(filename: string, contentBase64: string) {
  if (typeof contentBase64 !== "string" || contentBase64.length > 14_000_000) throw new Error("Файл больше 10 МБ");
  const { readWorkbook } = await import("@/lib/registry/store");
  return readWorkbook(filename, contentBase64) as Promise<Record<string, Record<string, string>[]>>;
}

export type AuditImportInput = { auditId: string; filename: string; contentBase64: string; apply?: boolean };

export type AppliedImport = { tests: number; recommendations: number; skipped: number; pyrus: string[]; pyrusCreated: string[]; pyrusErrors: string[] };

export async function runAuditImport(userId: string, input: AuditImportInput): Promise<{ preview: ImportPreview; applied?: AppliedImport }> {
  const root = await getSql();
  const actor = await actorFor(root, userId, "act.plan", true);
  const auditId = id(input.auditId);
  const filename = typeof input.filename === "string" ? input.filename.slice(0, 200) : "";
  const sheets = await sheetsOf(filename, input.contentBase64);
  if (!input.apply) return { preview: await previewAuditImport(root, auditId, sheets) };
  const saved = await root.transaction((sql) => applyAuditImport(sql, actor, auditId, sheets, filename));
  // Задачи Pyrus создаются после записи загрузки: сетевые вызовы не идут внутри транзакции базы данных.
  const pyrusCreated: string[] = [];
  const pyrusErrors: string[] = [];
  if (saved.pyrus.length) {
    const { exchangeRecommendation } = await import("@/lib/registry/pyrus.server");
    for (const recId of saved.pyrus) {
      try {
        await exchangeRecommendation(userId, { id: recId, operation: "send" });
        pyrusCreated.push(recId);
      } catch (error) {
        pyrusErrors.push(`${recId}: ${(error as Error).message}`);
      }
    }
  }
  return { preview: await previewAuditImport(root, auditId, sheets), applied: { ...saved, pyrusCreated, pyrusErrors } };
}
