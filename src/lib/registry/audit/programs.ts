/**
 * Годовой план проверок: создание, версии, согласование руководителем СУРиВК и журнал.
 *
 * Чистые функции поверх переданного `sql` и уже проверенного `actor`. Права проверяет
 * вызывающий (`programs.server.ts`, `store.ts`). Модуль не импортирует алиасы `@/`,
 * поэтому его можно загрузить в тестах напрямую.
 */

import { lineProgress, type AuditForProgress } from "./progress.ts";

export type Sql = {
  <T = Record<string, unknown>>(strings: TemplateStringsArray, ...values: unknown[]): Promise<T[]>;
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
};
export type Actor = { id: string; label: string };

export type ProgramRow = {
  id: string;
  year: number;
  title: string;
  status: string;
  currentVersion: number;
  createdBy: string;
};
type VersionRow = { id: number; version: number; status: string; createdBy: string; submittedBy: string; reason: string };

export const PROGRAM_STATUS = ["Черновик", "На согласовании", "Утверждён", "Корректировка"] as const;
export const OPEN = ["Черновик", "Корректировка"];

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

/** Запись в общий журнал решений. Каждое изменение плана проходит через неё. */
export async function logDecision(
  sql: Sql,
  actor: Actor,
  entity: string,
  entityId: string,
  kind: string,
  summary: string,
  detail: Record<string, unknown> = {},
): Promise<void> {
  await sql`
    insert into decision_log (entity, entity_id, kind, summary, actor_id, actor_label, detail)
    values (${entity}, ${entityId}, ${kind}, ${summary}, ${actor.id}, ${actor.label}, ${JSON.stringify(detail)}::jsonb ||
      jsonb_build_object('actorRole', case when exists (select 1 from app_admins where user_id = ${actor.id})
        then 'admin' else coalesce((select role from app_roles where user_id = ${actor.id}), 'owner') end))
  `;
}

async function lockProgram(sql: Sql, programId: string): Promise<ProgramRow> {
  const row = (await sql<ProgramRow>`
    select id, year, title, status, current_version as "currentVersion", created_by as "createdBy"
    from audit_programs where id = ${programId} and archived_at is null for update
  `)[0];
  if (!row) throw new Error("Годовой план не найден");
  return row;
}

async function openVersion(sql: Sql, programId: string): Promise<VersionRow | undefined> {
  return (await sql<VersionRow>`
    select id, version, status, created_by as "createdBy", submitted_by as "submittedBy", reason
    from audit_program_versions
    where program_id = ${programId} and status <> 'Утверждена'
    order by version desc limit 1
  `)[0];
}

export type LineControl = { id: string; name: string; included: boolean };
export type LineProcess = { id: string; name: string; controls: LineControl[] };
/** Строка годового плана в составе версии: названная плановая проверка. */
export type LineSnapshot = {
  id: number;
  /** Номер проверки в плане: NN_ГГГГ. */
  code: string;
  name: string;
  position: number;
  startMonth: number;
  endMonth: number;
  kind: "planned" | "unplanned";
  reason: string;
  partialScope?: string;
  continuityPlanId?: number;
  exerciseStartedOn?: string | null;
  exerciseCompletedOn?: string | null;
  units: string[];
  processes: LineProcess[];
};

/**
 * Текущий состав плана: действующие строки по порядку, с процессами области.
 * Контроли в годовом плане не выбираются (этап 5): их подбирают в тематической проверке по каждому процессу,
 * поэтому `controls` всегда пуст. Прежние контроли области остаются в базе только для истории.
 */
