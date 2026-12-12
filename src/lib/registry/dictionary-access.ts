type DictionaryAccess = { isAdmin: boolean; role: string };

export function can(access: DictionaryAccess, action: "write", resource: "dictionary" | "org_links", kind?: string) {
  if (action !== "write") return false;
  if (access.isAdmin) return true;
  return resource === "dictionary" && (kind === "risk_type" || kind === "risk_subtype")
    && ["sur", "sur_head"].includes(access.role);
}
