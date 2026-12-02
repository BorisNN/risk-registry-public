import type { Page, PageInput } from "./pagination";
import { canAccessAuditPlan, canReadRecommendations } from "@/lib/registry/access";
import { reportLinks } from "@/lib/registry/ui-copy";
import { createServerFn } from "@tanstack/react-start";
import type { PlanTableInput } from "@/lib/registry/audit/lines";
import { accessStatusMiddleware, authMiddleware } from "@/lib/auth/middleware";
import type {
  AcceptanceInput,
  AccessInfo,
  AiRow,
  ArchiveRow,
  AssessmentDraft,
  AssessmentResult,
  AssetInput,
  AssetRow,
  AuditPlan,
  Catalogs,
  ControlInput,
  ControlRow,
  DecisionRow,
  DraftEnvelope,
  FilePayload,
  IncidentInput,
  IncidentRow,
  ImportRow,
  KriInput,
  KriRow,
  Overview,
  ProcessDetail,
  ProcessFilter,
  ProcessInput,
  ProcessRow,
  QualityReport,
  ReportTable,
  RiskCard,
  RiskFilter,
  RiskInput,
  RiskRow,
  SubInput,
  TransferRow,
  UniverseRow,
  ExchangeResult,
} from "@/lib/registry/types";

type StoreApi = {
  fetchOverview: (userId: string) => Promise<Overview>;
  fetchProcesses: (userId: string, filter: ProcessFilter) => Promise<ProcessRow[]>;
  fetchProcess: (id: string, userId: string) => Promise<ProcessDetail | null>;
  saveProcess: (userId: string, input: ProcessInput) => Promise<{ id: string }>;
  saveProcessCard: (userId: string, data: { process: ProcessInput; links?: unknown; tech?: { code?: string | null; incidentOwnerId?: string | null } }) => Promise<{ id: string; expertRequestIds?: string[] }>;
  deleteProcess: (userId: string, id: string) => Promise<void>;
  saveSubprocess: (userId: string, input: SubInput) => Promise<{ id: string }>;
  deleteSubprocess: (userId: string, id: string) => Promise<void>;
  fetchRisks: (userId: string, filter: RiskFilter) => Promise<RiskRow[]>;
  fetchRisk: (id: string, userId: string) => Promise<RiskCard | null>;
  saveRisk: (userId: string, input: RiskInput) => Promise<{ id: string }>;
  saveRiskCard: (userId: string, data: { risk: RiskInput; links?: unknown; expectedUpdatedAt?: string }) => Promise<{ id: string; levelAfter?: string }>;
  saveAnchoredCard: (userId: string, data: unknown) => Promise<{ id: string; name: string; updatedAt: string }>;
  saveControlCard: (userId: string, data: unknown) => Promise<{ id: string; name: string; updatedAt: string }>;
  saveKriCard: (userId: string, data: unknown) => Promise<{ id: string; name: string; updatedAt: string }>;
  saveAssetCard: (userId: string, data: unknown) => Promise<{ id: string; name: string; updatedAt: string }>;
  setRiskStatus: (userId: string, id: string, status: string) => Promise<void>;
  deleteRisk: (userId: string, id: string) => Promise<void>;
  linkRiskProcess: (userId: string, data: { riskId: string; processId: string; subprocessId: string }) => Promise<void>;
  unlinkRiskProcess: (userId: string, linkId: number) => Promise<void>;
  linkControlProcess: (userId: string, data: { controlId: string; processId: string; subprocessId: string }) => Promise<void>;
  unlinkControlProcess: (userId: string, linkId: number) => Promise<void>;
  linkControlToRisk: (userId: string, data: unknown) => Promise<void>;
  unlinkControl: (userId: string, linkId: number) => Promise<void>;
  linkControlSystem: (userId: string, data: unknown) => Promise<void>;
  unlinkControlSystem: (userId: string, controlId: string, itId: string) => Promise<void>;
  linkKriToRisk: (userId: string, data: unknown) => Promise<void>;
  unlinkKri: (userId: string, linkId: number) => Promise<void>;
  fetchControls: (userId: string) => Promise<ControlRow[]>;
  saveControl: (userId: string, input: ControlInput) => Promise<{ id: string }>;
  deleteControl: (userId: string, id: string) => Promise<void>;
  fetchKris: (userId: string) => Promise<KriRow[]>;
  saveKri: (userId: string, input: KriInput) => Promise<{ id: string }>;
  deleteKri: (userId: string, id: string) => Promise<void>;
  fetchAssets: (userId: string) => Promise<AssetRow[]>;
  saveAsset: (userId: string, input: AssetInput) => Promise<{ id: string }>;
  deleteAsset: (userId: string, kind: string, id: string) => Promise<void>;
  linkAsset: (userId: string, data: unknown) => Promise<{ expertRequestId?: string }>;
  unlinkAsset: (userId: string, kind: string, linkId: number) => Promise<void>;
  addDictionary: (userId: string, kind: string, value: string) => Promise<void>;
  removeDictionary: (userId: string, kind: string, value: string) => Promise<void>;
  renameDictionary: (userId: string, kind: string, from: string, to: string) => Promise<void>;
  addOrg: (userId: string, employee: string, unit: string) => Promise<void>;
  removeOrg: (userId: string, employee: string, unit: string) => Promise<void>;
  fetchAccess: (userId: string) => Promise<AccessInfo>;
  addAdmin: (userId: string, email: string) => Promise<void>;
  removeAdmin: (userId: string, userIdToRemove: string) => Promise<void>;
  fetchDraft: (userId: string) => Promise<DraftEnvelope | null>;
  saveDraft: (userId: string, data: AssessmentDraft) => Promise<{ updatedAt: string }>;
  fetchAi: (processId: string, userId: string) => Promise<AiRow[]>;
  saveAi: (userId: string, input: { id: string; name: string; goal: string; processId: string }) => Promise<{ id: string }>;
  deleteAi: (userId: string, id: string) => Promise<void>;
  buildTemplateFile: () => Promise<FilePayload>;
  buildRegistryFile: (userId: string) => Promise<FilePayload>;
  importWorkbookFile: (userId: string, filename: string, contentBase64: string) => Promise<ExchangeResult>;
  submitAssessment: (userId: string, data: AssessmentDraft) => Promise<AssessmentResult>;
  importProcesses: (userId: string, rows: ImportRow[]) => Promise<{ created: number; reused: number; systems: number }>;
  listTransfers: () => Promise<TransferRow[]>;
  saveTransfer: (userId: string, data: unknown) => Promise<void>;
  deleteTransfer: (userId: string, id: string) => Promise<void>;
  listAcceptanceDocuments: (userId: string) => Promise<{ id: string; riskId: string; riskName: string; compiledOn: string; reviewOn: string; owner: string; initiator: string; justification: string; authorLabel: string }[]>;
  listAcceptanceRegistry: (userId: string) => Promise<{
    forms: { id: string; riskId: string; riskName: string; compiledOn: string; reviewOn: string; owner: string; initiator: string; justification: string; authorLabel: string }[];
    templates: { id: string; title: string; version: number; purpose: string; introducedOn: string; status: string; ownerLabel: string }[];
    documents: { id: string; number: string; version: number; title: string; origin: string; templateId: string | null; templateTitle: string; templateVersion: number; fileUrl: string; decidedOn: string; registeredOn: string; reviewOn: string; reviewer: string; conditions: string; justification: string; registrationStatus: string; authorLabel: string; risks: string; riskIds: string[] }[];
    reviews: { id: string; documentId: string; dueOn: string; status: string; result: string; decisionRef: string }[];
  }>;
  saveAcceptanceDocument: (userId: string, data: unknown) => Promise<{ id: string }>;
  openAcceptanceReview: (userId: string, documentId: string) => Promise<{ id: string }>;
  closeAcceptanceReview: (userId: string, data: { id: string; result: string; decisionRef: string }) => Promise<{ id: string }>;
  saveAcceptance: (userId: string, data: AcceptanceInput) => Promise<void>;
  recordAcceptanceAct: (userId: string, data: unknown) => Promise<void>;
  fetchQuality: (userId: string) => Promise<QualityReport>;
  fetchReports: (userId: string) => Promise<ReportTable[]>;
  archiveEntity: (userId: string, kind: string, id: string) => Promise<void>;
  assignRole: (userId: string, email: string, role: string) => Promise<void>;
  saveEmployee: (userId: string, data: { name: string; unit?: string }) => Promise<{ id: string; name: string; unit: string; active: boolean }>;
  setEmployeeActive: (userId: string, data: { id: string; active: boolean }) => Promise<{ id: string; active: boolean }>;
  saveCounterparty: (userId: string, data: { name: string; inn?: string }) => Promise<{ id: string; name: string; inn: string; active: boolean }>;
  saveContract: (userId: string, data: { counterpartyId: string; number: string; kind?: string; startsOn?: string; endsOn?: string; terms?: string }) => Promise<{ id: string; counterpartyId: string; number: string; kind: string; startsOn: string; endsOn: string }>;
  setExpertProfile: (userId: string, data: { email: string; kind: string; enabled?: boolean }) => Promise<void>;
  listExpertQueue: (userId: string) => Promise<{
    canRequest: boolean;
    profiles: ("it" | "is")[];
    requests: { id: string; kind: string; subjectKind: string; subjectId: string; subjectName: string; question: string; expected: string; reason: string; dueOn: string; assigneeId: string; assigneeLabel: string; status: string; result: string; answer: string; authorLabel: string; createdBy: string }[];
  }>;
  saveExpertRequest: (userId: string, data: unknown) => Promise<{ id: string }>;
  answerExpertRequest: (userId: string, data: unknown) => Promise<{ id: string }>;
  reassignExpertRequest: (userId: string, data: unknown) => Promise<{ id: string }>;
  saveRoleGrants: (userId: string, data: unknown) => Promise<void>;
  fetchIncidents: (userId: string) => Promise<IncidentRow[]>;
  saveIncident: (userId: string, input: IncidentInput) => Promise<{ id: string }>;
  claimRecord: (userId: string, input: { kind: string; id: string; action: "join" | "change-owner" }) => Promise<{ id: string; owner?: string; previousOwner?: string; changedOwner?: boolean }>;
  searchAssess: (userId: string, input: { scope?: string; unitId?: string; q?: string; limit?: number }) => Promise<{
    units: { id: string; name: string }[];
    blocked: string;
    canLink: boolean;
    hits: {
      kind: "process" | "subprocess";
      id: string;
      parentId: string;
      name: string;
      code: string;
      path: string;
      owner: string;
      assessedOn: string;
      prevAssessedOn: string;
      riskCount: number;
      controlCount: number;
      systemCount: number;
      relation: "primary" | "member" | "context" | "none";
    }[];
    truncated: boolean;
    elsewhere: number;
  }>;
  linkAssessUnit: (userId: string, input: { kind: string; targetId: string; unitId: string }) => Promise<{ created: boolean; relation: string; assessedOn?: string; owner?: string }>;
  finishProcessAssessment: (userId: string, input: { id: string; comment?: string }) => Promise<{ id: string; assessedOn: string; prevAssessedOn: string }>;
  saveReassessment: (userId: string, data: unknown) => Promise<void>;
  fetchVisibleUniverse: (userId: string) => Promise<UniverseRow[]>;
  fetchAuditPlans: () => Promise<AuditPlan[]>;
  startAuditPlan: (userId: string, id: string) => Promise<void>;
  createAuditPlan: (userId: string, data: unknown) => Promise<{ id: string }>;
  approveAuditPlan: (userId: string, id: string) => Promise<void>;
  fetchRecommendations: () => Promise<import("./types").Recommendation[]>;
  saveRecommendation: (userId: string, data: unknown) => Promise<{ id: string }>;
  changeAuditPlan: (userId: string, data: unknown) => Promise<void>;
  recordPlanCheck: (userId: string, data: unknown) => Promise<void>;
  refillPlanControls: (userId: string, data: { planId: string; processId: string }) => Promise<{ added: number }>;
  saveControlMarks: (userId: string, data: unknown) => Promise<void>;
  fetchDecisions: (userId: string) => Promise<DecisionRow[]>;
  fetchArchive: (userId: string) => Promise<ArchiveRow[]>;
  restoreEntity: (userId: string, kind: string, id: string) => Promise<void>;
  fetchAssessWindow: (userId: string) => Promise<{ from: string; due: string; canSet: boolean }>;
  saveAssessWindow: (userId: string, input: { from: string; due: string }) => Promise<void>;
  clearRegistry: (userId: string, phrase: string) => Promise<void>;
};