export async function lineSnapshot(sql: Sql, programId: string, lineIds?: number[]): Promise<LineSnapshot[]> {
  const lines = await sql<Omit<LineSnapshot, "processes"> & { planId: number | null; started: string | null; completed: string | null }>`
    select l.id::int as id, l.code, l.name, l.position, l.start_month as "startMonth", l.end_month as "endMonth", l.kind, l.reason,
      l.units, l.partial_scope as "partialScope", l.continuity_plan_id as "planId", e.started_on::text as started, e.completed_on::text as completed
    from audit_plan_lines l left join continuity_exercise_results e on e.line_id = l.id
    where l.program_id = ${programId} and l.archived_at is null order by l.position, l.id
  `;
  const picked = lineIds ? lines.filter((line) => lineIds.includes(Number(line.id))) : lines;
  if (!picked.length) return [];
  const scope = await sql<{ lineId: number; processId: string; processName: string; controlId: string; controlName: string; included: boolean }>`
    select s.line_id::int as "lineId", s.process_id as "processId", s.process_name as "processName",
           s.control_id as "controlId", s.control_name as "controlName", s.included
    from audit_plan_line_scope s join audit_plan_lines l on l.id = s.line_id
    where l.program_id = ${programId} and l.archived_at is null and s.control_id = ''
    order by s.process_name, s.process_id
  `;
  return picked.map(({ planId, started, completed, ...line }) => {
    const rows = scope.filter((row) => Number(row.lineId) === Number(line.id));
    return {
      ...line,
      ...(planId ? { continuityPlanId: planId, exerciseStartedOn: started, exerciseCompletedOn: completed } : {}),
      id: Number(line.id),
      units: Array.isArray(line.units) ? line.units.map(String) : [],
      processes: rows.filter((row) => !row.controlId).map((head) => ({
        id: head.processId,
        name: head.processName,
        controls: [] as LineControl[],
      })),
    };
  });
}

/** Состав плана на момент подачи или утверждения версии: строки плана. */
export async function exerciseDates(sql: Sql, programId: string) {
  const rows = await sql<{ id: number; exerciseStartedOn: string; exerciseCompletedOn: string | null }>`
    select l.id::int as id, e.started_on::text as "exerciseStartedOn", e.completed_on::text as "exerciseCompletedOn"
    from continuity_exercise_results e join audit_plan_lines l on l.id = e.line_id where l.program_id = ${programId}
  `;
  return new Map(rows.map(row => [row.id, row]));
}

export async function programSnapshot(sql: Sql, programId: string): Promise<LineSnapshot[]> {
  return (await lineSnapshot(sql, programId)).map(({ exerciseStartedOn: _start, exerciseCompletedOn: _end, ...line }) => line);
}

/** Утверждённый состав плана (действующая версия) или null, если утверждённой версии ещё нет. */
export async function approvedLines(sql: Sql, programId: string): Promise<LineSnapshot[] | null> {
  const row = (await sql<{ lines: LineSnapshot[] | null }>`
    select v.line_snapshot as lines from audit_programs p
    join audit_program_versions v on v.program_id = p.id and v.version = p.current_version
    where p.id = ${programId} and p.archived_at is null
  `)[0];
  if (!row) return null;
  // Версии до этапа 5 хранили контроли в области строки; теперь контроли выбирают в тематической проверке.
  return (Array.isArray(row.lines) ? row.lines : []).map((line) => ({
    ...line,
    code: line.code ?? "",
    processes: (line.processes ?? []).map((process) => ({ ...process, controls: [] })),
  }));
}

export type ProgramScope = { units: string[]; processes: { id: string; name: string }[]; exclusions?: Record<string, string>; exclusionNames?: Record<string, string> };

/** Набор плана на год (шаг 1): выбранные процессы и подразделения, из которых составляют строки. */
export async function programScope(sql: Sql, programId: string): Promise<ProgramScope> {
  const rows = await sql<{ kind: string; ref: string; name: string }>`
    select kind, ref, name from audit_program_scope where program_id = ${programId} order by kind, name, ref
  `;
  const exclusions = (await sql<{ exclusions: Record<string, string> }>`
    select scope_exclusions as exclusions from audit_programs where id = ${programId}
  `)[0]?.exclusions ?? {};
  const excludedIds = Object.keys(exclusions);
  const names = excludedIds.length ? await sql<{ id: string; name: string }>`
    select id, name from processes where id in (select jsonb_array_elements_text(${JSON.stringify(excludedIds)}::jsonb))
  ` : [];
  return {
    ...(excludedIds.length ? { exclusions, exclusionNames: Object.fromEntries(names.map(process => [process.id, process.name])) } : {}),
    units: rows.filter((row) => row.kind === "unit").map((row) => row.ref),
    processes: rows.filter((row) => row.kind === "process").map((row) => ({ id: row.ref, name: row.name })),
  };
}

