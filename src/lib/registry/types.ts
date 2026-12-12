import type { AppRole } from "@/lib/registry/access";

export type DictKind =
  | "employee"
  | "direction"
  | "unit"
  | "level"
  | "status"
  | "pd"
  | "tp"
  | "risk_type"
  | "control_type"
  | "kri_type"
  | "frequency";

export type ProcessFilter = {
  q: string;
  unit: string;
  direction: string;
  mine: boolean;
};

export type RiskFilter = {
  q: string;
  levelAfter: string;
  riskType: string;
  status: string;
  mine: boolean;
};

export type ProcessRow = {
  id: string;
  name: string;
  description: string;
  owner: string;
  direction: string;
  isPd: string;
  isTp: string;
  comment: string;
  units: string;
  subCount: number;
  riskCount: number;
  controlCount: number;
  systemCount: number;
  assessedOn: string;
  prevAssessedOn: string;
  authorLabel: string;
  createdBy: string;
  updatedAt: string;
  matchedSubs?: { id: string; name: string }[];
};

export type SubRow = {
  id: string;
  parentId: string;
  parentSubId: string;
  name: string;
  description: string;
  owner: string;
  ownerEmployeeId?: string;
  isPd: string;
  isTp: string;
  comment: string;
  authorLabel: string;
  code?: string;
};

export type AssetLink = {
  linkId: number;
  id: string;
  name: string;
  description: string;
  owner: string;
  isPd: string;
  isTp: string;
  comment: string;
  subprocessId: string;
  subprocessName: string;
  createdBy?: string;
};

export type ProcessDetail = {
  id: string;
  name: string;
  description: string;
  owner: string;
  ownerEmployeeId?: string;
  direction: string;
  isPd: string;
  isTp: string;
  comment: string;
  units: string[];
  authorLabel: string;
  createdBy: string;
  updatedAt: string;
  assessedOn: string;
  prevAssessedOn: string;
  primaryUnit: string;
  subprocesses: SubRow[];
  it: AssetLink[];
  os: AssetLink[];
  risks: {
    id: string;
    name: string;
    description: string;
    owner: string;
    riskType: string;
    treatment: string;
    levelBefore: string;
    levelAfter: string;
    status: string;
    subprocessId: string;
    subprocessName: string;
    createdBy: string;
    linkId: number;
  }[];
  ai: { id: string; name: string; goal: string }[];
};

export type ProcessInput = {
  id: string;
  name: string;
  description: string;
  owner: string;
  ownerEmployeeId?: string;
  direction: string;
  isPd: string;
  isTp: string;
  comment: string;
  units: string[];
  /** Явно выбранное основное подразделение среди units. Пустое значение — неполный черновик. */
  primaryUnit?: string;
  /** true только у команды «Завершить самооценку» и мастера самооценки. Обычное сохранение дату не двигает. */
  markAssessed?: boolean;
};

export type SubInput = {
  id: string;
  parentId: string;
  parentSubId?: string;
  name: string;
  description: string;
  owner: string;
  ownerEmployeeId?: string;
  isPd: string;
  isTp: string;
  comment: string;
};

export type RiskRow = {
  id: string;
  name: string;
  description: string;
  owner: string;
  levelBefore: string;
  levelAfter: string;
  comment: string;
  riskType: string;
  status: string;
  treatment: string;
  processes: string;
  processLinks?: { processId: string; subprocessId: string; name: string }[];
  controlCount: number;
  kriCount: number;
  levelAssessedOn: string;
  levelPrevAssessedOn: string;
  authorLabel: string;
  createdBy: string;
  updatedAt: string;
};

export type RiskInput = {
  id: string;
  name: string;
  description?: string;
  owner?: string;
  ownerEmployeeId?: string;
  levelBefore?: string;
  levelAfter?: string;
  comment?: string;
  riskType?: string;
  status?: string;
  unit?: string;
  scope?: string;
  causes?: string;
  eventText?: string;
  consequences?: string;
  source?: string;
  basis?: string;
  nextReview?: string;
  treatment?: string;
};

export type LinkedProcess = {
  linkId: number;
  processId: string;
  subprocessId: string;
  label: string;
};