async function store(): Promise<StoreApi> {
  return (await import("./store")) as unknown as StoreApi;
}

const emptyProcessFilter = (): ProcessFilter => ({ q: "", unit: "", direction: "", mine: false });
const emptyRiskFilter = (): RiskFilter => ({
  q: "",
  levelAfter: "",
  riskType: "",
  status: "",
  mine: false,
});

export const getWorkplaceAnalytics = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./store")).fetchWorkplaceAnalytics(context.userId));

export const listOverview = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchOverview(context.userId));

export const getCatalogs = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: (keyof Catalogs)[] | undefined) => {
    const allowed = new Set(["dictionaries", "org", "processes", "subprocesses", "controls", "kris", "it", "os", "risks", "employees", "counterparties", "contracts", "aliases", "aliasUse"]);
    if (data !== undefined && (!Array.isArray(data) || data.some(key => !allowed.has(key)))) throw new Error("Неизвестный раздел справочника");
    return data;
  })
  .handler(async ({ context, data }) => (await import("./registry-read.server")).readRegistryCatalogs(context.userId, data));

export const listProcesses = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ProcessFilter | undefined) => ({ ...emptyProcessFilter(), ...data }))
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.processes", async () => (await store()).fetchProcesses(context.userId, data)));

export const getProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.processes", async () => (await store()).fetchProcess(data, context.userId)));

