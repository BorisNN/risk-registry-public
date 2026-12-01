import type { GrantKey } from "./access";
import { withRegistryViews } from "./registry-read.server";
import * as registry from "./store";

function protect<Args extends unknown[], Result>(
  keys: readonly GrantKey[],
  mutate: (userId: string, ...args: Args) => Promise<Result>,
) {
  return (userId: string, ...args: Args) => registry.withRegistryImportTransaction(() =>
    withRegistryViews(userId, keys, () => mutate(userId, ...args)));
}

const riskProcess = ["view.risks", "view.processes"] as const;
const controlProcess = ["view.controls", "view.processes"] as const;
const controlRisk = ["view.controls", "view.risks"] as const;
const controlSystem = ["view.controls", "view.assets"] as const;
const indicatorRisk = ["view.kri", "view.risks"] as const;
const assetProcess = ["view.assets", "view.processes"] as const;

export const linkRiskProcess = protect(riskProcess, registry.linkRiskProcess);
export const unlinkRiskProcess = protect(riskProcess, registry.unlinkRiskProcess);
export const linkControlProcess = protect(controlProcess, registry.linkControlProcess);
export const unlinkControlProcess = protect(controlProcess, registry.unlinkControlProcess);
export const linkControlToRisk = protect(controlRisk, registry.linkControlToRisk);
export const unlinkControl = protect(controlRisk, registry.unlinkControl);
export const linkControlSystem = protect(controlSystem, registry.linkControlSystem);
export const unlinkControlSystem = protect(controlSystem, registry.unlinkControlSystem);
export const linkKriToRisk = protect(indicatorRisk, registry.linkKriToRisk);
export const unlinkKri = protect(indicatorRisk, registry.unlinkKri);
export const linkAsset = protect(assetProcess, registry.linkAsset);
export const unlinkAsset = protect(assetProcess, registry.unlinkAsset);