/** Active processes selected individually or included through a selected unit. */
export async function coverageCandidates(sql: Sql, scope: ProgramScope) {
  const explicit = scope.processes.map(process => process.id);
  return sql<{ id: string; name: string; unitOnly: boolean }>`
    select p.id, p.name, p.id not in (select jsonb_array_elements_text(${JSON.stringify(explicit)}::jsonb)) as "unitOnly"
    from processes p where p.archived_at is null and (
      p.id in (select jsonb_array_elements_text(${JSON.stringify(explicit)}::jsonb)) or exists (
        select 1 from process_units u where u.process_id = p.id
          and u.unit_name in (select jsonb_array_elements_text(${JSON.stringify(scope.units)}::jsonb))
      )
    ) order by p.name, p.id
  `;
}

export async function validateCoverage(sql: Sql, scope: ProgramScope, lines: LineSnapshot[], requireComplete: boolean) {
  const counts = new Map<string, number>();
  const included = new Set<string>();
  for (const line of lines) {
    if (line.continuityPlanId) continue;
    for (const process of line.processes) {
      included.add(process.id);
      if (line.partialScope?.trim()) continue;
      if (counts.has(process.id)) throw new Error(`Процесс «${process.name}» целиком включён несколько раз. Для повторной проверки укажите часть процесса`);
      counts.set(process.id, 1);
    }
  }
  const candidates = await coverageCandidates(sql, scope);
  const allowed = new Set(candidates.filter(process => process.unitOnly).map(process => process.id));
  for (const [id, reason] of Object.entries(scope.exclusions ?? {})) {
    if (!allowed.has(id) || included.has(id) || !reason.trim()) {
      throw new Error("Исключить с причиной можно только нераспределённый процесс выбранного подразделения");
    }
  }
  if (!requireComplete) return;
  const missing = candidates.filter(process => !included.has(process.id) && !Object.hasOwn(scope.exclusions ?? {}, process.id));
  if (missing.length) throw new Error(`Распределите процессы или укажите причину невключения: ${missing.map(process => process.name).join(", ")}`);
}

/** Only approved results with at least one evaluated test enter the history. */
export async function processAuditHistory(sql: Sql) {
  return sql<{ processId: string; processName: string; auditId: string; auditName: string; year: number; completedOn: string; partialScope: string }>`
    select s.process_id as "processId", coalesce(nullif(p.name, ''), s.process_name) as "processName",
           a.id as "auditId", a.name as "auditName", extract(year from a.completed_on)::int as year,
           a.completed_on::text as "completedOn",
           coalesce((select max(i.partial_scope) from audit_plan_items i
             where i.plan_id = a.id and i.process_id = s.process_id and i.control_id = '' and i.test_name = ''), '') as "partialScope"
    from audit_scores s join audit_plans a on a.id = s.audit_id left join processes p on p.id = s.process_id
    where a.completed_on is not null and a.archived_at is null and s.scored > 0
    order by "processName", year desc, a.completed_on desc, a.id
  `;
}

export function validYear(value: unknown): number {
  const year = typeof value === "number" ? value : Number(value);
  if (!Number.isInteger(year) || year < 2000 || year > 2100) throw new Error("Укажите год плана");
  return year;
}

