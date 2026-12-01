/**
 * Строки годового плана: названные плановые проверки с номером NN_ГГГГ. Строка — сочетание процессов и/или
 * подразделений из набора плана на год (шаг 1), с очерёдностью, плановыми месяцами и причиной включения.
 * Контроли здесь не выбираются: их подбирают по каждому процессу в тематической проверке.
 *
 * Менять строки можно в черновике плана или в корректировке. Утверждённый план переводится в корректировку
 * только с причиной. Каждое добавление, изменение, перестановка и исключение пишется в журнал плана.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import {
  lineSnapshot,
  lockProgram,
  logDecision,
  prepareChange,
  approvedLines,
  programAudits,
  programScope,
  validateCoverage,
  type Actor,
  type LineSnapshot,
  type Sql,
} from "./programs.ts";
import { diffLines, lineCode, lineProgress, monthRange, planTableSnapshot, type AuditForProgress } from "./progress.ts";
import { assertWithinProgramScope, extendProgramScope } from "./annual.ts";
import { linkSignalToLine } from "./signals.ts";

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

function list(value: unknown, max: number): string[] {
  return [...new Set((Array.isArray(value) ? value : []).map((item) => text(item, max)).filter(Boolean))];
}

function month(value: unknown): number {
  const n = Number(value);
  return Number.isInteger(n) && n >= 1 && n <= 12 ? n : 0;
}

export type ScopePreview = {
  units: string[];
  processes: { id: string; name: string; units: string[]; controls: { id: string; name: string }[] }[];
};

/**
 * Процессы и контроли будущей строки: выбранные процессы плюс все процессы выбранных подразделений.
 * Процесс, выбранный несколькими способами, попадает один раз. Контроли — текущие связи процесс → риск → контроль.
 */
export async function resolveLineScope(sql: Sql, input: { processIds?: unknown; units?: unknown }): Promise<ScopePreview> {
  const units = list(input.units, 200);
  const ids = new Set(list(input.processIds, 40));
  for (const unit of units) {
    for (const row of await sql<{ processId: string }>`select process_id as "processId" from process_units where unit_name = ${unit}`) ids.add(row.processId);
  }
  if (!ids.size) return { units, processes: [] };
  const wanted = [...ids];
  const processes = await sql<{ id: string; name: string }>`
    select id, name from processes where archived_at is null and id in (select jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb)) order by name, id
  `;
  const unitRows = await sql<{ processId: string; unit: string }>`
    select process_id as "processId", unit_name as unit from process_units where process_id in (select jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb)) order by unit_name
  `;
  const controls = await sql<{ processId: string; id: string; name: string }>`
    select distinct rl.process_id as "processId", c.id, c.name
    from risk_links rl
    join control_links cl on cl.risk_id = rl.risk_id
    join controls c on c.id = cl.control_id and c.archived_at is null
    where rl.process_id in (select jsonb_array_elements_text(${JSON.stringify(wanted)}::jsonb))
    order by c.name, c.id
  `;
  return {
    units,
    processes: processes.map((process) => ({
      id: process.id,
      name: process.name,
      units: unitRows.filter((row) => row.processId === process.id).map((row) => row.unit),
      controls: controls.filter((row) => row.processId === process.id).map((row) => ({ id: row.id, name: row.name })),
    })),
  };
}

export type LineInput = {
  programId: unknown;
  lineId?: unknown;
  name: unknown;
  startMonth: unknown;
  endMonth: unknown;
  reason: unknown;
  kind?: unknown;
  continuityPlanId?: unknown;
  processIds?: unknown;
  units?: unknown;
  exactProcesses?: boolean;
  partialScope?: unknown;
  /** Исключённые контроли в виде `процесс:контроль`. По умолчанию в область входят все связанные контроли. */
  excluded?: unknown;
  /** Причина корректировки, если план уже утверждён. */
  correctionReason?: unknown;
  signalId?: unknown;
};

/** Следующий номер NN_ГГГГ. После утверждения учитываются и исключённые строки, чтобы номер не повторился. */
async function nextLineCode(sql: Sql, programId: string, year: number, includeArchived: boolean): Promise<string> {
  const rows = await sql<{ code: string }>`
    select code from audit_plan_lines where program_id = ${programId} and (archived_at is null or ${includeArchived})
  `;
  const max = rows.reduce((top, row) => Math.max(top, Number.parseInt(String(row.code).split("_")[0], 10) || 0), 0);
  return lineCode(max + 1, year);
}

