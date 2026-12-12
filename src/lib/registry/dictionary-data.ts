import type { Sql } from "../db";
import type { DictionaryValue, DictionaryRename } from "./dictionary-input";

export async function ensureDict(sql: Sql, kind: string, value: string) {
	const v = value.trim();
	if (!v) return;
	await sql`
    insert into dictionaries (kind, value) values (${kind}, ${v})
    on conflict (kind, value) do nothing
  `;
}

const RENAMES: Record<string, readonly (readonly [string, string])[]> = {
	employee: [
		["processes", "owner"],
		["subprocesses", "owner"],
		["risks", "owner"],
		["controls", "executor"],
		["kris", "owner"],
		["it_systems", "owner"],
		["outsource", "owner"],
		["org_links", "employee"],
		["assessments", "initiator"]
	],
	unit: [
		["process_units", "unit_name"],
		["org_links", "unit"],
		["assessments", "unit"]
	],
	direction: [["processes", "direction"], ["assessments", "direction"]],
	level: [["risks", "level_before"], ["risks", "level_after"]],
	status: [["risks", "status"]],
	pd: [
		["processes", "is_pd"],
		["subprocesses", "is_pd"],
		["it_systems", "is_pd"],
		["outsource", "is_pd"]
	],
	tp: [
		["processes", "is_tp"],
		["subprocesses", "is_tp"],
		["it_systems", "is_tp"],
		["outsource", "is_tp"]
	],
	risk_type: [["risks", "risk_type"]],
	control_type: [["controls", "control_type"]],
	kri_type: [["kris", "kri_type"]],
	frequency: [["controls", "frequency"], ["kris", "frequency"]]
};
export async function renameDictionaryReferences(sql: Sql, kind: string, from: string, to: string) {
  for (const [table, column] of Object.hasOwn(RENAMES, kind) ? RENAMES[kind] : []) {
    await sql.query(`update ${table} set ${column} = $1 where ${column} = $2`, [to, from]);
  }
}

export async function removeDictionaryValue(sql: Sql, userId: string, { kind, value }: DictionaryValue) {
  const [row] = await sql<{ id: string }>`update dictionaries set ref_active = false, ref_changed_by = ${userId}
    where kind = ${kind} and value = ${value} and ref_active returning id::text as id`;
  if (row) {
    await sql`insert into reference_operations (actor_id, origin, changes)
      values (${userId}, 'table', ${JSON.stringify([{ id: row.id, kind, name: value, before: { active: true }, after: { active: false } }])}::jsonb)`;
  }
}

export async function renameDictionaryValue(sql: Sql, { kind, from, to }: DictionaryRename) {
  if (from === to) return;
  await sql`update dictionaries set value = ${to} where kind = ${kind} and value = ${from}`;
  await ensureDict(sql, kind, to);
  await renameDictionaryReferences(sql, kind, from, to);
}