/** Новый годовой план: черновик с версией 1. Один действующий план на год. */
export async function createProgram(sql: Sql, actor: Actor, input: { year: unknown; title?: unknown }): Promise<{ id: string }> {
  const year = validYear(input.year);
  const exists = (await sql<{ id: string }>`select id from audit_programs where year = ${year} and archived_at is null limit 1`)[0];
  if (exists) throw new Error(`Годовой план на ${year} год уже есть`);
  // Номер не берётся повторно, даже если прежний план удалён: журнал удалённого плана не смешивается с новым.
  const taken = new Set((await sql<{ id: string }>`
    select id from audit_programs where id like ${`GP-${year}%`}
    union select entity_id as id from decision_log where entity = 'program' and entity_id like ${`GP-${year}%`}
  `).map((row) => row.id));
  let id = `GP-${year}`;
  for (let n = 2; taken.has(id); n += 1) id = `GP-${year}-${n}`;
  const title = text(input.title, 300) || `Годовой план проверок ${year}`;
  await sql`
    insert into audit_programs (id, year, title, status, current_version, author_label, created_by)
    values (${id}, ${year}, ${title}, 'Черновик', 0, ${actor.label}, ${actor.id})
  `;
  await sql`
    insert into audit_program_versions (program_id, version, reason, status, created_by, created_label)
    values (${id}, 1, 'Исходный план на год', 'Черновик', ${actor.id}, ${actor.label})
  `;
  await logDecision(sql, actor, "program", id, "create", `Создан годовой план «${title}»`, { version: 1 });
  return { id };
}

export type ProgramDeletion = {
  id: string; year: number; status: string; lines: number; activeLines: number; versions: number;
  scope: number; links: number; signals: number; detachedAudits: string[];
};

/**
 * Удаление годового плана в любом статусе (руководитель СУРиВК или администратор, право проверяет вызывающий).
 * Удаляются план, версии, строки с областью, состав года, связи строк с проверками и сигналы плана.
 * Тематические проверки не удаляются: они отвязываются от плана (program_id = null) и остаются со своими тестами,
 * результатами и рекомендациями; в журнал каждой проверки пишется запись об отвязке.
 * Подтверждение: год плана, введённый пользователем.
 */
export async function deleteProgram(sql: Sql, actor: Actor, programId: string, confirmYear: unknown): Promise<ProgramDeletion> {
  const program = (await sql<{ id: string; year: number; title: string; status: string }>`
    select id, year, title, status from audit_programs where id = ${programId} for update
  `)[0];
  if (!program) throw new Error("Годовой план не найден");
  if (String(confirmYear ?? "").trim() !== String(program.year)) throw new Error(`Для удаления введите год плана: ${program.year}`);
  const count = async (query: Promise<{ n: number }[]>) => Number((await query)[0]?.n ?? 0);
  const lines = await count(sql<{ n: number }>`select count(*)::int as n from audit_plan_lines where program_id = ${programId}`);
  const activeLines = await count(sql<{ n: number }>`select count(*)::int as n from audit_plan_lines where program_id = ${programId} and archived_at is null`);
  const versions = await count(sql<{ n: number }>`select count(*)::int as n from audit_program_versions where program_id = ${programId}`);
  const scope = await count(sql<{ n: number }>`select count(*)::int as n from audit_program_scope where program_id = ${programId}`);
  const links = await count(sql<{ n: number }>`
    select count(*)::int as n from audit_line_links k join audit_plan_lines l on l.id = k.line_id where l.program_id = ${programId}`);
  const signals = await count(sql<{ n: number }>`select count(*)::int as n from plan_signals where program_id = ${programId}`);
  const audits = await sql<{ id: string; name: string }>`
    select a.id, a.name from audit_plans a
    where a.program_id = ${programId}
       or a.id in (select k.audit_id from audit_line_links k join audit_plan_lines l on l.id = k.line_id where l.program_id = ${programId})
    order by a.id
  `;
  for (const audit of audits) {
    await logDecision(sql, actor, "plan", audit.id, "program-detach",
      `Проверка «${audit.name}» отвязана от годового плана ${program.year} (${program.id}): план удалён`, { programId: program.id, year: program.year });
  }
  await sql`update audit_plans set program_id = null where program_id = ${programId}`;
  await sql`delete from audit_line_links where line_id in (select id from audit_plan_lines where program_id = ${programId})`;
  await sql`delete from audit_plan_line_scope where line_id in (select id from audit_plan_lines where program_id = ${programId})`;
  await sql`delete from plan_signals where program_id = ${programId}`;
  await sql`delete from audit_program_scope where program_id = ${programId}`;
  await sql`delete from audit_plan_lines where program_id = ${programId}`;
  await sql`delete from audit_program_versions where program_id = ${programId}`;
  await sql`delete from audit_programs where id = ${programId}`;
  const result = { id: program.id, year: program.year, status: program.status, lines, activeLines, versions, scope, links, signals,
    detachedAudits: audits.map((audit) => audit.id) };
  await logDecision(sql, actor, "program", program.id, "delete",
    `Удалён годовой план ${program.year} «${program.title}» (${program.id}), статус «${program.status}»: строк ${lines} (действующих ${activeLines}), версий ${versions}, позиций состава года ${scope}; отвязано проверок ${audits.length}`,
    result);
  return result;
}

