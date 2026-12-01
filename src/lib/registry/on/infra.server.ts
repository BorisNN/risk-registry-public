import { exchangeError } from "@/lib/registry/exchange-error";
import { getSql } from "@/lib/db";
import { accessFor, needView, validated } from "./tech.server";
import { archiveOnInfrastructure, listClouds, listContacts, listOnAssets, putCloud, putContact, putOnAsset } from "./infra-data";
import { positiveId, validateAssetProfile, validateCloud, validateEndpoint } from "./infra-validation";

export async function readOnAssets(userId: string) {
  needView(await accessFor(userId, "read"), "view.assets");
  return listOnAssets(await getSql());
}

export async function writeOnAsset(userId: string, raw: unknown) {
  const access = await accessFor(userId, "write");
  needView(access, "view.assets");
  const row = validated(() => validateAssetProfile(raw));
  return (await getSql()).transaction(tx => putOnAsset(tx, { id: userId, label: access.label }, row));
}

export async function readOnContacts(userId: string) {
  await accessFor(userId, "read");
  return listContacts(await getSql());
}

export async function readOnClouds(userId: string) {
  needView(await accessFor(userId, "read"), "view.assets");
  return listClouds(await getSql());
}

export async function writeOnInfrastructure(userId: string, kind: "contact" | "cloud", raw: unknown) {
  const access = await accessFor(userId, "write");
  if (kind === "cloud") needView(access, "view.assets");
  const actor = { id: userId, label: access.label };
  const archive = (raw ?? {}) as { archive?: unknown; id?: unknown };
  const sql = await getSql();
  if (archive.archive === true) {
    if (!access.isAdmin && !access.allows["act.archive"]) throw exchangeError(403, "Для вашей роли архивирование недоступно");
    const id = validated(() => positiveId(archive.id));
    return sql.transaction(tx => archiveOnInfrastructure(tx, actor, kind, id));
  }
  if (kind === "contact") {
    const row = validated(() => validateEndpoint(raw));
    return sql.transaction(tx => putContact(tx, actor, row));
  }
  const row = validated(() => validateCloud(raw));
  return sql.transaction(tx => putCloud(tx, actor, row));
}
