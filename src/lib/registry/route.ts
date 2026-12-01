export type FileLink = { kind: "https" | "unc"; value: string };
export type Seat = "owner" | "executor" | "observer" | "expert" | "approver" | "final";
export type StageMode = "one" | "all" | "quorum";
export type VoteStatus = "waiting" | "pending" | "approved" | "returned" | "rejected" | "needs_review" | "skipped";

export type StageVote = {
  seat: Seat | string;
  status: string;
  active: boolean;
};

export type StageRule = {
  position: number;
  parallelGroup: string;
  mandatory: boolean;
  mode: StageMode | string;
  quorum: number;
};

const VOTERS = new Set(["expert", "approver", "final"]);

export function classifyFileLink(raw: unknown): FileLink {
  const value = String(raw ?? "").trim().slice(0, 500);
  if (!value) return { kind: "https", value: "" };
  if (value.startsWith("\\\\")) {
    if (value.endsWith("\\")) throw new Error("Укажите UNC-путь к файлу, а не к папке");
    const name = value.split("\\").filter(Boolean).pop() || "";
    if (!name.includes(".") || name.length < 3) throw new Error("Укажите UNC-путь к файлу, а не к папке");
    return { kind: "unc", value };
  }
  if (!/^https:\/\/[^\s]+$/i.test(value)) {
    throw new Error("Ссылка на файл — https или UNC-путь. Адрес папки не принимается.");
  }
  const path = value.split("?")[0].split("#")[0];
  if (path.endsWith("/")) throw new Error("Укажите ссылку на файл, а не на папку");
  const last = path.split("/").filter(Boolean).pop() || "";
  if (!last.includes(".")) throw new Error("Укажите ссылку на файл, а не на папку");
  return { kind: "https", value };
}

export function linkCheckLabel(status: string): string {
  if (status === "verified") return "Доступ проверен";
  if (status === "unavailable") return "Недоступен";
  return "Доступ не проверен";
}

export function acceptanceGaps(doc: {
  title?: string;
  number?: string;
  decidedOn?: string;
  origin?: string;
  fileUrl?: string;
  riskIds?: string[];
  reviewerEmployeeId?: string;
  reviewOn?: string;
  conditions?: string;
  indefinite?: boolean;
  validTo?: string;
  terms?: { conditions?: string }[];
}): string[] {
  const gaps: string[] = [];
  if (!String(doc.title || "").trim()) gaps.push("название");
  if (!String(doc.number || "").trim()) gaps.push("номер");
  if (!String(doc.decidedOn || "").trim()) gaps.push("дата решения");
  if (doc.origin !== "system" && !String(doc.fileUrl || "").trim()) gaps.push("ссылка на файл");
  if (!(doc.riskIds ?? []).length) gaps.push("риски");
  if (!String(doc.reviewerEmployeeId || "").trim()) gaps.push("ответственный из каталога");
  if (!String(doc.reviewOn || "").trim()) gaps.push("дата пересмотра");
  const own = String(doc.conditions || "").trim();
  const perRisk = (doc.terms ?? []).some((item) => String(item.conditions || "").trim());
  if (!own && !perRisk) gaps.push("условия принятия");
  if (!doc.indefinite && !String(doc.validTo || "").trim()) gaps.push("окончание действия или отметка «бессрочно»");
  return gaps;
}

export function materialAcceptanceChange(before: Record<string, unknown>, after: Record<string, unknown>): string[] {
  const fields: [string, string][] = [
    ["title", "название"],
    ["number", "номер"],
    ["conditions", "условия"],
    ["decidedOn", "дата решения"],
    ["validFrom", "начало действия"],
    ["validTo", "окончание действия"],
    ["indefinite", "бессрочность"],
  ];
  return fields.filter(([key]) => String(before[key] ?? "") !== String(after[key] ?? "")).map(([, label]) => label);
}

export function stageOutcome(votes: StageVote[], mandatory: boolean, mode: string, quorum: number): "pending" | "approved" | "returned" | "rejected" | "empty" | "skipped" {
  const live = votes.filter((vote) => VOTERS.has(vote.seat) && vote.active);
  if (!live.length) return mandatory ? "empty" : "skipped";
  if (live.some((vote) => vote.status === "rejected")) return "rejected";
  if (live.some((vote) => vote.status === "returned" || vote.status === "needs_review")) return "returned";
  const approved = live.filter((vote) => vote.status === "approved").length;
  if (mode === "all") return approved === live.length ? "approved" : "pending";
  if (mode === "quorum") {
    const need = Math.max(1, Math.min(quorum || 1, live.length));
    return approved >= need ? "approved" : "pending";
  }
  return approved >= 1 ? "approved" : "pending";
}

export function stageOpen(rules: StageRule[], position: number, parallelGroup: string, outcomes: Map<number, string>): boolean {
  return rules
    .filter((rule) => rule.position < position && !(parallelGroup && rule.parallelGroup === parallelGroup))
    .every((rule) => !rule.mandatory || outcomes.get(rule.position) === "approved");
}

export function routeFinished(outcomes: Array<{ mandatory: boolean; outcome: string }>): boolean {
  return outcomes.every((item) => !item.mandatory || item.outcome === "approved" || item.outcome === "skipped");
}