async function lockLine(sql: Sql, programId: string, lineId: number) {
  const row = (await sql<{ id: number; name: string; continuityPlanId: number | null }>`
    select id::int as id, name, continuity_plan_id as "continuityPlanId" from audit_plan_lines where id = ${lineId} and program_id = ${programId} and archived_at is null for update
  `)[0];
  if (!row) throw new Error("Строка плана не найдена");
  return row;
}

function requireExerciseEdit(continuityPlanId: unknown, canEditExercises: boolean) {
  if (continuityPlanId != null && !canEditExercises) throw new Error("Для вашей роли планирование испытаний недоступно");
}

/** Добавляет или меняет строку плана. Состав области фиксируется при сохранении. */
export async function saveLine(sql: Sql, actor: Actor, input: LineInput, canEditExercises = false): Promise<{ id: number; version: number }> {
  const programId = text(input.programId, 40);
  const name = text(input.name, 300);
  const startMonth = month(input.startMonth);
  const endMonth = month(input.endMonth);
  const reason = text(input.reason, 2000);
  const kind = input.kind === "unplanned" ? "unplanned" : "planned";
  if (!name) throw new Error("Дайте строке плана название");
  if (!startMonth || !endMonth) throw new Error("Укажите месяцы начала и окончания проверки");
  if (endMonth < startMonth) throw new Error("Месяц окончания не может быть раньше месяца начала");
  if (!reason) throw new Error(kind === "unplanned" ? "Укажите основание внеплановой проверки" : "Укажите причину включения в план");
  const program = await lockProgram(sql, programId);
  const lineId = Number(input.lineId) || 0;
  const existing = lineId ? await lockLine(sql, programId, lineId) : null;
  const continuityPlanId = existing?.continuityPlanId ?? input.continuityPlanId ?? null;
  requireExerciseEdit(continuityPlanId, canEditExercises);
  if (input.continuityPlanId != null && existing && input.continuityPlanId !== existing.continuityPlanId) {
    throw new Error("План непрерывности закрепляется при создании строки испытания");
  }
  if (continuityPlanId !== null && (typeof continuityPlanId !== "number" || !Number.isSafeInteger(continuityPlanId) || continuityPlanId < 1)) {
    throw new Error("Выберите утверждённый план непрерывности");
  }
  const continuityProcesses = continuityPlanId ? await sql<{ id: string }>`
    select q.process_id as id from continuity_plan_processes q join continuity_plans c on c.id = q.plan_id
    where q.plan_id = ${continuityPlanId} and not c.is_template and (c.status = 'approved' or ${Boolean(existing)})
  ` : [];
  if (continuityPlanId && !continuityProcesses.length) throw new Error("Выберите утверждённый план непрерывности");
  if (continuityPlanId && input.signalId) throw new Error("Сигнал по инцидентам можно связать со строкой тематической проверки");
  const scope = await resolveLineScope(sql, continuityPlanId ? { processIds: continuityProcesses.map(row => row.id) }
    : input.exactProcesses ? { processIds: input.processIds } : input);
  if (continuityPlanId && scope.processes.length !== continuityProcesses.length) throw new Error("В области испытания есть архивный процесс");
  if (input.exactProcesses && !continuityPlanId) {
    scope.units = list(input.units, 200);
    const emptyUnit = scope.units.find(unit => !scope.processes.some(process => process.units.includes(unit)));
    if (emptyUnit) throw new Error(`Выберите хотя бы один процесс подразделения «${emptyUnit}»`);
  }
  const partialScope = continuityPlanId ? "" : text(input.partialScope, 2000);
  if (!scope.processes.length) throw new Error("Выберите процессы или подразделения");
  if (kind === "planned" && !continuityPlanId) await assertWithinProgramScope(sql, programId, scope);
  const version = await prepareChange(sql, actor, program, input.correctionReason);
  if (kind === "unplanned" && !continuityPlanId) await extendProgramScope(sql, actor, programId, version, scope);
  const before = lineId ? (await lineSnapshot(sql, programId, [lineId]))[0] : undefined;
  let id = lineId;
  if (lineId) {
    await sql`
      update audit_plan_lines set name = ${name}, start_month = ${startMonth}, end_month = ${endMonth}, reason = ${reason},
        kind = ${kind}, units = ${JSON.stringify(scope.units)}::jsonb, partial_scope = ${partialScope}, updated_at = now()
      where id = ${lineId}
    `;
    await sql`delete from audit_plan_line_scope where line_id = ${lineId}`;
  } else {
    const position = (await sql<{ n: number }>`
      select coalesce(max(position), 0)::int + 1 as n from audit_plan_lines where program_id = ${programId} and archived_at is null
    `)[0].n;
    const code = await nextLineCode(sql, programId, program.year, program.currentVersion > 0);
    id = (await sql<{ id: number }>`
      insert into audit_plan_lines (program_id, code, name, position, start_month, end_month, kind, reason, units, partial_scope, added_version, created_by, created_label, continuity_plan_id)
      values (${programId}, ${code}, ${name}, ${position}, ${startMonth}, ${endMonth}, ${kind}, ${reason}, ${JSON.stringify(scope.units)}::jsonb, ${partialScope},
              ${version}, ${actor.id}, ${actor.label}, ${continuityPlanId})
      returning id::int as id
    `)[0].id;
  }
  for (const process of scope.processes) {
    await sql`
      insert into audit_plan_line_scope (line_id, process_id, process_name, control_id, control_name, included)
      values (${id}, ${process.id}, ${process.name}, '', '', true)
    `;
  }
  const after = (await lineSnapshot(sql, programId, [id]))[0];
  if (before) {
    const changes = diffLines([before], [after]);
    await logDecision(sql, actor, "program", programId, "line-change",
      `Версия ${version}: изменена строка ${after.code} «${name}»${changes.length ? `: ${changes.join("; ")}` : " (без изменений состава)"}`,
      { version, lineId: id, changes });
  } else {
    await logDecision(sql, actor, "program", programId, "line-add",
      `Версия ${version}: добавлена${kind === "unplanned" ? " внеплановая" : ""} строка ${after.code} «${name}» (${monthRange(startMonth, endMonth)}), процессов: ${after.processes.length}${scope.units.length ? `, подразделений: ${scope.units.length}` : ""}. Причина: ${reason}`,
      { version, lineId: id, kind, code: after.code });
  }
  if (!before && input.signalId !== undefined && input.signalId !== null && input.signalId !== "") {
    await linkSignalToLine(sql, actor, input.signalId, id);
  }
  return { id, version };
}

