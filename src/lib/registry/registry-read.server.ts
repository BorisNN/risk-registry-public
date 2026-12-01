import type { GrantKey } from "./access";
import { exchangeError } from "./exchange-error";
import { fetchCatalogs, fetchEffectiveAccess } from "./store";
import type { Catalogs } from "./types";

const catalogRights = {
  dictionaries: ["view.refs", "view.assess", "view.processes", "view.risks", "view.controls", "view.kri", "view.assets", "view.incidents"],
  org: ["view.refs", "view.assess"],
  processes: ["view.processes"],
  subprocesses: ["view.processes"],
  controls: ["view.controls"],
  kris: ["view.kri"],
  it: ["view.assets"],
  os: ["view.assets"],
  risks: ["view.risks"],
  employees: ["view.refs", "view.quality", "act.edit", "act.incident", "act.accept", "act.assess", "act.bcp", "act.bia", "act.on_report"],
  counterparties: ["view.refs", "view.assets", "view.transfers", "view.on_report"],
  contracts: ["view.transfers"],
  aliases: ["view.refs", "view.assess", "view.controls", "view.kri"],
  aliasUse: ["view.refs"],
} satisfies Record<keyof Catalogs, GrantKey[]>;

export async function readRegistryCatalogs(userId: string, fields?: (keyof Catalogs)[]): Promise<Catalogs> {
  const access = await fetchEffectiveAccess(userId);
  const wanted = fields ?? (Object.keys(catalogRights) as (keyof Catalogs)[]);
  const visible = wanted.filter(field => access.assigned &&
    (access.isAdmin || catalogRights[field].some(key => access.allows[key])));
  return fetchCatalogs(visible) as Promise<Catalogs>;
}

export function withRegistryView<T>(userId: string, key: GrantKey, read: () => Promise<T>): Promise<T> {
  return withRegistryViews(userId, [key], read);
}

export async function withRegistryViews<T>(userId: string, keys: readonly GrantKey[], run: () => Promise<T>): Promise<T> {
  const access = await fetchEffectiveAccess(userId);
  if (!access.assigned || (!access.isAdmin && keys.some(key => !access.allows[key]))) {
    throw exchangeError(403, "Для вашей роли раздел недоступен");
  }
  return run();
}
