/**
 * Планирование тематической проверки из утверждённых строк годового плана.
 *
 * Основной сценарий — одна проверка на строку плана; при необходимости проверка берёт процессы нескольких
 * строк или строка делится на несколько проверок (многие ко многим). Процессы ограничены действующей
 * утверждённой версией плана. Контроли подбирают по каждому процессу из базы (связи процесс → риск → контроль)
 * или задают произвольные тесты. Точные даты задаются здесь, месяцы — в строке плана.
 * Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { approvedLines, logDecision, programAudits, type Actor, type LineSnapshot, type Sql } from "./programs.ts";
import { lineProgress, monthRange, type AuditForProgress } from "./progress.ts";

function text(value: unknown, max: number): string {
  return typeof value === "string" ? value.trim().slice(0, max) : "";
}

export type ThematicScope = { processId: string; controlIds: string[] }[];

export type ThematicInput = {
  name: unknown;
  lineIds: unknown;
  /** Выбранная часть области. Без неё в проверку попадает вся утверждённая область строк. */
  scope?: unknown;
  plannedStartOn: string;
  dueOn: string;
};

type UniverseRow = { processId: string; processName?: string; units?: string; residual?: string; source?: string; incidentCount?: number; openIncidentCount?: number };

export type ThematicDeps = {
  nextId: (sql: Sql, prefix: string) => Promise<string>;
  universe: (sql: Sql) => Promise<UniverseRow[]>;
};

/** Утверждённые строки планов с исполнением: из них планируют тематические проверки. */
export async function plannableLines(sql: Sql, today?: string) {
  const programs = await sql<{ id: string; year: number; title: string; status: string; currentVersion: number }>`
    select id, year, title, status, current_version as "currentVersion"
    from audit_programs where archived_at is null and current_version > 0 order by year desc
  `;
  const day = today ?? (await sql<{ d: string }>`select (now() at time zone 'Europe/Moscow')::date::text as d`)[0].d;
  const out = [];
  for (const program of programs) {
    const lines = (await approvedLines(sql, program.id)) ?? [];
    const archived = new Set((await sql<{ id: number }>`
      select id::int as id from audit_plan_lines where program_id = ${program.id} and archived_at is not null
    `).map((row) => Number(row.id)));
    const audits = (await programAudits(sql, program.id)) as AuditForProgress[];
    out.push({
      ...program,
      lines: lines.filter(line => !line.continuityPlanId).map((line) => ({ ...line, removedInCorrection: archived.has(Number(line.id)), progress: lineProgress(line, program.year, audits, day) })),
    });
  }
  return out;
}

function validDate(value: unknown): value is string {
  return typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(Date.parse(value))
    && new Date(value).toISOString().slice(0, 10) === value;
}

/** Утверждённая область выбранных строк: процесс → его название и строки, из которых он взят. */
export function allowedScope(lines: LineSnapshot[]) {
  const allowed = new Map<string, { name: string; controls: Map<string, string>; lines: Set<number> }>();
  for (const line of lines) {
    for (const process of line.processes) {
      const entry = allowed.get(process.id) ?? { name: process.name, controls: new Map<string, string>(), lines: new Set<number>() };
      entry.lines.add(Number(line.id));
      allowed.set(process.id, entry);
    }
  }
  return allowed;
}

/** Контроли из базы для процессов: связи процесс → риск → контроль (действующие контроли). */
export async function baseControls(sql: Sql, processIds: string[]): Promise<Map<string, Map<string, string>>> {
  const out = new Map<string, Map<string, string>>();
  for (const id of processIds) out.set(id, new Map());
  if (!processIds.length) return out;
  const rows = await sql<{ processId: string; id: string; name: string }>`
    select distinct rl.process_id as "processId", c.id, c.name
    from risk_links rl
    join control_links cl on cl.risk_id = rl.risk_id
    join controls c on c.id = cl.control_id and c.archived_at is null
    where rl.process_id in (select jsonb_array_elements_text(${JSON.stringify(processIds)}::jsonb))
    order by c.name, c.id
  `;
  for (const row of rows) out.get(row.processId)?.set(row.id, row.name);
  return out;
}