/** Перемещает строку на одну позицию вверх или вниз. Порядок строк — очерёдность проверок в плане. */
export async function moveLine(
  sql: Sql,
  actor: Actor,
  input: { programId: unknown; lineId: unknown; direction: unknown; correctionReason?: unknown },
  canEditExercises = false,
): Promise<void> {
  const programId = text(input.programId, 40);
  const lineId = Number(input.lineId) || 0;
  const program = await lockProgram(sql, programId);
  const line = await lockLine(sql, programId, lineId);
  const ordered = await sql<{ id: number; code: string; continuityPlanId: number | null }>`
    select id::int as id, code, continuity_plan_id as "continuityPlanId" from audit_plan_lines where program_id = ${programId} and archived_at is null order by position, id
  `;
  const ids = ordered.map((row) => Number(row.id));
  const codes = ordered.map((row) => row.code);
  const at = ids.indexOf(lineId);
  const to = input.direction === "up" ? at - 1 : at + 1;
  if (at < 0 || to < 0 || to >= ids.length) throw new Error(input.direction === "up" ? "Строка уже первая" : "Строка уже последняя");
  requireExerciseEdit(line.continuityPlanId ?? ordered[to].continuityPlanId, canEditExercises);
  const version = await prepareChange(sql, actor, program, input.correctionReason);
  [ids[at], ids[to]] = [ids[to], ids[at]];
  // Номер следует за местом в таблице: две переставленные строки меняются номерами, остальные номера не меняются.
  for (const [index, id] of ids.entries()) {
    await sql`update audit_plan_lines set position = ${index + 1}, code = ${codes[index]},
      updated_at = case when id = ${lineId} then now() else updated_at end where id = ${id}`;
  }
  await logDecision(sql, actor, "program", programId, "line-move",
    `Версия ${version}: строка «${line.name}» перемещена ${input.direction === "up" ? "выше" : "ниже"}, теперь ${codes[to]}`,
    { version, lineId, position: to + 1, code: codes[to], lineIds: [ids[at], ids[to]] });
}