export const saveProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ProcessInput) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.processes", async () => (await store()).saveProcess(context.userId, data)));

export const saveProcessCard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { process: ProcessInput; links?: unknown; tech?: { code?: string | null; incidentOwnerId?: string | null } }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.processes", async () => (await store()).saveProcessCard(context.userId, data)));

export const removeProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteProcess(context.userId, data));

export const saveSubprocess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: SubInput) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.processes", async () => (await store()).saveSubprocess(context.userId, data)));

export const removeSubprocess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteSubprocess(context.userId, data));

export const listRisks = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: RiskFilter | undefined) => ({ ...emptyRiskFilter(), ...data }))
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.risks", async () => (await store()).fetchRisks(context.userId, data)));

export const getRisk = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.risks", async () => (await store()).fetchRisk(data, context.userId)));

export const saveRisk = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: RiskInput) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.risks", async () => (await store()).saveRisk(context.userId, data)));

export const saveRiskCard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { risk: RiskInput; links?: unknown; expectedUpdatedAt?: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.risks", async () => (await store()).saveRiskCard(context.userId, data)));

export const saveAnchoredCard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: {
    kind: "risk" | "control" | "process" | "kri" | "it" | "os";
    risk?: RiskInput;
    control?: ControlInput;
    process?: ProcessInput;
    kri?: KriInput;
    asset?: AssetInput;
    anchor?: Record<string, string>;
    links?: unknown;
    requestKey?: string;
    expectedUpdatedAt?: string;
  }) => data)
  .handler(async ({ context, data }) => (await store()).saveAnchoredCard(context.userId, data));

export const saveControlCard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { control: ControlInput; links?: unknown; expectedUpdatedAt?: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.controls", async () => (await store()).saveControlCard(context.userId, data)));

export const saveKriCard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kri: KriInput; addRisks?: string[]; createRisks?: unknown[]; expectedUpdatedAt?: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.kri", async () => (await store()).saveKriCard(context.userId, data)));

export const saveAssetCard = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { asset: AssetInput; creates?: unknown[]; expectedUpdatedAt?: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.assets", async () => (await store()).saveAssetCard(context.userId, data)));

export const setRiskStatus = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; status: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.risks", async () => (await store()).setRiskStatus(context.userId, data.id, data.status)));

export const removeRisk = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteRisk(context.userId, data));

export const linkRiskProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { riskId: string; processId: string; subprocessId: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).linkRiskProcess(context.userId, data));

export const linkControlProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { controlId: string; processId: string; subprocessId: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).linkControlProcess(context.userId, data));

export const unlinkControlProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((linkId: number) => linkId)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).unlinkControlProcess(context.userId, data));