/** Открывает корректировку утверждённого плана: новая версия с причиной. */
export async function openCorrection(sql: Sql, actor: Actor, programId: string, reasonInput: unknown): Promise<{ version: number }> {
  const reason = text(reasonInput, 2000);
  if (!reason) throw new Error("Укажите причину корректировки плана");
  const program = await lockProgram(sql, programId);
  if (program.status === "Корректировка") {
    const open = await openVersion(sql, programId);
    if (open) return { version: open.version };
  }
  if (program.status !== "Утверждён") throw new Error("Корректировку открывают для утверждённого плана");
  const version = program.currentVersion + 1;
  await sql`
    insert into audit_program_versions (program_id, version, reason, status, created_by, created_label)
    values (${programId}, ${version}, ${reason}, 'Черновик', ${actor.id}, ${actor.label})
  `;
  await sql`update audit_programs set status = 'Корректировка', review_note = '', updated_at = now() where id = ${programId}`;
  await logDecision(sql, actor, "program", programId, "correction", `Открыта корректировка, версия ${version}: ${reason}`, { version });
  return { version };
}

/**
 * Готовит план к изменению состава. Черновик и корректировку можно менять сразу; утверждённый план
 * переводится в корректировку только с причиной; план на согласовании менять нельзя.
 * Возвращает номер версии, в которую попадёт изменение.
 */
export async function prepareChange(sql: Sql, actor: Actor, program: ProgramRow, reasonInput: unknown): Promise<number> {
  if (program.status === "На согласовании") {
    throw new Error("Годовой план на согласовании у руководителя СУРиВК. Дождитесь решения или верните план на доработку");
  }
  if (program.status === "Утверждён") {
    const reason = text(reasonInput, 2000);
    if (!reason) throw new Error("План утверждён. Укажите причину корректировки: изменение попадёт в новую версию плана");
    return (await openCorrection(sql, actor, program.id, reason)).version;
  }
  return (await openVersion(sql, program.id))?.version ?? program.currentVersion + 1;
}

export { lockProgram };

async function programIdOfAudit(sql: Sql, auditId: string): Promise<string | null> {
  const row = (await sql<{ programId: string | null }>`select program_id as "programId" from audit_plans where id = ${auditId}`)[0];
  return row?.programId ?? null;
}

/**
 * Перенос точных дат тематической проверки. Месяцы годового плана задаёт строка плана,
 * поэтому перенос дат не открывает корректировку, а записывается в журнал плана с причиной.
 */
export async function noteAuditChange(sql: Sql, actor: Actor, auditId: string, reasonInput: unknown, summary: string): Promise<boolean> {
  const programId = await programIdOfAudit(sql, auditId);
  if (!programId) return false;
  const reason = text(reasonInput, 2000);
  await logDecision(sql, actor, "program", programId, "audit-change", `${summary}${reason ? `. Причина: ${reason}` : ""}`, { auditId });
  return true;
}

/** Тематическая проверка уходит в архив: строка плана остаётся, её покрытие пересчитывается. */
export async function noteAuditRemoved(sql: Sql, actor: Actor, auditId: string, name: string): Promise<void> {
  const programId = await programIdOfAudit(sql, auditId);
  if (!programId) return;
  await logDecision(sql, actor, "program", programId, "audit-remove", `Тематическая проверка «${name}» перемещена в архив`, { auditId });
}