/** Создаёт черновик тематической проверки. Дальше — план тестирования, утверждение, проведение, итоги. */
export async function planThematicAudit(
  sql: Sql,
  actor: Actor,
  input: ThematicInput & { requestKey?: string | null },
  deps: ThematicDeps,
): Promise<{ id: string }> {
  const name = text(input.name, 300);
  if (!name) throw new Error("Дайте тематической проверке название");
  if (!validDate(input.plannedStartOn) || !validDate(input.dueOn)) throw new Error("Укажите точные даты начала и завершения проверки");
  if (input.dueOn < input.plannedStartOn) throw new Error("Завершение проверки не может быть раньше начала");
  const lineIds = [...new Set((Array.isArray(input.lineIds) ? input.lineIds : []).map(Number).filter((n) => Number.isInteger(n) && n > 0))];
  if (!lineIds.length) throw new Error("Выберите хотя бы одну утверждённую строку годового плана");
  const owners = await sql<{ id: number; programId: string; year: number }>`
    select l.id::int as id, l.program_id as "programId", p.year from audit_plan_lines l join audit_programs p on p.id = l.program_id
    where l.id in (select (jsonb_array_elements_text(${JSON.stringify(lineIds)}::jsonb))::bigint)
  `;
  if (owners.length !== lineIds.length) throw new Error("Строка годового плана не найдена");
  const programIds = [...new Set(owners.map((row) => row.programId))];
  if (programIds.length > 1) throw new Error("Строки должны быть из одного годового плана");
  const programId = programIds[0];
  const year = Number(owners[0].year);
  if (Number(input.plannedStartOn.slice(0, 4)) !== year) throw new Error(`Начало проверки должно быть в ${year} году — году плана`);
  await sql`select id from audit_programs where id = ${programId} for update`;
  const approved = await approvedLines(sql, programId);
  if (!approved) throw new Error("Годовой план ещё не утверждён руководителем СУРиВК");
  const lines = approved.filter((line) => !line.continuityPlanId && lineIds.includes(Number(line.id)));
  if (lines.length !== lineIds.length) throw new Error("Планировать можно только из строк действующей утверждённой версии плана");
  const allowed = allowedScope(lines);
  const requested: ThematicScope = Array.isArray(input.scope)
    ? (input.scope as unknown[]).map((row) => {
        const item = (row ?? {}) as { processId?: unknown; controlIds?: unknown };
        return {
          processId: text(item.processId, 40),
          controlIds: [...new Set((Array.isArray(item.controlIds) ? item.controlIds : []).map((id) => text(id, 40)).filter(Boolean))],
        };
      }).filter((row) => row.processId)
    : [...allowed.keys()].map((processId) => ({ processId, controlIds: [] }));
  const seen = new Set<string>();
  const scope = requested.filter((row) => (seen.has(row.processId) ? false : (seen.add(row.processId), true)));
  if (!scope.length) throw new Error("Выберите процессы проверки из утверждённых строк");
  const base = await baseControls(sql, scope.map((row) => row.processId));
  for (const row of scope) {
    const entry = allowed.get(row.processId);
    if (!entry) throw new Error(`Процесс ${row.processId} не входит в утверждённые строки плана`);
    // Контроли выбирают из базы — только связанные с этим процессом через риски.
    for (const controlId of row.controlIds) {
      const name = base.get(row.processId)?.get(controlId);
      if (!name) throw new Error(`Контроль ${controlId} не связан с процессом «${entry.name}» в базе`);
      entry.controls.set(controlId, name);
    }
  }
  const covered = new Set(scope.map((row) => row.processId));
  for (const line of lines) {
    if (!line.processes.some((process) => covered.has(process.id))) {
      throw new Error(`Из строки «${line.name}» не выбрано ни одного процесса. Уберите строку из проверки или выберите её процессы`);
    }
  }
  const unplanned = lines.some((line) => line.kind === "unplanned");
  const reason = lines.filter((line) => line.kind === "unplanned").map((line) => line.reason).filter(Boolean).join("; ");
  const universe = new Map((await deps.universe(sql)).map((row) => [row.processId, row]));
  const id = await deps.nextId(sql, "PLAN");
  await sql`
    insert into audit_plans (id, name, period, status, comment, author_label, created_by, planned_start_on, due_on, is_unplanned,
                             request_key, program_id, kind, trigger_reason)
    values (${id}, ${name}, ${String(year)}, 'Черновик', '', ${actor.label}, ${actor.id}, ${input.plannedStartOn}::date, ${input.dueOn}::date,
            ${unplanned}, ${input.requestKey ?? null}, ${programId}, ${unplanned ? "unplanned" : "planned"}, ${reason})
  `;
  for (const row of scope) {
    const entry = allowed.get(row.processId)!;
    const info = universe.get(row.processId);
    const from = lines.filter((line) => entry.lines.has(Number(line.id))).map((line) => `«${line.name}»`).join(", ");
    const sourceLines = lines.filter(line => entry.lines.has(Number(line.id)));
    const partialScope = sourceLines.every(line => line.partialScope?.trim()) ? sourceLines.map(line => line.partialScope).join(" · ") : "";
    const why = `Строка плана ${from}. ${info?.source || "Остаточный риск"}: ${info?.residual || "уровень не указан"}. Открытых инцидентов: ${info?.openIncidentCount ?? 0}.`;
    await sql`
      insert into audit_plan_items (plan_id, process_id, process_name, unit, residual, source, incident_count, reason, partial_scope)
      values (${id}, ${row.processId}, ${entry.name || info?.processName || row.processId}, ${info?.units ?? ""}, ${info?.residual ?? ""},
              ${info?.source ?? ""}, ${info?.incidentCount ?? 0}, ${why}, ${partialScope})
    `;
    for (const controlId of row.controlIds) {
      const controlName = entry.controls.get(controlId) ?? controlId;
      await sql`
        insert into audit_plan_items (plan_id, process_id, process_name, unit, residual, source, incident_count, reason, control_id, control_name)
        values (${id}, ${row.processId}, ${entry.name || row.processId}, ${info?.units ?? ""}, ${info?.residual ?? ""}, ${info?.source ?? ""},
                ${info?.incidentCount ?? 0}, ${`Контроль из базы по процессу: ${controlName}`}, ${controlId}, ${controlName})
      `;
    }
  }
  for (const line of lines) await sql`insert into audit_line_links (audit_id, line_id) values (${id}, ${line.id}) on conflict do nothing`;
  const parts = lines.map((line) => {
    const taken = line.processes.filter((process) => covered.has(process.id)).length;
    const outside = input.plannedStartOn.slice(0, 7) < `${year}-${String(line.startMonth).padStart(2, "0")}`
      || input.dueOn.slice(0, 7) > `${year}-${String(line.endMonth).padStart(2, "0")}`;
    return `«${line.name}» (${taken === line.processes.length ? "полностью" : `${taken} из ${line.processes.length} процессов`}${outside ? `; даты выходят за плановые месяцы ${monthRange(line.startMonth, line.endMonth)}` : ""})`;
  });
  await logDecision(sql, actor, "program", programId, "audit-add",
    `Запланирована тематическая проверка «${name}» на ${input.plannedStartOn} — ${input.dueOn} по строкам: ${parts.join(", ")}`,
    { auditId: id, lineIds: lines.map((line) => Number(line.id)) });
  return { id };
}

/**
 * Что можно добавить в план тестирования созданной проверки: процесс из её утверждённых строк → контроли из базы.
 * null — проверка не связана со строками плана (ограничений по процессам нет).
 */
export async function auditAllowedScope(sql: Sql, auditId: string): Promise<Map<string, Set<string>> | null> {
  const row = (await sql<{ programId: string | null }>`select program_id as "programId" from audit_plans where id = ${auditId}`)[0];
  const links = await sql<{ lineId: number }>`select line_id::int as "lineId" from audit_line_links where audit_id = ${auditId}`;
  if (!row?.programId || !links.length) return null;
  const ids = links.map((link) => Number(link.lineId));
  const lines = ((await approvedLines(sql, row.programId)) ?? []).filter((line) => ids.includes(Number(line.id)));
  const processIds = [...allowedScope(lines).keys()];
  const base = await baseControls(sql, processIds);
  const out = new Map<string, Set<string>>();
  for (const processId of processIds) out.set(processId, new Set(base.get(processId)?.keys() ?? []));
  return out;
}