export const unlinkRiskProcess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((linkId: number) => linkId)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).unlinkRiskProcess(context.userId, data));

export const linkControlToRisk = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (data: {
      riskId: string;
      controlId: string;
      name: string;
      description: string;
      controlType: string;
      frequency: string;
      executor: string;
      source: string;
      comment: string;
    }) => data,
  )
  .handler(async ({ context, data }) => (await import("./registry-links.server")).linkControlToRisk(context.userId, data));

export const unlinkControl = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((linkId: number) => linkId)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).unlinkControl(context.userId, data));

export const linkControlSystem = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { controlId: string; itId: string; itName: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).linkControlSystem(context.userId, data));

export const unlinkControlSystem = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { controlId: string; itId: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).unlinkControlSystem(context.userId, data.controlId, data.itId));

export const linkKriToRisk = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (data: {
      riskId: string;
      kriId: string;
      name: string;
      metric: string;
      kriType: string;
      frequency: string;
      owner: string;
      source: string;
      indicators: string;
      comment: string;
    }) => data,
  )
  .handler(async ({ context, data }) => (await import("./registry-links.server")).linkKriToRisk(context.userId, data));

export const unlinkKri = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((linkId: number) => linkId)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).unlinkKri(context.userId, data));

export const listControls = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.controls", async () => (await store()).fetchControls(context.userId)));

export const saveControl = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ControlInput) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.controls", async () => (await store()).saveControl(context.userId, data)));

export const removeControl = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteControl(context.userId, data));

export const listKris = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.kri", async () => (await store()).fetchKris(context.userId)));

export const saveKri = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: KriInput) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.kri", async () => (await store()).saveKri(context.userId, data)));

export const removeKri = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteKri(context.userId, data));

export const listAssets = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.assets", async () => (await store()).fetchAssets(context.userId)));

export const saveAsset = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: AssetInput) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.assets", async () => (await store()).saveAsset(context.userId, data)));

export const removeAsset = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: "it" | "os"; id: string }) => data)
  .handler(async ({ context, data }) => (await store()).deleteAsset(context.userId, data.kind, data.id));

export const linkAsset = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (data: { kind: "it" | "os"; assetId: string; name: string; processId: string; subprocessId: string }) =>
      data,
  )
  .handler(async ({ context, data }) => (await import("./registry-links.server")).linkAsset(context.userId, data));

export const unlinkAsset = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: "it" | "os"; linkId: number }) => data)
  .handler(async ({ context, data }) => (await import("./registry-links.server")).unlinkAsset(context.userId, data.kind, data.linkId));

export const addDictionary = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: string; value: string }) => data)
  .handler(async ({ context, data }) => (await store()).addDictionary(context.userId, data.kind, data.value));

export const removeDictionary = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: string; value: string }) => data)
  .handler(async ({ context, data }) => (await store()).removeDictionary(context.userId, data.kind, data.value));

export const renameDictionary = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: string; from: string; to: string }) => data)
  .handler(async ({ context, data }) => (await store()).renameDictionary(context.userId, data.kind, data.from, data.to));

export const addOrg = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { employee: string; unit: string }) => data)
  .handler(async ({ context, data }) => (await store()).addOrg(context.userId, data.employee, data.unit));

export const removeOrg = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { employee: string; unit: string }) => data)
  .handler(async ({ context, data }) => (await store()).removeOrg(context.userId, data.employee, data.unit));

export const signupAvailability = createServerFn({ method: "GET" }).handler(async () => {
  const { env, registryDemoEnabled, registrySignupEnabled } = await import("../env.server");
  const demo = registryDemoEnabled();
  const password = demo ? env("REGISTRY_DEMO_PUBLIC_PASSWORD") : undefined;
  return {
    demo,
    signUp: registrySignupEnabled(),
    demoAccess: password ? { email: "demo-nfo@example.com", password } : null,
  };
});

export const getAccess = createServerFn({ method: "GET" })
  .middleware([accessStatusMiddleware])
  .handler(async ({ context }) => (await store()).fetchAccess(context.userId));

export const addAdmin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((email: string) => email)
  .handler(async ({ context, data }) => (await store()).addAdmin(context.userId, data));

export const removeAdmin = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((userId: string) => userId)
  .handler(async ({ context, data }) => (await store()).removeAdmin(context.userId, data));

export const getDraft = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchDraft(context.userId));

export const saveDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: AssessmentDraft) => data)
  .handler(async ({ context, data }) => (await store()).saveDraft(context.userId, data));

export const listAi = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.assets", async () => (await store()).fetchAi("", context.userId)));

export const saveAi = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; name: string; goal: string; processId: string }) => data)
  .handler(async ({ context, data }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.assets", async () => (await store()).saveAi(context.userId, data)));

export const removeAi = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteAi(context.userId, data));

export const downloadTemplate = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async () => (await store()).buildTemplateFile());

export const downloadRegistry = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).buildRegistryFile(context.userId));

export const uploadRegistry = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { filename: string; contentBase64: string }) => data)
  .handler(async ({ context, data }) => (await store()).importWorkbookFile(context.userId, data.filename, data.contentBase64));

export const submitAssessment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: AssessmentDraft) => data)
  .handler(async ({ context, data }) => (await store()).submitAssessment(context.userId, data));

export const importProcesses = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: ImportRow[]) => (Array.isArray(data) ? data.slice(0, 500) : []))
  .handler(async ({ context, data }) => (await store()).importProcesses(context.userId, data));

export const getAssessWindow = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchAssessWindow(context.userId));

export const saveAssessWindowFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { from: string; due: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveAssessWindow(context.userId, data));