/** Начать проверку можно, когда все её строки входят в действующую утверждённую версию годового плана. */
export async function assertAuditMayStart(sql: Sql, auditId: string): Promise<void> {
  const programId = await programIdOfAudit(sql, auditId);
  if (!programId) return;
  const approved = await approvedLines(sql, programId);
  if (!approved) throw new Error("Сначала руководитель СУРиВК утверждает годовой план");
  const links = await sql<{ lineId: number }>`select line_id::int as "lineId" from audit_line_links where audit_id = ${auditId}`;
  const ids = new Set(approved.map((line) => Number(line.id)));
  if (links.some((link) => !ids.has(Number(link.lineId)))) {
    throw new Error("Строка годового плана этой проверки ещё не утверждена руководителем СУРиВК");
  }
}

/** Сотрудник или руководитель СУРиВК передаёт план или корректировку на утверждение. */
export async function submitProgram(sql: Sql, actor: Actor, programId: string): Promise<void> {
  const program = await lockProgram(sql, programId);
  if (!OPEN.includes(program.status)) throw new Error("Передать можно черновик или корректировку плана");
  const version = await openVersion(sql, programId);
  if (!version) throw new Error("Нет версии плана для согласования");
  const lines = await programSnapshot(sql, programId);
  if (!lines.length) throw new Error("В плане нет ни одной строки. Добавьте проверки в таблицу плана");
  const scope = await programScope(sql, programId);
  await validateCoverage(sql, scope, lines, true);
  await sql`
    update audit_program_versions set status = 'На согласовании', line_snapshot = ${JSON.stringify(lines)}::jsonb,
      scope_snapshot = ${JSON.stringify(scope)}::jsonb,
      submitted_by = ${actor.id}, submitted_at = now(), review_note = ''
    where id = ${version.id}
  `;
  await sql`update audit_programs set status = 'На согласовании', review_note = '', updated_at = now() where id = ${programId}`;
  await logDecision(sql, actor, "program", programId, "submit", `Версия ${version.version} передана на утверждение руководителю СУРиВК`,
    { version: version.version, lines: lines.length });
}

/**
 * Руководитель СУРиВК утверждает версию, в том числе подготовленную и поданную им самим.
 * Решение записывается в журнал с именем того, кто утвердил.
 */
export async function approveProgram(sql: Sql, actor: Actor, programId: string): Promise<void> {
  const program = await lockProgram(sql, programId);
  const version = await openVersion(sql, programId);
  if (program.status !== "На согласовании" || version?.status !== "На согласовании") throw new Error("План не передан на согласование");
  const lines = await programSnapshot(sql, programId);
  await sql`
    update audit_program_versions set status = 'Утверждена', line_snapshot = ${JSON.stringify(lines)}::jsonb,
      scope_snapshot = ${JSON.stringify(await programScope(sql, programId))}::jsonb,
      approved_by = ${actor.id}, approved_label = ${actor.label}, approved_at = now()
    where id = ${version.id}
  `;
  await sql`
    update audit_programs set status = 'Утверждён', current_version = ${version.version}, approved_by = ${actor.id},
      approved_label = ${actor.label}, approved_at = now(), review_note = '', updated_at = now()
    where id = ${programId}
  `;
  const own = [version.createdBy, version.submittedBy].includes(actor.id);
  await logDecision(sql, actor, "program", programId, "approve",
    `Утверждена версия ${version.version} плана «${program.title}»${own ? " (версию готовил или подавал сам руководитель)" : ""}`,
    { version: version.version, lines: lines.length, own });
}

/** Руководитель возвращает версию с замечаниями. */
export async function returnProgram(sql: Sql, actor: Actor, programId: string, noteInput: unknown): Promise<void> {
  const note = text(noteInput, 2000);
  if (!note) throw new Error("Укажите замечания для доработки");
  const program = await lockProgram(sql, programId);
  const version = await openVersion(sql, programId);
  if (program.status !== "На согласовании" || version?.status !== "На согласовании") throw new Error("План не передан на согласование");
  const back = program.currentVersion ? "Корректировка" : "Черновик";
  await sql`update audit_program_versions set status = 'Черновик', review_note = ${note} where id = ${version.id}`;
  await sql`update audit_programs set status = ${back}, review_note = ${note}, updated_at = now() where id = ${programId}`;
  await logDecision(sql, actor, "program", programId, "return", `Версия ${version.version} возвращена на доработку: ${note}`, { version: version.version });
}

