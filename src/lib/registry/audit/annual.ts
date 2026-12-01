/**
 * Годовой план, шаг 1: набор процессов и подразделений на год. Из этого набора на шаге 2 составляют
 * таблицу плановых проверок (строки с номерами NN_ГГГГ, названием, областью и месяцами).
 *
 * Набор меняют в черновике или корректировке; утверждённый план переводится в корректировку только с причиной.
 * Подразделение или процесс, на которые опирается строка плана, из набора не исключаются.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { coverageCandidates, lockProgram, logDecision, prepareChange, programScope, type Actor, type ProgramScope, type Sql } from "./programs.ts";
import { diffScope } from "./progress.ts";

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function list(value: unknown, max: number): string[] {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => text(item, max)).filter(Boolean))];
}

async function unitProcessIds(sql: Sql, units: string[]): Promise<Set<string>> {
  if (!units.length) return new Set();
  const rows = await sql<{ processId: string }>`
    select process_id as "processId" from process_units where unit_name in (select jsonb_array_elements_text(${JSON.stringify(units)}::jsonb))
  `;
  return new Set(rows.map((row) => row.processId));
}

/** Строка плана может брать только процессы и подразделения из набора на год. */
export async function assertWithinProgramScope(
  sql: Sql,
  programId: string,
  scope: { units: string[]; processes: { id: string; name: string; units: string[] }[] },
): Promise<void> {
  const chosen = await programScope(sql, programId);
  if (!chosen.units.length && !chosen.processes.length) {
    throw new Error("Сначала выберите процессы и подразделения на год (шаг 1), затем добавляйте проверки в таблицу плана");
  }
  const units = new Set(chosen.units);
  const outsideUnits = scope.units.filter((unit) => !units.has(unit));
  if (outsideUnits.length) throw new Error(`Подразделения не входят в набор на год: ${outsideUnits.join(", ")}`);
  const allowed = new Set([...chosen.processes.map((process) => process.id), ...(await unitProcessIds(sql, chosen.units))]);
  const outside = scope.processes.filter((process) => !allowed.has(process.id));
  if (outside.length) throw new Error(`Процессы не входят в набор на год: ${outside.map((process) => `«${process.name}»`).join(", ")}`);
}

export type ScopeInput = { programId: unknown; processIds?: unknown; units?: unknown; correctionReason?: unknown };