export type LinkedControl = {
  linkId: number;
  id: string;
  name: string;
  description: string;
  controlType: string;
  frequency: string;
  executor: string;
  surResult: string;
  auditResult: string;
  surAssessedOn: string;
  surPrevAssessedOn: string;
  auditAssessedOn: string;
  auditPrevAssessedOn: string;
  systems: string;
};

export type LinkedKri = {
  linkId: number;
  id: string;
  name: string;
  metric: string;
  kriType: string;
  frequency: string;
  owner: string;
};

export type LinkCount = { total: number; mine: number };

export type TransferRow = {
  id: string;
  riskId: string;
  riskName: string;
  kind: string;
  counterparty: string;
  counterpartyId?: string | null;
  contract: string;
  contractId?: string | null;
  description: string;
  dueOn: string;
  pyrusTaskId: string;
  authorLabel: string;
  createdBy: string;
  updatedAt: string;
};

export type RejectedOption = { option: string; reason: string };

export type AcceptanceForm = {
  id: string;
  riskId: string;
  compiledOn: string;
  identifiedOn: string;
  initiator: string;
  owner: string;
  category: string;
  affected: string;
  source: string;
  existingControls: string;
  probability: number;
  impact: number;
  justification: string;
  reviewOn: string;
  rejected: RejectedOption[];
  authorLabel: string;
  updatedAt: string;
};

export type AcceptanceInput = {
  riskId: string;
  compiledOn?: string;
  identifiedOn?: string;
  initiator?: string;
  owner?: string;
  category?: string;
  affected?: string;
  source?: string;
  existingControls?: string;
  probability?: number;
  impact?: number;
  justification?: string;
  reviewOn?: string;
  rejected?: RejectedOption[];
};

export type AcceptanceAct = {
  id: number;
  role: string;
  person: string;
  action: string;
  actorLabel: string;
  createdAt: string;
};

export type AuditRow = {
  id: number;
  action: string;
  summary: string;
  actorLabel: string;
  createdAt: string;
};

export type RiskCard = {
  canViewAcceptance?: boolean;
  risk: {
    id: string;
    name: string;
    description: string;
    owner: string;
    ownerEmployeeId?: string;
    levelBefore: string;
    levelAfter: string;
    comment: string;
    riskType: string;
    status: string;
    unit: string;
    scope: string;
    causes: string;
    eventText: string;
    consequences: string;
    source: string;
    basis: string;
    nextReview: string;
    treatment: string;
    levelAssessedOn: string;
    levelPrevAssessedOn: string;
    authorLabel: string;
    createdBy: string;
    updatedAt: string;
  };
  processes: LinkedProcess[];
  controls: LinkedControl[];
  kris: LinkedKri[];
  audit: AuditRow[];
  transfers: TransferRow[];
  acceptance: AcceptanceForm | null;
  acts: AcceptanceAct[];
  counts: {
    processes: LinkCount;
    controls: LinkCount;
    kris: LinkCount;
    systems: LinkCount;
    transfers: LinkCount;
  };
  reassessment: Reassessment | null;
  incidents: { id: string; name: string; status: string; happenedOn: string }[];
  documents: { id: string; number: string; title: string; origin: string; status: string; decidedOn: string; registeredOn: string; reviewOn: string; fileUrl: string; version: number }[];
};

export type CountedLink = {
  linkId: number;
  id: string;
  name: string;
  createdBy: string;
};

export type CountedRef = {
  id: string;
  name: string;
  createdBy: string;
};

export type ControlRow = {
  id: string;
  name: string;
  description: string;
  frequency: string;
  executor: string;
  executorEmployeeId?: string;
  source: string;
  comment: string;
  controlType: string;
  goal: string;
  procedureText: string;
  coverage: string;
  owner: string;
  ownerEmployeeId?: string;
  reviewer: string;
  automation: string;
  actionKind: string;
  triggerText: string;
  exceptionRule: string;
  evidence: string;
  evidencePlace: string;
  deviationAction: string;
  implStatus: string;
  basis: string;
  surResult: string;
  auditResult: string;
  surAssessedOn: string;
  surPrevAssessedOn: string;
  auditAssessedOn: string;
  auditPrevAssessedOn: string;
  risks: string;
  processes: string;
  systems: string;
  riskLinks: CountedLink[];
  systemLinks: CountedRef[];
  indirectProcesses?: { id: string; name: string }[];
  authorLabel: string;
  updatedAt: string;
};

