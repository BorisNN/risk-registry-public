export const PROFILES = {
  OIS_CFA: "Оператор ИС выпуска ЦФА",
  OOCFA: "Оператор обмена ЦФА",
  DIGITAL_DEPOSITORY_APPLICANT: "Заявитель на статус цифрового депозитария",
  DIGITAL_DEPOSITORY_OPERATING: "Действующий цифровой депозитарий",
  TRANSITIONAL_ART55: "Цифровой депозитарий · переходный профиль по ст. 55",
  COMBINED: "Совмещение видов деятельности",
  OTHER_NFO: "Другая НФО",
} as const;
export const LEVELS = { minimal: "Минимальный", standard: "Стандартный", enhanced: "Усиленный" } as const;
export const BASIS = {
  activity_type: "Вид деятельности", by_law: "Применимый пункт акта", client_threshold: "Клиентский порог",
  combined_shared_ii: "Совмещение на общей ИИ", voluntary_uplift: "Добровольное повышение", expert_justification: "Экспертное обоснование",
} as const;
export const LEGAL_STATUSES = ["in_force", "published_future", "draft_project", "recommendation", "publication_unverified", "not_verified"] as const;
export type LegalStatus = typeof LEGAL_STATUSES[number];
export type ResultStatus = "ok" | "insufficient_data" | "needs_legal_review" | "needs_info" | "scenario_only" | "not_applicable";
export type Profile = keyof typeof PROFILES;
export type Level = keyof typeof LEVELS;
export type ReportFlag = "applicable" | "not_applicable" | "unknown";
export type CapStatus = "numeric" | "not_applicable" | "no_row" | "unresolved";
export type State = "draft" | "needs_info" | "review" | "approved" | "superseded" | "scenario";
export type Rule = {
  id: string; sourceId: string; source: string; edition: string; clause: string;
  legalStatus: LegalStatus; effectiveFrom: string; effectiveTo: string | null;
};
export type Pack = { version: string; rules: Rule[]; verifiedBy: string | null; verifiedAt: string | null };
export type CapSeed = { code: string; appendixRow: string; shortName: string; standardMinutes: number | null; minimalMinutes: number | null };
export type Basis = { kind: keyof typeof BASIS; facts: string; period: string; refs: string[] };
export type Activity = {
  profile: Exclude<Profile, "COMBINED">;
  refs: string[]; clientCount: number | null; countingMethodology: string; methodologyRef: string; periodRef: string | null;
  in779Scope: boolean | null; assessment15: boolean | null; noThresholds: boolean;
};
export type Proposal = {
  code: string; downtime: number; degradationPct: number; total: number; reason: string;
  signalValue: number | null; controlValue: number | null; scope: string;
};
export const COMPANY_LEVEL_PROFILES = ["OIS_CFA", "DIGITAL_DEPOSITORY_OPERATING"] as const;
export const COMPANY_LEVEL_SCOPE = "Компания в целом";
export type LevelInput = {
  decisionPeriod?: number;
  organization: string; scope: string; asOf: string; profile: Profile; activities: Activity[]; sharedInfrastructure: boolean;
  processIds: string[]; bases: Basis[]; adopted: Level | null; scenario: boolean;
  techEvidence: { oud4Ref: string; hsmRef: string; cryptoClass: string };
  recommendation: "enhanced_on" | "standard_on" | "minimal_on" | "n_a" | "unknown"; recommendationRef: string;
  proposals: Proposal[];
};
export type Trace = Rule & { outcome: "matched" | "unmatched" | "unknown" | "scenario"; refs: string[]; reason: string };
export type Cap = {
  code: string; label: string; status: CapStatus; value: number | null; unit: "minutes";
  metric: "downtime"; scope: string; comparator: "lte"; clause: string | null; ruleId: string | null;
  source: string | null; effectiveFrom: string | null; effectiveTo: string | null;
};
export type Evaluation = {
  status: ResultStatus; floor: Level | null; adopted: Level | null; regimes: string[]; complianceFloor: number | null;
  reporting0420721: ReportFlag; reporting0420722: ReportFlag; recommendation: LevelInput["recommendation"]; recommendationStatus: ResultStatus;
  basisTrace: (Basis & { ruleId: string | null; clause: string | null })[];
  caps: Cap[]; trace: Trace[]; problems: string[]; quarterlyReview: boolean;
  cadence: { ruleId: string; label: string; due: string | null; calendarVersion: string | null }[];
  activities: { profile: Activity["profile"]; floor: Level | null; reporting0420721: ReportFlag; reporting0420722: ReportFlag }[];
};
export type BiaReference = { processId: string; code: string; assessedOn: string; rto: number; rpo: number };
export type LevelSnapshot = { input: LevelInput; evaluation: Evaluation; packVersion: string; bia: BiaReference[] };
export type Determination = {
  id: number; revision: number; state: State; authorId: string; authorLabel: string; contributorIds: string[]; approvedBy: string | null;
  approvedLabel: string | null; approvedAt: string | null; reviewNote: string; snapshot: LevelSnapshot;
};
export type Calendar = { version: string; year: number; workingDays: string[] };
