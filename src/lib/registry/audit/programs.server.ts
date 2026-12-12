import { continuityAccess, canAccessAuditPlan, type AuditPlanAbility } from "@/lib/registry/access";
import { getSql } from "@/lib/db";
import {
  approveProgram,
  auditDecisionLog,
  createProgram,
  deleteProgram,
  listPrograms,
  openCorrection,
  programDetail,
  processAuditHistory,
  recommendationHistory,
  returnProgram,
  submitProgram,
  type Actor,
  type ProgramDeletion,
  type Sql,
} from "@/lib/registry/audit/programs";
import type { LineInput, PlanTableInput } from "@/lib/registry/audit/lines";
import type { AuditProgram, AuditProgramDetail, DecisionRow, PlanLineDetail, PlannableProgram, PlanScopePreview, RecommendationEvent } from "@/lib/registry/types";

/** Права и подпись того, кто действует. `act.review` — руководитель СУРиВК (или администратор). */
export async function actorFor(sql: Sql, userId: string, ability: AuditPlanAbility | "view.universe", planContext = false): Promise<Actor> {
  return (await actorWithAccess(sql, userId, ability, planContext)).actor;
}

async function actorWithAccess(sql: Sql, userId: string, ability: AuditPlanAbility | "view.universe", planContext: boolean) {
  const { fetchAccess } = await import("@/lib/registry/store");
  const access = await fetchAccess(userId);
  const allowed = ability === "view.plan" || (planContext && ability !== "view.universe")
    ? canAccessAuditPlan(access, ability) : access.isAdmin || access.allows[ability];
  if (!allowed) {
    throw new Error(ability === "act.review" ? "Согласует руководитель СУРиВК" : "Для вашей роли это действие закрыто");
  }
  const rows = await sql<{ name: string; email: string }>`select name, email from "user" where id = ${userId} limit 1`;
  return { actor: { id: userId, label: rows[0]?.name || rows[0]?.email || "Коллега" }, access };
}

export async function fetchPrograms(userId: string): Promise<AuditProgram[]> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  return (await listPrograms(sql)) as AuditProgram[];
}

export async function fetchProgram(userId: string, id: string): Promise<AuditProgramDetail | null> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  return (await programDetail(sql, id)) as AuditProgramDetail | null;
}

export async function fetchProcessAuditHistory(userId: string) {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  return processAuditHistory(sql);
}

export async function addProgram(userId: string, input: { year: number; title?: string }): Promise<{ id: string }> {
  const root = await getSql();
  const actor = await actorFor(root, userId, "act.plan", true);
  return root.transaction((sql) => createProgram(sql, actor, input));
}

export type ProgramAction = { programId: string; action: "submit" | "approve" | "return" | "correct"; note?: string };

export async function changeProgram(userId: string, input: ProgramAction): Promise<void> {
  const root = await getSql();
  const reviewer = input.action === "approve" || input.action === "return";
  const actor = await actorFor(root, userId, reviewer ? "act.review" : "act.plan", true);
  const programId = typeof input.programId === "string" ? input.programId.trim().slice(0, 40) : "";
  await root.transaction(async (sql) => {
    switch (input.action) {
      case "submit": return submitProgram(sql, actor, programId);
      case "approve": return approveProgram(sql, actor, programId);
      case "return": return returnProgram(sql, actor, programId, input.note);
      case "correct": await openCorrection(sql, actor, programId, input.note); return;
      default: throw new Error("Неизвестное действие");
    }
  });
}

/** Удаление годового плана — только руководитель СУРиВК или администратор (право act.review). */
export async function removeProgram(userId: string, input: { programId: string; confirmYear: string | number }): Promise<ProgramDeletion> {
  const root = await getSql();
  const actor = await actorFor(root, userId, "act.review", true).catch(() => { throw new Error("Удалить годовой план может только руководитель СУРиВК или администратор"); });
  const programId = typeof input?.programId === "string" ? input.programId.trim().slice(0, 40) : "";
  return root.transaction((sql) => deleteProgram(sql, actor, programId, input?.confirmYear));
}

export async function fetchAuditLog(userId: string, id: string): Promise<DecisionRow[]> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  return (await auditDecisionLog(sql, String(id ?? "").slice(0, 40))) as DecisionRow[];
}