export type ControlInput = {
  id: string;
  name: string;
  description?: string;
  frequency?: string;
  executor?: string;
  executorEmployeeId?: string;
  source?: string;
  comment?: string;
  controlType?: string;
  goal?: string;
  procedureText?: string;
  coverage?: string;
  owner?: string;
  ownerEmployeeId?: string;
  reviewer?: string;
  automation?: string;
  actionKind?: string;
  triggerText?: string;
  exceptionRule?: string;
  evidence?: string;
  evidencePlace?: string;
  deviationAction?: string;
  implStatus?: string;
  basis?: string;
};

export type KriRow = {
  id: string;
  name: string;
  metric: string;
  frequency: string;
  owner: string;
  ownerEmployeeId?: string;
  source: string;
  indicators: string;
  comment: string;
  kriType: string;
  risks: string;
  processes: string;
  riskLinks: CountedLink[];
  authorLabel: string;
  updatedAt: string;
};

export type KriInput = {
  id: string;
  name: string;
  metric: string;
  frequency: string;
  owner: string;
  ownerEmployeeId?: string;
  source: string;
  indicators: string;
  comment: string;
  kriType: string;
};

export type AssetRow = {
  id: string;
  kind: "it" | "os";
  name: string;
  description: string;
  owner: string;
  counterpartyId?: string | null;
  isPd: string;
  isTp: string;
  comment: string;
  processes: string;
  processLinks: CountedLink[];
  controlLinks: CountedRef[];
  authorLabel: string;
  updatedAt: string;
  objectKind: string;
  attributes: Record<string, string>;
};

export type AssetInput = {
  id: string;
  kind: "it" | "os";
  name: string;
  description: string;
  owner: string;
  counterpartyId?: string;
  isPd: string;
  isTp: string;
  comment: string;
  objectKind?: string;
  attributes?: Record<string, string>;
};

export type Catalogs = {
  dictionaries: { kind: string; value: string }[];
  org: { employee: string; unit: string }[];
  processes: { id: string; name: string }[];
  subprocesses: { id: string; parentId: string; parentSubId: string; name: string; owner?: string; code?: string }[];
  controls: { id: string; name: string }[];
  kris: { id: string; name: string }[];
  it: { id: string; name: string }[];
  os: { id: string; name: string }[];
  risks: { id: string; name: string }[];
  employees: { id: string; name: string; unit: string; active: boolean }[];
  counterparties: { id: string; name: string; inn: string; active: boolean }[];
  contracts: { id: string; counterpartyId: string; number: string; kind: string; startsOn: string; endsOn: string }[];
  aliases: { kind: string; alias: string; canonical: string }[];
  aliasUse: { entity: string; value: string; n: number }[];
};

export type Overview = {
  processes: number;
  risks: number;
  controls: number;
  kris: number;
  highResidual: number;
  orphans: number;
  byLevel: { level: string; before: number; after: number }[];
  recentProcesses: { id: string; name: string; authorLabel: string; units: string; updatedAt: string }[];
  processTree: { id: string; name: string; owner: string; createdBy: string; units: string; risks: number; systems: number }[];
  subprocesses: { id: string; parentId: string; parentSubId: string; name: string; owner: string }[];
  openRisks: { id: string; name: string; levelAfter: string; status: string; owner: string }[];
  audit: AuditRow[];
  empty: boolean;
  scopeLabel: string;
};

export type ReportTable = {
  id: string;
  title: string;
  columns: string[];
  rows: string[][];
  links?: ({ kind: "process" | "risk" | "control" | "kri"; id: string; focus?: string } | null)[][];
};

export type ImportRow = {
  direction: string;
  unit: string;
  name: string;
  comment: string;
  software: string;
};

export type AssetDraft = {
  id?: string;
  name: string;
  description: string;
  owner: string;
  isPd: string;
  isTp: string;
  comment: string;
};

export type AiDraft = {
  id?: string;
  name: string;
  goal: string;
};

