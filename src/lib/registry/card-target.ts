export type CardTarget = { kind: CardKind; id: string; draftKey?: string; focus?: string };
export type CardKind =
  | "process"
  | "risk"
  | "control"
  | "asset"
  | "kri"
  | "incident"
  | "recommendation"
  | "audit"
  | "line"
  | "bcp"
  | "bia"
  | "biaVersion"
  | "acceptance"
  | "stress"
  | "stressRun"
  | "bcpProcess";

const detailKinds = {
  processes: "process",
  risks: "risk",
  controls: "control",
  kri: "kri",
  recommendations: "recommendation",
  audits: "audit",
  "plan/lines": "line",
} as const;
const queryKinds = {
  controls: "control",
  assets: "asset",
  kri: "kri",
  incidents: "incident",
  acceptances: "acceptance",
  stress: "stress",
} as const;

export function resolveCardTarget(
  pathname: string,
  search: URLSearchParams,
): CardTarget | undefined {
  const path = pathname.replace(/\/$/, "");
  const detail = /^\/(processes|risks|controls|kri|recommendations|audits|plan\/lines)\/([^/]+)$/.exec(path);
  if (detail && detail[2] !== "new") {
    try {
      const kind = detailKinds[detail[1] as keyof typeof detailKinds];
      const id = decodeURIComponent(detail[2]);
      const focus = kind === "process" ? search.get("sub") || undefined : kind === "risk" ? search.get("transfer") || undefined : undefined;
      return focus ? { kind, id, focus } : { kind, id };
    } catch {
      return;
    }
  }
  const list = path.slice(1);
  if (Object.hasOwn(queryKinds, list)) {
    const id = search.get("card");
    if (id) return { kind: queryKinds[list as keyof typeof queryKinds], id };
  }
  if (path === "/bcp" && /^\d+$/.test(search.get("id") ?? ""))
    return { kind: "bcp", id: search.get("id")! };
  if (path === "/stress" && /^\d+$/.test(search.get("run") ?? ""))
    return { kind: "stressRun", id: search.get("run")! };
  if (path === "/bcp" && search.get("process"))
    return { kind: "bcpProcess", id: search.get("process")! };
  if (path === "/bia" && /^\d+$/.test(search.get("id") ?? ""))
    return { kind: "biaVersion", id: search.get("id")! };
  if (path === "/bia" && search.get("process")) return { kind: "bia", id: search.get("process")! };
}

// A record URL can be used by both a registry row and a relationship. The link
// declares its intent so adding a record type never changes registry navigation.
export function resolveRelatedCardTarget(
  navigation: string | undefined,
  pathname: string,
  search: URLSearchParams,
) {
  return navigation === "related" ? resolveCardTarget(pathname, search) : undefined;
}