export const clearRegistryFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((phrase: string) => phrase)
  .handler(async ({ context, data }) => (await store()).clearRegistry(context.userId, data));

export const listTransfers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.transfers", async () => (await store()).listTransfers()));

export const saveTransfer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id?: string; riskId: string; kind?: string; counterparty?: string; counterpartyId?: string; contract?: string; contractId?: string; description?: string; dueOn?: string; pyrusTaskId?: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveTransfer(context.userId, data));

export const removeTransfer = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).deleteTransfer(context.userId, data));

export const listAcceptanceDocuments = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).listAcceptanceDocuments(context.userId));

export const listAcceptanceRegistry = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).listAcceptanceRegistry(context.userId));

export const saveAcceptanceDocument = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: {
    id?: string;
    title: string;
    number?: string;
    version?: number;
    origin?: string;
    fileUrl?: string;
    decidedOn?: string;
    reviewOn?: string;
    reviewer?: string;
    conditions?: string;
    justification?: string;
    riskIds?: string[];
    register?: boolean;
    validFrom?: string;
    validTo?: string;
    indefinite?: boolean;
    reviewerEmployeeId?: string;
    externalState?: string;
    newVersion?: boolean;
    signers?: { name?: string; authority?: string; employeeId?: string }[];
    links?: { kind?: string; targetId?: string }[];
  }) => data)
  .handler(async ({ context, data }) => (await store()).saveAcceptanceDocument(context.userId, data));

export const openAcceptanceReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((documentId: string) => documentId)
  .handler(async ({ context, data }) => (await store()).openAcceptanceReview(context.userId, data));

export const closeAcceptanceReview = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; result: string; decisionRef: string }) => data)
  .handler(async ({ context, data }) => (await store()).closeAcceptanceReview(context.userId, data));

export const getRouteCase = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { subjectKind: string; subjectId: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).readRoute(context.userId, data.subjectKind, data.subjectId));

export const startRouteCase = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { subjectKind: string; subjectId: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).startRoute(context.userId, data.subjectKind, data.subjectId));

export const assignRouteSeat = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { participantId: string; employeeId: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).assignRoute(context.userId, data.participantId, data.employeeId));

export const decideRouteSeat = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { participantId: string; decision: string; comment: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).decideRoute(context.userId, data.participantId, data.decision, data.comment));

export const addRouteObserver = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { caseId: string; employeeId: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).addRouteObserver(context.userId, data.caseId, data.employeeId));

export const reassignRouteSeat = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { participantId: string; employeeId: string; reason: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).reassignRoute(context.userId, data.participantId, data.employeeId, data.reason));

export const revokeRouteSeat = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { participantId: string; reason: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).revokeRoute(context.userId, data.participantId, data.reason));

export const listMyRouteTasks = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./route.server")).listMyRouteTasks(context.userId));

export const recordAcceptanceLinkCheck = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; result: string; note: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).recordLinkCheck(context.userId, data.id, data.result, data.note));

export const adoptAcceptanceForm = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((formId: string) => formId)
  .handler(async ({ context, data }) => (await import("./route.server")).adoptAcceptanceForm(context.userId, data));

export const saveAcceptanceTemplateVersion = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { title: string; purpose: string }) => data)
  .handler(async ({ context, data }) => (await import("./route.server")).saveTemplateVersion(context.userId, data.title, data.purpose));

export const saveAcceptance = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: AcceptanceInput) => data)
  .handler(async ({ context, data }) => (await store()).saveAcceptance(context.userId, data));

export const recordAcceptanceAct = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { riskId: string; role: string; person: string; action: string }) => data)
  .handler(async ({ context, data }) => (await store()).recordAcceptanceAct(context.userId, data));

export const claimRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: "process" | "subprocess"; id: string; action: "join" | "change-owner" }) => data)
  .handler(async ({ context, data }) => (await store()).claimRecord(context.userId, data));

export const searchAssess = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { scope?: "unit" | "org"; unitId?: string; q?: string; limit?: number }) => data ?? {})
  .handler(async ({ context, data }) => (await store()).searchAssess(context.userId, data));

export const linkAssessUnit = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: "process" | "subprocess"; targetId: string; unitId: string }) => data)
  .handler(async ({ context, data }) => (await store()).linkAssessUnit(context.userId, data));

export const finishProcessAssessment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; comment?: string }) => data)
  .handler(async ({ context, data }) => (await store()).finishProcessAssessment(context.userId, data));

async function assessServer() {
  return import("./self-assess.server");
}

export const loadAssessPlace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { unitId?: string; periodId?: string }) => data ?? {})
  .handler(async ({ context, data }) => (await assessServer()).loadAssessPlace(context.userId, data));

export const createAssessPeriod = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { title?: string; startsOn?: string; dueOn?: string; unitId?: string }) => data)
  .handler(async ({ context, data }) => (await assessServer()).createAssessPeriod(context.userId, data));

export const includeAssessRows = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { periodId?: string; unitId?: string; expectedVersion?: number; items?: { kind?: string; id?: string }[] }) => data)
  .handler(async ({ context, data }) => (await assessServer()).includeAssessRows(context.userId, data));

export const excludeAssessRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; reason?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await assessServer()).excludeAssessRow(context.userId, data));

export const saveAssessDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; conclusion?: string; comment?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await assessServer()).saveAssessDraft(context.userId, data));

export const startAssessRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await assessServer()).startAssessRow(context.userId, data));

export const completeAssessRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await assessServer()).completeAssessRow(context.userId, data));

export const reviseAssessRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; reason?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await assessServer()).reviseAssessRow(context.userId, data));