export type AssessmentControl = {
  id?: string;
  name: string;
  riskName: string;
  description: string;
  controlType: string;
  frequency: string;
  executor: string;
  source: string;
  comment: string;
  goal: string;
  procedureText: string;
  coverage: string;
  owner: string;
  reviewer: string;
  automation: string;
  actionKind: string;
  triggerText: string;
  exceptionRule: string;
  evidence: string;
  evidencePlace: string;
  deviationAction: string;
  implStatus: string;
  basis: string;
};

export type AssessmentKri = {
  id?: string;
  name: string;
  riskName: string;
  metric: string;
  kriType: string;
  frequency: string;
  owner: string;
  source: string;
  indicators: string;
  comment: string;
};

export type AssessmentSubprocess = {
  id?: string;
  name: string;
  description: string;
  owner: string;
  isPd: string;
  isTp: string;
  comment: string;
  assetsIt: AssetDraft[];
  assetsOs: AssetDraft[];
  risks: AssessmentRisk[];
  controls: AssessmentControl[];
  kris: AssessmentKri[];
  subprocesses: AssessmentSubprocess[];
};

export type AssessmentRisk = {
  id?: string;
  name: string;
  description: string;
  owner: string;
  levelBefore: string;
  levelAfter: string;
  riskType: string;
  status: string;
  comment: string;
  unit: string;
  scope: string;
  causes: string;
  eventText: string;
  consequences: string;
  source: string;
  basis: string;
  nextReview: string;
  subprocessName: string;
  controlName: string;
  controlDescription: string;
  controlType: string;
  controlFrequency: string;
  controlExecutor: string;
  controlSource: string;
  controlComment: string;
  controlGoal: string;
  controlProcedure: string;
  controlCoverage: string;
  controlOwner: string;
  controlReviewer: string;
  controlAutomation: string;
  controlAction: string;
  controlTrigger: string;
  controlException: string;
  controlEvidence: string;
  controlEvidencePlace: string;
  controlDeviation: string;
  controlImplStatus: string;
  controlBasis: string;
  kriName: string;
  kriMetric: string;
  kriType: string;
  kriFrequency: string;
  kriOwner: string;
  kriSource: string;
  kriIndicators: string;
  kriComment: string;
};

export type AssessmentDraft = {
  initiator: string;
  direction: string;
  unit: string;
  processMode: "new" | "existing";
  processId: string;
  process: {
    name: string;
    description: string;
    owner: string;
    isPd: string;
    isTp: string;
    comment: string;
    units: string[];
  };
  anchorSubId: string;
  anchor: {
    name: string;
    description: string;
    owner: string;
    isPd: string;
    isTp: string;
    comment: string;
  };
  subprocesses: AssessmentSubprocess[];
  itNames: string[];
  osNames: string[];
  assetsIt: AssetDraft[];
  assetsOs: AssetDraft[];
  ai: AiDraft[];
  risks: AssessmentRisk[];
  controls: AssessmentControl[];
  kris: AssessmentKri[];
};

export type AssessmentResult = {
  processId: string;
  riskIds: string[];
  assessmentId: string;
};

export type AiRow = {
  id: string;
  name: string;
  goal: string;
  processId: string;
  processName: string;
  authorLabel: string;
  updatedAt: string;
};

export type AiInput = {
  id: string;
  name: string;
  goal: string;
  processId: string;
};

export type AccessInfo = {
  isAdmin: boolean;
  assigned: boolean;
  role: AppRole;
  roleTitle: string;
  email: string;
  label: string;
  admins: { userId: string; email: string; label: string }[];
  members: { userId: string; email: string; label: string; role: AppRole }[];
  grants: { role: AppRole; key: string; allowed: boolean }[];
  allows: Record<string, boolean>;
  profiles: ("it" | "is")[];
  expertHolders: { userId: string; email: string; label: string; kind: "it" | "is" }[];
};

export type Reassessment = {
  id: string;
  assessedOn: string;
  residual: string;
  justification: string;
  authorLabel: string;
  createdAt: string;
  reviews: { controlId: string; result: string; comment: string }[];
  previous: { assessedOn: string; residual: string; authorLabel: string } | null;
};

