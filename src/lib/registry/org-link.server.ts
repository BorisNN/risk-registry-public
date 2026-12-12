import { can } from "./dictionary-access";
import { getSql, type Sql } from "../db";
import { fetchEffectiveAccess } from "./store";
import type { OrgLink } from "./org-link";
import { insertOrgLink, deleteOrgLink } from "./org-link-data";

async function authorize(userId: string) {
  if (!can(await fetchEffectiveAccess(userId), "write", "org_links")) {
    throw new Error("Справочники изменяет администрация");
  }
}

export async function addOrg(userId: string, link: OrgLink, transaction?: Sql) {
  await authorize(userId);
  if (transaction) return insertOrgLink(transaction, link);
  const sql = await getSql();
  await sql.transaction((tx) => insertOrgLink(tx, link));
}

export async function removeOrg(userId: string, link: OrgLink) {
  await authorize(userId);
  await deleteOrgLink(await getSql(), link);
}