/** Исключает строку из плана (в архив). Строку с тематическими проверками сначала освобождают от них. */
export async function removeLine(
  sql: Sql,
  actor: Actor,
  input: { programId: unknown; lineId: unknown; correctionReason?: unknown },
  canEditExercises = false,
): Promise<void> {
  const programId = text(input.programId, 40);
  const lineId = Number(input.lineId) || 0;
  const program = await lockProgram(sql, programId);
  const line = await lockLine(sql, programId, lineId);
  requireExerciseEdit(line.continuityPlanId, canEditExercises);
  const audits = await sql<{ name: string }>`
    select a.name from audit_line_links k join audit_plans a on a.id = k.audit_id
    where k.line_id = ${lineId} and a.archived_at is null order by a.name
  `;
  if (audits.length) {
    throw new Error(`По строке уже запланированы проверки: ${audits.map((row) => `«${row.name}»`).join(", ")}. Сначала уберите их в архив`);
  }
  const version = await prepareChange(sql, actor, program, input.correctionReason);
  await sql`update audit_plan_lines set archived_at = now(), archived_version = ${version}, updated_at = now() where id = ${lineId}`;
  const rest = await sql<{ id: number }>`
    select id::int as id from audit_plan_lines where program_id = ${programId} and archived_at is null order by position, id
  `;
  for (const [index, row] of rest.entries()) {
    // До первого утверждения номера идут подряд; после утверждения номера не переиспользуются, остаётся пропуск.
    if (program.currentVersion > 0) await sql`update audit_plan_lines set position = ${index + 1} where id = ${row.id}`;
    else await sql`update audit_plan_lines set position = ${index + 1}, code = ${lineCode(index + 1, program.year)} where id = ${row.id}`;
  }
  await logDecision(sql, actor, "program", programId, "line-remove", `Версия ${version}: исключена строка «${line.name}»`, { version, lineId });
}

export type PlanTableInput = {
  programId: string;
  baseline: string;
  exclusions?: Record<string, string>;
  correctionReason?: string;
  rows: {
    id?: number;
    changes?: {
      name: string; startMonth: number; endMonth: number; reason: string;
      kind: "planned" | "unplanned"; processIds: string[]; units: string[]; signalId?: number; partialScope?: string; continuityPlanId?: number;
    };
  }[];
};

/** Applies the whole table within the caller's transaction. Existing line IDs are preserved. */
export async function saveLineTable(sql: Sql, actor: Actor, input: PlanTableInput, canEditExercises = false) {
  const programId = text(input.programId, 40);
  const program = await lockProgram(sql, programId);
  const before = await lineSnapshot(sql, programId);
  const beforeScope = await programScope(sql, programId);
  if (input.baseline !== planTableSnapshot(program.status, program.currentVersion, before, beforeScope.exclusions)) {
    throw new Error("План уже изменился. Обновите таблицу перед сохранением");
  }
  if (!Array.isArray(input.rows)) throw new Error("Не переданы строки плана");
  const existing = new Set(before.map(line => line.id));
  const kept = new Set<number>();
  for (const row of input.rows) {
    if (row.id === undefined) {
      if (!row.changes) throw new Error("Заполните новую строку плана");
    } else {
      if (!existing.has(row.id) || kept.has(row.id)) throw new Error("Некорректная строка плана");
      kept.add(row.id);
    }
  }

  const common = { programId, correctionReason: input.correctionReason };
  for (const line of before) {
    if (!kept.has(line.id)) await removeLine(sql, actor, { ...common, lineId: line.id }, canEditExercises);
  }

  const order: number[] = [];
  for (const row of input.rows) {
    if (row.changes) {
      const changes = row.changes;
      const saved = await saveLine(sql, actor, {
        ...common, lineId: row.id, name: changes.name, startMonth: changes.startMonth, endMonth: changes.endMonth,
        reason: changes.reason, kind: changes.kind, processIds: changes.processIds, units: changes.units, signalId: changes.signalId,
        exactProcesses: true, partialScope: changes.partialScope, continuityPlanId: changes.continuityPlanId,
      }, canEditExercises);
      order.push(saved.id);
    } else if (row.id !== undefined) {
      order.push(row.id);
    }
  }
  const current = await lineSnapshot(sql, programId);
  const nextScope = await programScope(sql, programId);
  const exclusions = input.exclusions === undefined ? nextScope.exclusions ?? {} : Object.fromEntries(
    Object.entries(input.exclusions).map(([id, reason]) => [text(id, 40), text(reason, 2000)]),
  );
  await validateCoverage(sql, { ...nextScope, exclusions }, current, false);
  const oldExclusions = beforeScope.exclusions ?? {};
  const changedExclusions = [...new Set([...Object.keys(exclusions), ...Object.keys(oldExclusions)])]
    .filter(id => exclusions[id] !== oldExclusions[id]);
  if (changedExclusions.length) {
    const version = await prepareChange(sql, actor, await lockProgram(sql, programId), input.correctionReason);
    await sql`update audit_programs set scope_exclusions = ${JSON.stringify(exclusions)}::jsonb, updated_at = now() where id = ${programId}`;
    const changes = changedExclusions.map(id => exclusions[id] ? `${id}: не включён — ${exclusions[id]}` : `${id}: исключение отменено`);
    await logDecision(sql, actor, "program", programId, "scope-exclusions",
      `Версия ${version}: изменены причины невключения процессов`, { version, changes });
  }
  if (current.every((line, index) => line.id === order[index])) return;

  for (const [index, line] of current.entries()) {
    if (line.id !== order[index]) requireExerciseEdit(line.continuityPlanId, canEditExercises);
  }
  const version = await prepareChange(sql, actor, await lockProgram(sql, programId), input.correctionReason);
  const positions = order.map((id, index) => ({ id, position: index + 1, code: current[index].code }));
  await sql`
    update audit_plan_lines as l set position = ordered.position, code = ordered.code, updated_at = now()
    from jsonb_to_recordset(${JSON.stringify(positions)}::jsonb) as ordered(id int, position int, code text)
    where l.program_id = ${programId} and l.id = ordered.id and (l.position <> ordered.position or l.code <> ordered.code)
  `;
  const changes = diffLines(current, await lineSnapshot(sql, programId));
  await logDecision(sql, actor, "program", programId, "line-move",
    `Версия ${version}: изменена очерёдность строк таблицы`, { version, changes, lineIds: order });
}