export type IncidentInput = {
  id: string;
  name: string;
  happenedOn: string;
  description: string;
  riskId: string;
  impact: string;
  status: string;
  unit: string;
  cardKind?: string;
  card?: Record<string, string>;
  dueOn?: string;
  assignee?: string;
  assigneeEmployeeId?: string;
  pyrusTaskId?: string;
  externalNo?: string;
  surAssessedOn?: string;
  surPrevAssessedOn?: string;
  links?: { kind: string; targetId: string }[];
};

export type IncidentRow = IncidentInput & {
  riskName: string;
  authorLabel: string;
  updatedAt: string;
};

export type UniverseRow = {
  unitNames?: string[];
  processId: string;
  processName: string;
  units: string;
  residual: string;
  rank: number;
  source: string;
  incidentCount: number;
  openIncidentCount: number;
  openIncidentIds: string[];
  riskCount: number;
  controlCount: number;
  works: number;
  partial: number;
  failed: number;
  openRecommendations: number;
  planName: string;
};

export type AuditPlanItem = {
  testName: string;
  included: boolean;
  critical: boolean;
  method: string;
  score: number | null;
  id: number;
  processId: string;
  processName: string;
  unit: string;
  residual: string;
  source: string;
  incidentCount: number;
  reason: string;
  checked: string;
  result: string;
  controlId: string;
  controlName: string;
  /** План тестирования (этап 5). */
  objective: string;
  methods: string[];
  sources: string;
  sample: string;
  performerId: string;
  performerLabel: string;
  /** Результат: доказательства и кто внёс. */
  evidence: string;
  resultByLabel: string;
  resultAt: string | null;
  partialScope?: string;
};

export type AuditPlan = {
  programId: string | null;
  /** Строки годового плана, из которых проверка берёт область. */
  lines: { id: number; code?: string; name: string; startMonth: number; endMonth: number }[];
  kind: "planned" | "unplanned";
  triggerReason: string;
  submittedOn: string | null;
  reviewNote: string;
  dueOn: string | null;
  completedOn: string | null;
  scheduleHistory: { start: string | null; due: string | null; newStart: string; newDue: string; note: string; actor: string; at: string }[];
  plannedStartOn: string | null;
  startedOn: string | null;
  isUnplanned: boolean;
  id: string;
  name: string;
  period: string;
  status: string;
  comment: string;
  authorLabel: string;
  updatedAt: string;
  items: AuditPlanItem[];
};

export type Recommendation = {
  testId: number | null;
  continuityLineId?: number | null;
  auditId: string | null;
  auditName: string;
  riskLevel: string;
  followupNote: string;
  verifiedOn: string | null;
  id: string;
  title: string;
  body: string;
  owner: string;
  ownerEmployeeId?: string;
  dueOn: string;
  status: string;
  pyrusRef: string;
  processId: string;
  riskId: string;
  processName: string;
  riskName: string;
  authorLabel: string;
  updatedAt: string;
};

export type ArchiveRow = {
  kind: string;
  id: string;
  name: string;
  archivedAt: string;
};

export type DecisionRow = {
  id: number;
  entity: string;
  entityId: string;
  kind: string;
  summary: string;
  actorLabel: string;
  createdAt: string;
};

export type QualityReport = {
  tables: { label: string; rows: number }[];
  gaps: { label: string; count: number; hint: string; severity?: "error" | "warning" | "advice"; href?: string }[];
  units: { unit: string; processes: number; risks: number; openRisks: number }[];
  fill: { entity: string; field: string; filled: number; total: number }[];
  personal?: boolean;
};

export type DraftEnvelope = {
  draft: AssessmentDraft;
  updatedAt: string;
};

export type FilePayload = {
  filename: string;
  mime: string;
  contentBase64: string;
};

export type ExchangeResult = {
  processes: number;
  subprocesses: number;
  risks: number;
  controls: number;
  kris: number;
  it: number;
  os: number;
  ai: number;
  dictionaries: number;
  org: number;
  sessions: number;
  recommendations: number;
  incidents: number;
  notes: string[];
};
export const STATUSES = ["Черновик", "На оценке", "Принят", "Закрыт"] as const;


