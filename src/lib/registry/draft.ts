import type { AssessmentControl, AssessmentDraft, AssessmentKri, AssessmentRisk, AssessmentSubprocess, AssetDraft } from "@/lib/registry/types";

export function blankAsset(): AssetDraft {
  return { name: "", description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "" };
}

export function blankControl(): AssessmentControl {
  return {
    name: "",
    riskName: "",
    description: "",
    controlType: "",
    frequency: "",
    executor: "",
    source: "",
    comment: "",
    goal: "",
    procedureText: "",
    coverage: "",
    owner: "",
    reviewer: "",
    automation: "",
    actionKind: "",
    triggerText: "",
    exceptionRule: "",
    evidence: "",
    evidencePlace: "",
    deviationAction: "",
    implStatus: "",
    basis: "",
  };
}

export function blankKri(): AssessmentKri {
  return {
    name: "",
    riskName: "",
    metric: "",
    kriType: "",
    frequency: "",
    owner: "",
    source: "",
    indicators: "",
    comment: "",
  };
}

export function blankAnchor(): AssessmentDraft["anchor"] {
  return { name: "", description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "" };
}

export function blankSubprocess(): AssessmentSubprocess {
  return {
    name: "",
    description: "",
    owner: "",
    isPd: "Нет",
    isTp: "Не связан",
    comment: "",
    assetsIt: [],
    assetsOs: [],
    risks: [],
    controls: [],
    kris: [],
    subprocesses: [],
  };
}

export function blankRisk(): AssessmentRisk {
  return {
    name: "",
    description: "",
    owner: "",
    levelBefore: "Не оценено",
    levelAfter: "Не оценено",
    riskType: "",
    status: "Черновик",
    comment: "",
    unit: "",
    scope: "",
    causes: "",
    eventText: "",
    consequences: "",
    source: "",
    basis: "",
    nextReview: "",
    subprocessName: "",
    controlName: "",
    controlDescription: "",
    controlType: "",
    controlFrequency: "",
    controlExecutor: "",
    controlSource: "",
    controlComment: "",
    controlGoal: "",
    controlProcedure: "",
    controlCoverage: "",
    controlOwner: "",
    controlReviewer: "",
    controlAutomation: "",
    controlAction: "",
    controlTrigger: "",
    controlException: "",
    controlEvidence: "",
    controlEvidencePlace: "",
    controlDeviation: "",
    controlImplStatus: "",
    controlBasis: "",
    kriName: "",
    kriMetric: "",
    kriType: "",
    kriFrequency: "",
    kriOwner: "",
    kriSource: "",
    kriIndicators: "",
    kriComment: "",
  };
}

export function blankDraft(): AssessmentDraft {
  return {
    initiator: "",
    direction: "",
    unit: "",
    processMode: "existing",
    processId: "",
    process: { name: "", description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "", units: [] },
    anchorSubId: "",
    anchor: blankAnchor(),
    subprocesses: [],
    itNames: [],
    osNames: [],
    assetsIt: [],
    assetsOs: [],
    ai: [],
    risks: [],
    controls: [],
    kris: [],
  };
}

export function normalizeSubprocess(item: Partial<AssessmentSubprocess> | null | undefined): AssessmentSubprocess {
  const row = item ?? {};
  return {
    ...blankSubprocess(),
    ...row,
    assetsIt: (row.assetsIt ?? []).map((asset) => ({ ...blankAsset(), ...asset })),
    assetsOs: (row.assetsOs ?? []).map((asset) => ({ ...blankAsset(), ...asset })),
    risks: (row.risks ?? []).map((risk) => ({ ...blankRisk(), ...risk })),
    controls: (row.controls ?? []).map((control) => ({ ...blankControl(), ...control })),
    kris: (row.kris ?? []).map((kri) => ({ ...blankKri(), ...kri })),
    subprocesses: (row.subprocesses ?? []).map((child) => normalizeSubprocess(child)),
  };
}

export function normalizeDraft(raw: Partial<AssessmentDraft> | null | undefined): AssessmentDraft {
  const base = blankDraft();
  if (!raw || typeof raw !== "object") return base;
  return {
    ...base,
    ...raw,
    processMode: raw.processMode === "new" ? "new" : "existing",
    process: { ...base.process, ...(raw.process ?? {}) },
    anchorSubId: raw.anchorSubId ?? "",
    anchor: { ...blankAnchor(), ...(raw.anchor ?? {}) },
    subprocesses: (raw.subprocesses ?? []).map((item) => normalizeSubprocess(item)),
    itNames: raw.itNames ?? [],
    osNames: raw.osNames ?? [],
    assetsIt: (raw.assetsIt ?? []).map((item) => ({
      ...blankAsset(),
      ...item,
    })),
    assetsOs: (raw.assetsOs ?? []).map((item) => ({
      ...blankAsset(),
      ...item,
    })),
    ai: (raw.ai ?? []).map((item) => ({ name: item.name || "", goal: item.goal || "", id: item.id })),
    risks: (raw.risks ?? []).map((item) => ({ ...blankRisk(), ...item })),
    controls: (raw.controls ?? []).map((item) => ({ ...blankControl(), ...item })),
    kris: (raw.kris ?? []).map((item) => ({ ...blankKri(), ...item })),
  };
}