export const loadAssessDetail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId: string }) => data)
  .handler(async ({ context, data }) => (await assessServer()).loadAssessDetail(context.userId, data.rowId));

async function cycleServer() {
  return import("./assess-cycle.server");
}

export const loadCyclePlace = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { year?: number; unitId?: string; taskId?: string; registryId?: string }) => data ?? {})
  .handler(async ({ context, data }) => (await cycleServer()).loadCyclePlace(context.userId, data));

export const confirmPeriodYear = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { periodId?: string; year?: number; unitId?: string }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).confirmPeriodYear(context.userId, data));

export const loadCompositionBranch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { unitId: string; processId: string }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).loadCompositionBranch(context.userId, data));

export const saveProcessComposition = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: import("./assess-cycle").CompositionInput) => data)
  .handler(async ({ context, data }) => (await cycleServer()).saveProcessComposition(context.userId, data));

export const issueReviewTask = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { mode?: string; year?: number; reviewKind?: string; unitId?: string; registryId?: string; scopeKind?: string; processId?: string; executorId?: string; reason?: string; dueOn?: string; note?: string; confirmParallel?: boolean; clientRequestId?: string; expectedVersion?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).issueReviewTask(context.userId, data));

export const saveWorkDraft = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; conclusion?: string; comment?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).saveWorkDraft(context.userId, data));

export const startWorkRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).startWorkRow(context.userId, data));

export const completeWorkRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).completeWorkRow(context.userId, data));

export const excludeWorkRow = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; reason?: string; rowVersion?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).excludeWorkRow(context.userId, data));

export const changeTaskDue = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { taskId?: string; dueOn?: string; reason?: string; version?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).changeTaskDue(context.userId, data));

export const cancelReviewTask = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { taskId?: string; reason?: string; version?: number }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).cancelTask(context.userId, data));

export const openFollowUp = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { taskId?: string; reviewKind?: string; reason?: string; executorId?: string; dueOn?: string; clientRequestId?: string }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).openFollowUp(context.userId, data));

export const loadWorkDetail = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId: string; composition?: boolean }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).loadWorkDetail(context.userId, data.rowId, data.composition));

export const detachWorkLink = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { rowId?: string; composition?: boolean; kind?: string; objectId?: string }) => data)
  .handler(async ({ context, data }) => (await cycleServer()).detachWorkLink(context.userId, data));

export const loadExecutors = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { unitId?: string; registryId?: string; processId?: string }) => data ?? {})
  .handler(async ({ context, data }) => (await cycleServer()).loadExecutors(context.userId, data));

export const getQuality = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.quality", async () => (await store()).fetchQuality(context.userId)));

export const getReports = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const tables = await (await store()).fetchReports(context.userId);
    return tables.map((table) => ({ ...table, links: reportLinks(table.id, table.rows) }));
  });

const ARCHIVE_KINDS = ["process", "subprocess", "risk", "control", "kri", "it", "os", "transfer", "ai", "incident", "plan"] as const;

export const archiveRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: string; id: string }) => data)
  .handler(async ({ context, data }) => {
    if (!ARCHIVE_KINDS.includes(data.kind as (typeof ARCHIVE_KINDS)[number])) throw new Error("Неизвестный тип записи");
    return (await store()).archiveEntity(context.userId, data.kind as (typeof ARCHIVE_KINDS)[number], data.id);
  });

export const assignRole = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { email: string; role: string }) => data)
  .handler(async ({ context, data }) => (await store()).assignRole(context.userId, data.email, data.role));

export const saveEmployee = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { name: string; unit?: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveEmployee(context.userId, data));

export const setEmployeeActive = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; active: boolean }) => data)
  .handler(async ({ context, data }) => (await store()).setEmployeeActive(context.userId, data));

export const saveCounterparty = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { name: string; inn?: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveCounterparty(context.userId, data));

export const saveContract = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { counterpartyId: string; number: string; kind?: string; startsOn?: string; endsOn?: string; terms?: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveContract(context.userId, data));

export const setExpertProfile = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { email: string; kind: string; enabled?: boolean }) => data)
  .handler(async ({ context, data }) => (await store()).setExpertProfile(context.userId, data));

export const listExpertQueue = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).listExpertQueue(context.userId));

export const saveExpertRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: string; subjectKind: string; subjectId: string; question: string; expected?: string; reason?: string; dueOn: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveExpertRequest(context.userId, data));

export const answerExpertRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; result: string; answer: string }) => data)
  .handler(async ({ context, data }) => (await store()).answerExpertRequest(context.userId, data));

export const reassignExpertRequest = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; assigneeId: string }) => data)
  .handler(async ({ context, data }) => (await store()).reassignExpertRequest(context.userId, data));

export const saveRoleGrants = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { role: string; key: string; allowed: boolean }[]) => (Array.isArray(data) ? data.slice(0, 200) : []))
  .handler(async ({ context, data }) => (await store()).saveRoleGrants(context.userId, data));

export const listIncidents = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchIncidents(context.userId));

export const saveIncident = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: IncidentInput) => data)
  .handler(async ({ context, data }) => (await store()).saveIncident(context.userId, data));

export const saveReassessment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator(
    (data: {
      riskId: string;
      assessedOn: string;
      residual: string;
      justification: string;
      reviews: { controlId: string; result: string; comment: string }[];
    }) => data,
  )
  .handler(async ({ context, data }) => (await store()).saveReassessment(context.userId, data));

export const getUniverse = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchVisibleUniverse(context.userId));