const MSK_TODAY = `(now() at time zone 'Europe/Moscow')::date`;

export async function listPrograms(sql: Sql) {
  return sql.query(`
    select p.id, p.year, p.title, p.status, p.current_version as "currentVersion",
           p.approved_label as "approvedLabel", p.approved_at::text as "approvedAt", p.review_note as "reviewNote",
           p.author_label as "authorLabel",
           (select count(*)::int from audit_plan_lines l where l.program_id = p.id and l.archived_at is null) as "lineCount",
           (select count(*)::int from audit_plans a where a.program_id = p.id and a.archived_at is null) as "auditCount",
           (select count(*)::int from audit_plan_lines l where l.program_id = p.id and l.archived_at is null and l.kind = 'unplanned') as "unplannedCount",
           (select count(*)::int from audit_plan_lines l where l.program_id = p.id and l.archived_at is null
              and make_date(p.year, l.start_month, 1) < date_trunc('month', ${MSK_TODAY})::date
              and not exists (select 1 from audit_line_links k join audit_plans a on a.id = k.audit_id
                where k.line_id = l.id and a.archived_at is null and a.started_on is not null)) as "overdueStartCount"
    from audit_programs p where p.archived_at is null order by p.year desc
  `);
}

/** Тематические проверки плана с их строками и областью (процессы и включённые контроли). */
export async function programAudits(sql: Sql, programId: string) {
  return sql`
    select a.id, a.name, a.kind, a.trigger_reason as "triggerReason", a.status,
           a.planned_start_on::text as "plannedStartOn", a.started_on::text as "startedOn",
           a.due_on::text as "dueOn", a.completed_on::text as "completedOn", a.submitted_on::text as "submittedOn",
           (a.started_on is null and a.completed_on is null and a.planned_start_on < (now() at time zone 'Europe/Moscow')::date) as "overdueStart",
           (a.completed_on is null and a.due_on < (now() at time zone 'Europe/Moscow')::date) as "overdueDue",
           (select coalesce(jsonb_agg(k.line_id::int order by k.line_id), '[]'::jsonb) from audit_line_links k where k.audit_id = a.id) as "lineIds",
           (select coalesce(jsonb_agg(distinct i.process_name), '[]'::jsonb) from audit_plan_items i
              where i.plan_id = a.id and i.process_name <> '') as processes,
           (select coalesce(jsonb_agg(distinct i.process_id), '[]'::jsonb) from audit_plan_items i
              where i.plan_id = a.id and i.process_id <> '' and i.control_id = '' and i.test_name = '') as "processIds",
           (select coalesce(jsonb_agg(distinct i.process_id || ':' || i.control_id), '[]'::jsonb) from audit_plan_items i
              where i.plan_id = a.id and i.control_id <> '' and i.included) as "controlKeys",
           (select coalesce(sum(i.incident_count), 0)::int from audit_plan_items i
              where i.plan_id = a.id and i.control_id = '' and i.test_name = '') as "incidentCountAtPlan",
           (select count(*)::int from recommendations r where r.audit_id = a.id and r.archived_at is null
              and r.status not in ('Подтверждена', 'Отклонена')) as "openRecommendations"
    from audit_plans a where a.program_id = ${programId} and a.archived_at is null
    order by a.planned_start_on nulls last, a.id
  `;
}

