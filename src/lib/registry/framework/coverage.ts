import { isFrameworkCode, type FrameworkCode } from "./catalog.ts";
import { canAccessAuditPlan, onAccess } from "../access.ts";

export const COVERAGE_KINDS = {
  process: "Процесс", subprocess: "Подпроцесс", risk: "Риск", control: "Контроль", kri: "Индикатор",
  asset: "Ресурс", incident: "Инцидент", plan_line: "Строка годового плана", bcp: "План непрерывности",
  bia: "Оценка BIA", appetite: "Версия риск-аппетита", tech_process: "Технологический процесс",
  vendor_cloud: "Облачное решение", report_pack: "Сборник 0420721",
} as const;

const NON_OWNER_KINDS = ["bcp", "bia", "appetite", "tech_process", "vendor_cloud", "report_pack"];
const VIEW_GRANTS: Record<CoverageKind, string> = {
  process: "view.processes", subprocess: "view.processes", risk: "view.risks", control: "view.controls",
  kri: "view.kri", asset: "view.assets", incident: "view.incidents", plan_line: "view.plan", bcp: "view.bcp",
  bia: "view.bia", appetite: "view.appetite", tech_process: "view.on_report", vendor_cloud: "view.on_report", report_pack: "view.on_report",
};

export function visibleKinds(access: NonNullable<Parameters<typeof canAccessAuditPlan>[0]>): CoverageKind[] {
  return (Object.keys(COVERAGE_KINDS) as CoverageKind[])
    .filter(kind => !NON_OWNER_KINDS.includes(kind) || access.isAdmin || access.role !== "owner")
    .filter(kind => kind === "plan_line" ? canAccessAuditPlan(access, "view.plan")
      : access.isAdmin || (VIEW_GRANTS[kind] === "view.on_report" ? onAccess(access).read : access.allows[VIEW_GRANTS[kind]]));
}

export function coverageEntity(kind: CoverageKind) {
  return kind === "plan_line" ? "program" : kind;
}

export const COVERAGE_STATUSES = {
  covered: "Покрыто", partial: "Частично", planned: "Запланировано", "n/a": "Неприменимо",
} as const;

export const COVERAGE_REVIEW = { evidence: "Нужно подтверждение", overdue: "Просрочен пересмотр" } as const;
export type CoverageReview = keyof typeof COVERAGE_REVIEW;
export const requiresEvidence = (status: CoverageStatus) => status === "covered" || status === "partial";

export type CoverageKind = keyof typeof COVERAGE_KINDS;
export type CoverageStatus = keyof typeof COVERAGE_STATUSES;
export type CoverageTarget = { entityKind: CoverageKind; entityId: string };
export type CoverageFilter = Partial<CoverageTarget> & { framework?: FrameworkCode; status?: CoverageStatus; measureId?: number };
export type CoverageInput = CoverageTarget & {
  measureId: number; status: CoverageStatus; evidenceText: string; evidenceRefs: string[]; nextReviewOn: string | null;
};
export type CoverageRow = CoverageInput & {
  id: number; entityName: string; frameworkCode: FrameworkCode; clauseCode: string; measureTitle: string;
  measureActive: boolean; assessedAt: string; assessedLabel: string; review: CoverageReview | null;
};

export function coverageFilter(input: unknown): CoverageFilter {
  const row = (input ?? {}) as CoverageFilter;
  const result: CoverageFilter = {};
  if (row.entityKind !== undefined) {
    if (typeof row.entityKind !== "string" || !Object.hasOwn(COVERAGE_KINDS, row.entityKind)) throw new Error("Неизвестный тип карточки");
    result.entityKind = row.entityKind;
  }
  if (row.entityId !== undefined) {
    if (!result.entityKind || typeof row.entityId !== "string" || !row.entityId.trim() || row.entityId.length > 80) throw new Error("Укажите тип и номер карточки");
    result.entityId = row.entityId.trim();
  }
  if (row.framework !== undefined) {
    if (!isFrameworkCode(row.framework)) throw new Error("Неизвестный документ");
    result.framework = row.framework;
  }
  if (row.status !== undefined) {
    if (typeof row.status !== "string" || !Object.hasOwn(COVERAGE_STATUSES, row.status)) throw new Error("Неизвестный статус покрытия");
    result.status = row.status;
  }
  if (row.measureId !== undefined) {
    if (!Number.isSafeInteger(row.measureId) || row.measureId < 1 || row.measureId > 2147483647) throw new Error("Выберите меру");
    result.measureId = row.measureId;
  }
  return result;
}

export function coverageInput(input: unknown): CoverageInput {
  const row = (input ?? {}) as CoverageInput;
  const { entityKind, entityId, status, measureId } = coverageFilter(row);
  if (!entityKind || !entityId || !status || !measureId) throw new Error("Укажите карточку, меру и статус покрытия");
  const evidenceText = typeof row.evidenceText === "string" ? row.evidenceText.trim() : "";
  if (evidenceText.length > 4000) throw new Error("Описание подтверждения должно быть не длиннее 4000 символов");
  const refs = row.evidenceRefs ?? [];
  if (!Array.isArray(refs) || refs.length > 10) throw new Error("Укажите до десяти ссылок");
  const evidenceRefs = [...new Set(refs.map(value => {
    if (typeof value !== "string" || value.length > 1000) throw new Error("Проверьте ссылку на подтверждение");
    const url = URL.parse(value.trim());
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Укажите полную ссылку HTTP или HTTPS");
    return url.href;
  }))];
  if (requiresEvidence(status) && !evidenceText && !evidenceRefs.length) throw new Error("Добавьте описание или ссылку на подтверждение покрытия");
  const nextReviewOn = row.nextReviewOn || null;
  if (nextReviewOn !== null) {
    const date = new Date(nextReviewOn);
    if (typeof nextReviewOn !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(nextReviewOn) ||
        Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== nextReviewOn) {
      throw new Error("Укажите действительную дату пересмотра");
    }
  }
  return { entityKind, entityId, status, measureId, evidenceText, evidenceRefs, nextReviewOn };
}