/** Карточка строки плана: область, утверждена ли, исполнение проверками и журнал по строке. */
export async function lineDetail(sql: Sql, lineIdInput: unknown, today?: string) {
  const lineId = Number(lineIdInput) || 0;
  const head = (await sql<{ programId: string; year: number; programTitle: string; programStatus: string; archivedAt: string | null; addedVersion: number; createdLabel: string; createdAt: string; signalId: number | null }>`
    select l.program_id as "programId", p.year, p.title as "programTitle", p.status as "programStatus",
           l.archived_at::text as "archivedAt", l.added_version as "addedVersion", l.created_label as "createdLabel",
           l.created_at::text as "createdAt", l.signal_id as "signalId"
    from audit_plan_lines l join audit_programs p on p.id = l.program_id where l.id = ${lineId}
  `)[0];
  if (!head) return null;
  let line: LineSnapshot | undefined = (await lineSnapshot(sql, head.programId, [lineId]))[0];
  const approved = await approvedLines(sql, head.programId);
  const approvedLine = (approved ?? []).find((row) => Number(row.id) === lineId) ?? null;
  if (!line) line = approvedLine ?? undefined;
  if (!line) {
    const row = (await sql<Omit<LineSnapshot, "processes">>`
      select id::int as id, code, name, position, start_month as "startMonth", end_month as "endMonth", kind, reason, units, continuity_plan_id as "continuityPlanId"
      from audit_plan_lines where id = ${lineId}
    `)[0];
    line = { ...row, units: Array.isArray(row.units) ? row.units : [], processes: [] };
  }
  if (line.continuityPlanId && !line.exerciseStartedOn) {
    const [dates] = await sql<{ exerciseStartedOn: string; exerciseCompletedOn: string | null }>`
      select started_on::text as "exerciseStartedOn", completed_on::text as "exerciseCompletedOn" from continuity_exercise_results where line_id = ${lineId}
    `;
    if (dates) line = { ...line, ...dates };
  }
  const day = today ?? (await sql<{ d: string }>`select (now() at time zone 'Europe/Moscow')::date::text as d`)[0].d;
  const audits = (await programAudits(sql, head.programId)) as AuditForProgress[];
  const log = await sql`
    select d.id, d.kind, d.summary, d.actor_label as "actorLabel", d.created_at::text as "createdAt"
    from decision_log d
    where d.entity = 'program' and d.entity_id = ${head.programId}
      and (d.detail ->> 'lineId' = ${String(lineId)} or coalesce(d.detail -> 'lineIds', '[]'::jsonb) @> ${JSON.stringify([Number(lineId)])}::jsonb)
    order by d.id desc limit 200
  `;
  return {
    ...head,
    line,
    approvedLine,
    approved: Boolean(approvedLine),
    progress: lineProgress(line, head.year, audits, day),
    log,
  };
}
