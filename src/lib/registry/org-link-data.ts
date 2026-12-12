import type { Sql } from "../db";
import type { OrgLink } from "./org-link";

export async function insertOrgLink(sql: Sql, { employee, unit }: OrgLink) {
  await sql`insert into dictionaries (kind, value) values ('employee', ${employee}), ('unit', ${unit})
    on conflict (kind, value) do nothing`;
  await sql`insert into org_links (employee, unit) values (${employee}, ${unit})
    on conflict (employee, unit) do nothing`;
}

export async function deleteOrgLink(sql: Sql, { employee, unit }: OrgLink) {
  await sql`delete from org_links where employee = ${employee} and unit = ${unit}`;
}