export const listAuditPlans = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const db = await store();
    if (!canAccessAuditPlan(await db.fetchAccess(context.userId), "view.plan")) throw new Error("Для вашей роли проверки недоступны");
    return db.fetchAuditPlans();
  });

export const createAuditPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { name: string; lineIds: number[]; scope?: { processId: string; controlIds: string[] }[]; plannedStartOn: string; dueOn: string; requestKey?: string }) => data)
  .handler(async ({ context, data }) => (await store()).createAuditPlan(context.userId, data));

export const refillPlanControls = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { planId: string; processId: string }) => data)
  .handler(async ({ context, data }) => (await store()).refillPlanControls(context.userId, data));

export const approveAuditPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).approveAuditPlan(context.userId, data));

export const startAuditPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await store()).startAuditPlan(context.userId, data));

export const changeAuditPlan = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: {
    planId: string; action: "reschedule" | "add-test" | "include" | "critical" | "submit" | "return" | "complete" | "design" | "add-control";
    note?: string; start?: string; due?: string; processId?: string; itemId?: number; included?: boolean; controlId?: string;
    objective?: string; methods?: string[]; sources?: string; sample?: string; performerId?: string;
  }) => data)
  .handler(async ({ context, data }) => (await store()).changeAuditPlan(context.userId, data));

export const recordPlanCheck = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { itemId: number; checked: string; result: string; method: string; score: number | null; evidence?: string }) => data)
  .handler(async ({ context, data }) => (await store()).recordPlanCheck(context.userId, data));

export const listRecommendations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => {
    const db = await store();
    const access = await db.fetchAccess(context.userId);
    const canSeePlan = canAccessAuditPlan(access, "view.plan");
    if (!canReadRecommendations(access)) throw new Error("Для вашей роли рекомендации недоступны");
    const rows = await db.fetchRecommendations();
    return canSeePlan
      ? rows : rows.map(row => ({ ...row, auditId: null, auditName: "", testId: null }));
  });

export const saveRecommendationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id?: string; title: string; body?: string; owner?: string; dueOn?: string; status?: string; pyrusRef?: string; processId?: string; riskId?: string; riskLevel?: string; followupNote?: string; testId?: number; auditId?: string; continuityLineId?: number; dueReason?: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveRecommendation(context.userId, data));

export const saveControlMarks = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; surResult: string; auditResult: string }) => data)
  .handler(async ({ context, data }) => (await store()).saveControlMarks(context.userId, data));

export const listDecisions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchDecisions(context.userId));

export const listArchive = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await store()).fetchArchive(context.userId));

export const restoreRecord = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { kind: string; id: string }) => data)
  .handler(async ({ context, data }) => {
    if (!ARCHIVE_KINDS.includes(data.kind as (typeof ARCHIVE_KINDS)[number])) throw new Error("Неизвестный тип записи");
    return (await store()).restoreEntity(context.userId, data.kind as (typeof ARCHIVE_KINDS)[number], data.id);
  });

async function keys() {
  return import("./api-keys.server");
}

export const listApiKeys = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await keys()).listApiKeys(context.userId));

export const createApiKey = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { label: string; scope: string }) => data)
  .handler(async ({ context, data }) => (await keys()).createApiKey(context.userId, data.label, data.scope));

export const revokeApiKey = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await keys()).revokeApiKey(context.userId, data));

async function integration() {
  return import("./integration.server");
}

export const getIntegrationBrief = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await integration()).integrationBrief(context.userId));

export const listSsoGroups = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await integration()).listSsoGroups(context.userId));

export const saveSsoGroup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { groupName: string; role: string }) => data)
  .handler(async ({ context, data }) => (await integration()).saveSsoGroup(context.userId, data.groupName, data.role));

export const removeSsoGroup = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((groupName: string) => groupName)
  .handler(async ({ context, data }) => (await integration()).removeSsoGroup(context.userId, data));

async function directory() {
  return import("./directory.server");
}

export const getDirectoryAdmin = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await directory()).directoryAdmin(context.userId));

export const probeDirectory = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await directory()).probeDirectory(context.userId));

export const applyDirectorySnapshot = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: unknown) => data)
  .handler(async ({ context, data }) => (await directory()).applyDirectorySnapshot(context.userId, data));

export const confirmEmployeeMatch = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { entity: string; id: string; field: string; employeeId: string }) => data)
  .handler(async ({ context, data }) => (await directory()).confirmEmployeeMatch(context.userId, data));

export const saveRoleMapping = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { sourceKind: string; sourceKey: string; sourceLabel?: string; profile: string; scope?: string; validFrom?: string; validTo?: string }) => data)
  .handler(async ({ context, data }) => (await directory()).saveRoleMapping(context.userId, data));

export const previewRoleMapping = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await directory()).previewRoleMapping(context.userId, data));

export const confirmRoleMapping = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await directory()).confirmRoleMapping(context.userId, data));

export const saveActingAssignment = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { employeeId: string; coversEmployeeId: string; scope?: string; validFrom?: string; validTo?: string; reason?: string }) => data)
  .handler(async ({ context, data }) => (await directory()).saveActing(context.userId, data));

export const getPyrusRecommendations = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./pyrus.server")).pyrusRecommendations(context.userId));

export const refreshPyrusStatusesFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await import("./pyrus.server")).refreshPyrusStatuses(context.userId));

export const exchangeRecommendationFn = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; operation: "send" | "pull" | "bind"; taskId?: string }) => data)
  .handler(async ({ context, data }) => (await import("./pyrus.server")).exchangeRecommendation(context.userId, data));

async function programs() {
  return import("./audit/programs.server");
}

export const listAuditPrograms = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await programs()).fetchPrograms(context.userId));