export type AuditProgram = {
  id: string;
  year: number;
  title: string;
  status: "Черновик" | "На согласовании" | "Утверждён" | "Корректировка";
  currentVersion: number;
  approvedLabel: string;
  approvedAt: string | null;
  reviewNote: string;
  authorLabel: string;
  lineCount: number;
  auditCount: number;
  unplannedCount: number;
  overdueStartCount: number;
};

/** Строка годового плана: названная плановая проверка из процессов и/или подразделений. */
export type PlanLine = {
  id: number;
  /** Номер проверки в плане: NN_YYYY. */
  code: string;
  name: string;
  position: number;
  startMonth: number;
  endMonth: number;
  kind: "planned" | "unplanned";
  reason: string;
  partialScope?: string;
  continuityPlanId?: number;
  exerciseStartedOn?: string | null;
  exerciseCompletedOn?: string | null;
  units: string[];
  /** Контроли больше не выбираются в годовом плане: список пуст, тесты — в тематической проверке. */
  processes: { id: string; name: string; controls: { id: string; name: string; included: boolean }[] }[];
};

/** Шаг 1 годового плана: процессы и подразделения на год. */
export type ProgramScope = { units: string[]; processes: { id: string; name: string }[]; exclusions?: Record<string, string>; exclusionNames?: Record<string, string> };

export type LineState = "Тематическая проверка не создана" | "Запланирована частично" | "Запланирована" | "Идёт" | "Выполнена";

export type PlanLineProgress = {
  state: LineState;
  processesTotal: number;
  processesCovered: number;
  controlsTotal: number;
  controlsCovered: number;
  uncovered: string[];
  audits: { id: string; name: string; plannedStartOn: string | null; dueOn: string | null; startedOn: string | null; completedOn: string | null; stage: string }[];
  overdueStart: boolean;
  overdueEnd: boolean;
};

export type PlanLineRow = PlanLine & { approved: boolean; progress: PlanLineProgress };

export type PlanScopePreview = {
  units: string[];
  processes: { id: string; name: string; units: string[]; controls: { id: string; name: string }[] }[];
};

export type PlanLineDetail = {
  programId: string;
  year: number;
  programTitle: string;
  programStatus: string;
  archivedAt: string | null;
  addedVersion: number;
  createdLabel: string;
  createdAt: string;
  signalId: number | null;
  line: PlanLine;
  approvedLine: PlanLine | null;
  approved: boolean;
  progress: PlanLineProgress;
  log: { id: number; kind: string; summary: string; actorLabel: string; createdAt: string }[];
};

export type PlannableProgram = {
  id: string;
  year: number;
  title: string;
  status: string;
  currentVersion: number;
  lines: (PlanLine & { removedInCorrection: boolean; progress: PlanLineProgress })[];
};

export type AuditSnapshotRow = {
  id: string;
  name: string;
  kind: string;
  triggerReason: string;
  plannedStartOn: string | null;
  dueOn: string | null;
  status: string;
  processes: string[];
};

export type AuditProgramVersion = {
  version: number;
  reason: string;
  status: "Черновик" | "На согласовании" | "Утверждена";
  /** Состав версии по строкам плана (с этапа 3). */
  lines: PlanLine[];
  /** Процессы и подразделения года в этой версии (с этапа 5). */
  scope: ProgramScope | null;
  /** Состав версии до перехода на строки плана — только для истории. */
  legacySnapshot: AuditSnapshotRow[];
  createdLabel: string;
  createdAt: string;
  submittedAt: string | null;
  approvedLabel: string;
  approvedAt: string | null;
  reviewNote: string;
};

export type ProgramAudit = {
  id: string;
  name: string;
  kind: "planned" | "unplanned";
  triggerReason: string;
  status: string;
  plannedStartOn: string | null;
  startedOn: string | null;
  dueOn: string | null;
  completedOn: string | null;
  submittedOn: string | null;
  overdueStart: boolean;
  overdueDue: boolean;
  processes: string[];
  processIds: string[];
  lineIds: number[];
  controlKeys: string[];
  incidentCountAtPlan: number;
  openRecommendations: number;
};