/** Сохраняет набор на год. Изменение пишется в журнал плана; для утверждённого плана открывается корректировка. */
export async function saveProgramScope(sql: Sql, actor: Actor, input: ScopeInput): Promise<{ version: number; changes: string[] }> {
  const programId = text(input.programId, 40);
  const units = list(input.units, 200);
  const processIds = list(input.processIds, 40);
  if (!units.length && !processIds.length) throw new Error("Выберите хотя бы один процесс или подразделение");
  const program = await lockProgram(sql, programId);
  const known = new Set((await sql<{ unit: string }>`select distinct unit_name as unit from process_units`).map((row) => row.unit));
  const unknownUnits = units.filter((unit) => !known.has(unit));
  if (unknownUnits.length) throw new Error(`Подразделения не найдены: ${unknownUnits.join(", ")}`);
  const processes = processIds.length ? await sql<{ id: string; name: string }>`
    select id, name from processes where archived_at is null and id in (select jsonb_array_elements_text(${JSON.stringify(processIds)}::jsonb))
    order by name, id
  ` : [];
  if (processes.length !== processIds.length) throw new Error("Процесс не найден или перемещён в архив");
  const next: ProgramScope = { units: [...units].sort(), processes: processes.map((row) => ({ id: row.id, name: row.name })) };
  const before = await programScope(sql, programId);
  const changes = diffScope(before, next);
  if (!changes.length) return { version: program.currentVersion, changes };
  // Строки плана должны остаться внутри набора.
  const lines = await sql<{ code: string; name: string; units: unknown; processIds: string[] }>`
    select l.code, l.name, l.units,
           coalesce((select jsonb_agg(s.process_id) from audit_plan_line_scope s where s.line_id = l.id and s.control_id = ''), '[]'::jsonb) as "processIds"
    from audit_plan_lines l where l.program_id = ${programId} and l.archived_at is null and l.continuity_plan_id is null order by l.position, l.id
  `;
  const unitSet = new Set(next.units);
  const allowed = new Set([...next.processes.map((process) => process.id), ...(await unitProcessIds(sql, next.units))]);
  for (const line of lines) {
    const lineUnits = Array.isArray(line.units) ? line.units.map(String) : [];
    const missingUnit = lineUnits.find((unit) => !unitSet.has(unit));
    const missingProcess = (line.processIds ?? []).find((id) => !allowed.has(id));
    if (missingUnit || missingProcess) {
      throw new Error(`Строка ${line.code} «${line.name}» опирается на ${missingUnit ? `подразделение «${missingUnit}»` : "исключаемый процесс"}. Сначала измените или исключите строку`);
    }
  }
  const version = await prepareChange(sql, actor, program, input.correctionReason);
  const eligible = new Set((await coverageCandidates(sql, next)).filter(process => process.unitOnly).map(process => process.id));
  const exclusions = Object.fromEntries(Object.entries(before.exclusions ?? {}).filter(([id]) => eligible.has(id)));
  if (Object.keys(exclusions).length !== Object.keys(before.exclusions ?? {}).length) {
    await sql`update audit_programs set scope_exclusions = ${JSON.stringify(exclusions)}::jsonb where id = ${programId}`;
    changes.push("исключения пересмотрены по новому составу года");
  }
  await sql`delete from audit_program_scope where program_id = ${programId}`;
  for (const unit of next.units) {
    await sql`insert into audit_program_scope (program_id, kind, ref, name) values (${programId}, 'unit', ${unit}, ${unit})`;
  }
  for (const process of next.processes) {
    await sql`insert into audit_program_scope (program_id, kind, ref, name) values (${programId}, 'process', ${process.id}, ${process.name})`;
  }
  await logDecision(sql, actor, "program", programId, "scope",
    `Версия ${version}: изменён набор на год — ${changes.join("; ")}`, { version, changes });
  return { version, changes };
}

/**
 * Внеплановая строка (по сигналу или поручению) может затронуть процесс вне набора на год:
 * такой процесс или подразделение добавляется в набор той же корректировкой и пишется в журнал плана.
 */
export async function extendProgramScope(
  sql: Sql,
  actor: Actor,
  programId: string,
  version: number,
  scope: { units: string[]; processes: { id: string; name: string; units: string[] }[] },
): Promise<string[]> {
  const chosen = await programScope(sql, programId);
  const units = new Set(chosen.units);
  const addUnits = scope.units.filter((unit) => !units.has(unit));
  const allowed = new Set([...chosen.processes.map((process) => process.id), ...(await unitProcessIds(sql, [...units, ...addUnits]))]);
  const addProcesses = scope.processes.filter((process) => !allowed.has(process.id));
  for (const unit of addUnits) {
    await sql`insert into audit_program_scope (program_id, kind, ref, name) values (${programId}, 'unit', ${unit}, ${unit}) on conflict do nothing`;
  }
  for (const process of addProcesses) {
    await sql`insert into audit_program_scope (program_id, kind, ref, name) values (${programId}, 'process', ${process.id}, ${process.name}) on conflict do nothing`;
  }
  const changes = [...addUnits.map((unit) => `добавлено подразделение «${unit}»`), ...addProcesses.map((process) => `добавлен процесс «${process.name}»`)];
  if (changes.length) {
    await logDecision(sql, actor, "program", programId, "scope",
      `Версия ${version}: набор на год расширен для внеплановой проверки — ${changes.join("; ")}`, { version, changes });
  }
  return changes;
}