export async function programDetail(sql: Sql, programId: string, today?: string) {
  const program = (await sql<{ id: string; year: number; title: string; status: string; currentVersion: number }>`
    select p.id, p.year, p.title, p.status, p.current_version as "currentVersion",
           p.approved_label as "approvedLabel", p.approved_at::text as "approvedAt", p.review_note as "reviewNote",
           p.author_label as "authorLabel", p.created_by as "createdBy"
    from audit_programs p where p.id = ${programId} and p.archived_at is null
  `)[0];
  if (!program) return null;
  const audits = (await programAudits(sql, programId)) as AuditForProgress[];
  const current = await lineSnapshot(sql, programId);
  const approved = await approvedLines(sql, programId);
  const approvedIds = new Set((approved ?? []).map((line) => Number(line.id)));
  const day = today ?? (await sql<{ d: string }>`select (now() at time zone 'Europe/Moscow')::date::text as d`)[0].d;
  const lines = current.map((line) => ({
    ...line,
    approved: approvedIds.has(line.id),
    progress: lineProgress(line, program.year, audits, day),
  }));
  const versions = await sql`
    select version, reason, status, coalesce(line_snapshot, '[]'::jsonb) as lines, snapshot as "legacySnapshot",
           coalesce(scope_snapshot, '{"units":[],"processes":[]}'::jsonb) as scope,
           created_label as "createdLabel", created_at::text as "createdAt",
           submitted_at::text as "submittedAt", approved_label as "approvedLabel", approved_at::text as "approvedAt",
           review_note as "reviewNote"
    from audit_program_versions where program_id = ${programId} order by version desc
  `;
  const log = await sql`
    select d.id, d.entity, d.entity_id as "entityId", d.kind, d.summary, d.actor_label as "actorLabel", d.created_at::text as "createdAt",
           d.detail
    from decision_log d
    where (d.entity = 'program' and d.entity_id = ${programId})
       or (d.entity = 'plan' and d.entity_id in (select id from audit_plans where program_id = ${programId}))
    order by d.id desc limit 300
  `;
  const scope = await programScope(sql, programId);
  const approvedScope = (await sql<{ scope: ProgramScope | null }>`
    select v.scope_snapshot as scope from audit_program_versions v
    where v.program_id = ${programId} and v.version = ${program.currentVersion}
  `)[0]?.scope ?? null;
  return { ...program, today: day, lines, approvedLines: approved, scope, approvedScope, audits, versions, log };
}

/** История рекомендации: создание, смена статуса и срока (с причиной), постконтроль, закрытие. */
export async function recordRecommendationEvents(
  sql: Sql,
  actor: Actor,
  id: string,
  before: { status: string; dueOn: string; followupNote: string } | null,
  after: { status: string; dueOn: string; followupNote: string; dueReason?: string },
): Promise<void> {
  const add = (kind: string, fromStatus: string, toStatus: string, fromDue: string, toDue: string, note: string) => sql`
    insert into recommendation_events (recommendation_id, kind, from_status, to_status, from_due, to_due, note, actor_id, actor_label)
    values (${id}, ${kind}, ${fromStatus}, ${toStatus}, ${fromDue}, ${toDue}, ${note}, ${actor.id}, ${actor.label})
  `;
  if (!before) {
    await add("created", "", after.status, "", after.dueOn, "");
    return;
  }
  if (before.status !== after.status) await add(["Подтверждена", "Отклонена"].includes(after.status) ? "closed" : "status", before.status, after.status, "", "", after.followupNote);
  if (before.dueOn !== after.dueOn) await add("due", "", "", before.dueOn, after.dueOn, after.dueReason ?? "");
  if (after.followupNote && after.followupNote !== before.followupNote && before.status === after.status) await add("followup", "", "", "", "", after.followupNote);
}

/** Журнал решений по одной проверке: её собственные записи и записи годового плана о ней. */
export async function auditDecisionLog(sql: Sql, auditId: string) {
  return sql`
    select d.id::int as id, d.entity, d.entity_id as "entityId", d.kind, d.summary, d.actor_label as "actorLabel", d.created_at::text as "createdAt"
    from decision_log d
    where (d.entity = 'plan' and d.entity_id = ${auditId})
       or (d.entity = 'program' and d.detail ->> 'auditId' = ${auditId})
    order by d.id desc limit 300
  `;
}

export async function recommendationHistory(sql: Sql, id: string) {
  return sql`
    select id, kind, from_status as "fromStatus", to_status as "toStatus", from_due as "fromDue", to_due as "toDue",
           note, actor_label as "actorLabel", created_at::text as "createdAt"
    from recommendation_events where recommendation_id = ${id} order by id
  `;
}