export async function fetchRecommendationHistory(userId: string, id: string): Promise<RecommendationEvent[]> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.universe");
  return (await recommendationHistory(sql, id)) as RecommendationEvent[];
}

/* Строки годового плана: конструктор на «Карте проверок» и карточка строки. */

export async function previewLineScope(userId: string, input: { processIds?: string[]; units?: string[] }): Promise<PlanScopePreview> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  const { resolveLineScope } = await import("@/lib/registry/audit/lines");
  return resolveLineScope(sql, input);
}

export async function savePlanLine(userId: string, input: LineInput): Promise<{ id: number; version: number }> {
  const root = await getSql();
  const { actor, access } = await actorWithAccess(root, userId, "act.plan", true);
  const { saveLine } = await import("@/lib/registry/audit/lines");
  return root.transaction((sql) => saveLine(sql, actor, input, continuityAccess(access).exercise));
}

export async function savePlanTable(userId: string, input: PlanTableInput): Promise<void> {
  const root = await getSql();
  const { actor, access } = await actorWithAccess(root, userId, "act.plan", true);
  const { saveLineTable } = await import("@/lib/registry/audit/lines");
  await root.transaction((sql) => saveLineTable(sql, actor, input, continuityAccess(access).exercise));
}

export async function movePlanLine(
  userId: string,
  input: { programId: string; lineId: number; direction: "up" | "down"; correctionReason?: string },
): Promise<void> {
  const root = await getSql();
  const { actor, access } = await actorWithAccess(root, userId, "act.plan", true);
  const { moveLine } = await import("@/lib/registry/audit/lines");
  await root.transaction((sql) => moveLine(sql, actor, input, continuityAccess(access).exercise));
}

export async function removePlanLine(userId: string, input: { programId: string; lineId: number; correctionReason?: string }): Promise<void> {
  const root = await getSql();
  const { actor, access } = await actorWithAccess(root, userId, "act.plan", true);
  const { removeLine } = await import("@/lib/registry/audit/lines");
  await root.transaction((sql) => removeLine(sql, actor, input, continuityAccess(access).exercise));
}

export async function fetchPlanLine(userId: string, id: number): Promise<PlanLineDetail | null> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  const { lineDetail } = await import("@/lib/registry/audit/lines");
  return (await lineDetail(sql, id)) as PlanLineDetail | null;
}

/** Утверждённые строки для планирования тематической проверки. */
export async function fetchPlannableLines(userId: string): Promise<PlannableProgram[]> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  const { plannableLines } = await import("@/lib/registry/audit/thematic");
  return (await plannableLines(sql)) as PlannableProgram[];
}

/* Этап 5: шаг 1 годового плана и план тестирования тематической проверки. */

export async function saveAnnualScope(
  userId: string,
  input: { programId: string; processIds?: string[]; units?: string[]; correctionReason?: string },
): Promise<{ version: number; changes: string[] }> {
  const root = await getSql();
  const actor = await actorFor(root, userId, "act.plan", true);
  const { saveProgramScope } = await import("@/lib/registry/audit/annual");
  return root.transaction((sql) => saveProgramScope(sql, actor, input));
}

export type AuditTestOptions = {
  methods: { name: string; hint: string }[];
  performers: { id: string; label: string }[];
  processes: { processId: string; controls: { id: string; name: string }[] }[];
};

/** Справочники для плана тестирования: методы, исполнители, контроли из базы по процессам проверки. */
export async function fetchAuditTestOptions(userId: string, auditId: string): Promise<AuditTestOptions> {
  const sql = await getSql();
  await actorFor(sql, userId, "view.plan");
  const { TEST_METHODS, auditPerformers } = await import("@/lib/registry/audit/tests");
  const { baseControls } = await import("@/lib/registry/audit/thematic");
  const planId = String(auditId ?? "").slice(0, 40);
  const rows = await sql<{ id: string }>`select distinct process_id as id from audit_plan_items where plan_id = ${planId} and process_id <> ''`;
  const base = await baseControls(sql, rows.map((row) => row.id));
  return {
    methods: TEST_METHODS.map((method) => ({ name: method.name, hint: method.hint })),
    performers: await auditPerformers(sql),
    processes: rows.map((row) => ({
      processId: row.id,
      controls: [...(base.get(row.id) ?? new Map<string, string>())].map(([id, name]) => ({ id, name })),
    })),
  };
}