export type AuditProgramDetail = Omit<AuditProgram, "lineCount" | "auditCount" | "unplannedCount" | "overdueStartCount"> & {
  createdBy: string;
  today: string;
  /** Текущий состав плана (в черновике или корректировке — с изменениями). */
  lines: PlanLineRow[];
  /** Действующая утверждённая версия; null — план ещё не утверждали. */
  approvedLines: PlanLine[] | null;
  /** Шаг 1: процессы и подразделения года (текущие и в действующей утверждённой версии). */
  scope: ProgramScope;
  approvedScope: ProgramScope | null;
  audits: ProgramAudit[];
  versions: AuditProgramVersion[];
  log: { id: number; entity: string; entityId: string; kind: string; summary: string; actorLabel: string; createdAt: string; detail: { version?: number; lineId?: number; auditId?: string; changes?: string[] } | null }[];
};

export type RecommendationEvent = {
  id: number;
  kind: "created" | "status" | "due" | "followup" | "closed" | "note" | "escalated" | "escalation-resolved" | "pyrus" | "owner-remediation";
  fromStatus: string;
  toStatus: string;
  fromDue: string;
  toDue: string;
  note: string;
  actorLabel: string;
  createdAt: string;
};

export type MonitoringFlags = {
  open: boolean;
  overdue: boolean;
  overdueDays: number;
  escalated: boolean;
  escalationReasons: string[];
};

export type RecommendationCard = Recommendation & MonitoringFlags & {
  createdBy: string;
  escalatedAt: string | null;
  escalationNote: string;
  monitoredAt: string | null;
  doneAt: string | null;
  test: { id: number; name: string; processName: string; score: number | null; result: string; method: string } | null;
  history: RecommendationEvent[];
};

export type PlanSignal = {
  id: number;
  programId: string;
  processId: string;
  processName: string;
  auditId: string | null;
  auditName: string;
  lineId: number | null;
  lineName: string;
  inPlan: boolean;
  severity: "Высокий" | "Средний" | "Низкий";
  incidentCount: number;
  incidentIds: string[];
  summary: string;
  status: "new" | "accepted" | "rejected";
  decision: "" | "correction" | "unplanned" | "watch";
  decisionNote: string;
  decidedLabel: string;
  decidedAt: string | null;
  outcomeRef: string;
  createdAt: string;
  updatedAt: string;
};

export type ProcessAuditResult = {
  completedOn: string;
  score: number | null;
  scored: number;
  tests: number;
  criticalFailure: boolean;
  partial: boolean;
};

export type ProcessAuditResultMember = { id: string; name: string; email: string };

export type AuditScore = {
  auditId: string;
  auditName: string;
  processId: string;
  processName: string;
  score: number | null;
  scored: number;
  tests: number;
  criticalFailure: boolean;
  computedAt: string;
  completedOn: string | null;
};

export type DashboardAudit = {
  id: string;
  name: string;
  kind: string;
  stage: string;
  plannedStartOn: string | null;
  startedOn: string | null;
  dueOn: string | null;
  completedOn: string | null;
  overdueStart: boolean;
  overdueDue: boolean;
  startDelayDays: number | null;
};

export type SurDashboard = {
  today: string;
  programs: { id: string; year: number; title: string; status: string }[];
  program: { id: string; year: number; title: string; status: string; currentVersion: number } | null;
  /** Исполнение годового плана по строкам. */
  execution: { total: number; byState: { state: LineState; count: number }[]; overdueStart: number; overdueEnd: number; unplanned: number };
  lines: (PlanLine & { progress: PlanLineProgress })[];
  linesApproved: boolean;
  auditExecution: { total: number; done: number; inProgress: number; notStarted: number; overdueStart: number; overdueDue: number; unplanned: number };
  audits: DashboardAudit[];
  stages: { stage: string; audits: { id: string; name: string }[] }[];
  recommendations: {
    byLevel: { level: string; open: number; overdue: number; escalated: number }[];
    attention: {
      id: string; title: string; riskLevel: string; status: string; dueOn: string; overdueDays: number;
      escalated: boolean; escalationReasons: string[]; owner: string; auditId: string | null; auditName: string;
    }[];
  };
  signals: PlanSignal[];
  planUpdate: string;
  scores: AuditScore[];
};