export const getAuditProgram = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await programs()).fetchProgram(context.userId, data));

export const createAuditProgram = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { year: number; title?: string }) => data)
  .handler(async ({ context, data }) => (await programs()).addProgram(context.userId, data));

export const changeAuditProgram = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { programId: string; action: "submit" | "approve" | "return" | "correct"; note?: string }) => data)
  .handler(async ({ context, data }) => (await programs()).changeProgram(context.userId, data));

export const deleteAuditProgram = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { programId: string; confirmYear: string }) => data)
  .handler(async ({ context, data }) => (await programs()).removeProgram(context.userId, data));

export const getRecommendationHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await programs()).fetchRecommendationHistory(context.userId, data));

export const previewPlanLineScope = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { processIds?: string[]; units?: string[] }) => data)
  .handler(async ({ context, data }) => (await programs()).previewLineScope(context.userId, data));

export const saveAnnualScope = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { programId: string; processIds?: string[]; units?: string[]; correctionReason?: string }) => data)
  .handler(async ({ context, data }) => (await programs()).saveAnnualScope(context.userId, data));

export const getAuditTestOptions = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await programs()).fetchAuditTestOptions(context.userId, data));

export const savePlanLine = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: {
    programId: string; lineId?: number; name: string; startMonth: number; endMonth: number; reason: string; kind?: "planned" | "unplanned";
    processIds?: string[]; units?: string[]; excluded?: string[]; correctionReason?: string; signalId?: number; continuityPlanId?: number;
  }) => data)
  .handler(async ({ context, data }) => (await programs()).savePlanLine(context.userId, data));

export const getProcessAuditHistory = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await programs()).fetchProcessAuditHistory(context.userId));

export const savePlanTable = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: PlanTableInput) => data)
  .handler(async ({ context, data }) => (await programs()).savePlanTable(context.userId, data));

export const movePlanLine = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { programId: string; lineId: number; direction: "up" | "down"; correctionReason?: string }) => data)
  .handler(async ({ context, data }) => (await programs()).movePlanLine(context.userId, data));

export const removePlanLine = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { programId: string; lineId: number; correctionReason?: string }) => data)
  .handler(async ({ context, data }) => (await programs()).removePlanLine(context.userId, data));

export const getAuditLog = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await programs()).fetchAuditLog(context.userId, data));

export const getPlanLine = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: number) => id)
  .handler(async ({ context, data }) => (await programs()).fetchPlanLine(context.userId, data));

export const listPlannableLines = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await programs()).fetchPlannableLines(context.userId));

async function monitoring() {
  return import("./audit/monitoring.server");
}

export const getRecommendationCard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((id: string) => id)
  .handler(async ({ context, data }) => (await monitoring()).fetchRecommendationCard(context.userId, data));

export const changeRecommendationMonitoring = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { id: string; action: "note" | "escalate" | "resolve"; note: string }) => data)
  .handler(async ({ context, data }) => (await monitoring()).changeRecommendationMonitoring(context.userId, data));

export const getSurDashboard = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((data: { programId?: string; year?: number }) => data)
  .handler(async ({ context, data }) => (await monitoring()).fetchDashboard(context.userId, data));

export const listPlanSignals = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((programId: string) => programId)
  .handler(async ({ context, data }) => (await monitoring()).fetchSignals(context.userId, data));

export const changePlanSignal = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: import("./audit/monitoring.server").SignalAction) => data)
  .handler(async ({ context, data }) => (await monitoring()).changeSignal(context.userId, data));

export const getAuditScores = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((auditId: string) => auditId)
  .handler(async ({ context, data }) => (await monitoring()).fetchAuditScores(context.userId, data));

export const getLatestProcessScores = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .handler(async ({ context }) => (await monitoring()).fetchLatestScores(context.userId));

export const getProcessAuditResults = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((processId: string) => processId)
  .handler(async ({ context, data }) => (await monitoring()).fetchProcessAuditResults(context.userId, data));

export const getProcessAuditResultMembers = createServerFn({ method: "GET" })
  .middleware([authMiddleware])
  .validator((processId: string) => processId)
  .handler(async ({ context, data }) => (await monitoring()).fetchProcessAuditResultMembers(context.userId, data));

export const changeProcessAuditResultMember = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: import("./audit/monitoring.server").ProcessAuditResultMemberChange) => data)
  .handler(async ({ context, data }) => (await monitoring()).changeProcessAuditResultMember(context.userId, data));

export const getAuditImportTemplate = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((auditId: string) => auditId)
  .handler(async ({ context, data }) => (await monitoring()).buildAuditImportTemplate(context.userId, data));

export const importAuditResults = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: { auditId: string; filename: string; contentBase64: string; apply?: boolean }) => data)
  .handler(async ({ context, data }) => (await monitoring()).runAuditImport(context.userId, data));


export const listProcessesPage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: PageInput & { filter: ProcessFilter }) => ({ ...data, filter: { ...emptyProcessFilter(), ...data.filter } }))
  .handler(async ({ context, data }): Promise<Page<ProcessRow>> => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.processes", async () => (await import("./store")).fetchProcessesPage(context.userId, data)));

export const listRisksPage = createServerFn({ method: "POST" })
  .middleware([authMiddleware])
  .validator((data: PageInput & { filter: RiskFilter }) => ({ ...data, filter: { ...emptyRiskFilter(), ...data.filter } }))
  .handler(async ({ context, data }): Promise<Page<RiskRow>> => (await import("./registry-read.server")).withRegistryView(
    context.userId, "view.risks", async () => (await import("./store")).fetchRisksPage(context.userId, data)));
