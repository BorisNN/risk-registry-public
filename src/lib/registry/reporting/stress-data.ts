import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { activeVersion } from "../appetite/version-data.ts";
import { exchangeError } from "../exchange-error.ts";
import type { StressInput, StressRow } from "./stress-model.ts";

export function listStress(sql: Sql) {
  return sql<StressRow>`
    select s.id, s.title, s.scenario_type as type, s.assumptions, s.impacted_processes as "processIds", s.impacted_tech_processes as codes,
      s.result_summary as result, s.appetite_breach as breach, coalesce(s.conducted_on::text, '') as date,
      (s.status = 'completed') as complete, s.author_label as author,
      coalesce(s.threat, '') as threat, coalesce(s.severity, '') as severity,
      coalesce(s.method_note, '') as "methodNote", coalesce(s.success_criteria, '') as "successCriteria",
      exists (
        select 1 from stress_protocols p join stress_runs r on r.id = p.run_id
        where r.scenario_id = s.id and p.status = 'approved'
      ) as "protocolApproved",
      a.id is not null as "hasAppetiteVersion",
      case when a.id is null then null else a.title || ' · v' || a.version end as "appetiteVersion"
    from stress_scenarios s left join risk_appetite_versions a on a.id = s.appetite_version_id
    where s.archived_at is null order by s.updated_at desc, s.id desc
  `;
}

export async function saveStress(sql: Sql, actor: Actor, row: StressInput, canChangeProcesses: boolean) {
  if (!canChangeProcesses && row.id !== undefined && !row.codes.length) {
    const [stored] = await sql<{ hasProcesses: boolean }>`
      select cardinality(impacted_processes) > 0 as "hasProcesses"
      from stress_scenarios where id = ${row.id} and archived_at is null for update
    `;
    if (!stored) throw exchangeError(404, "Сценарий не найден");
    if (!stored.hasProcesses) throw exchangeError(400, "Выберите код ТПр для сценария");
  }
  const [processes, codes] = await Promise.all([
    sql`select id from processes where archived_at is null and id = any(${row.processIds}::text[])`,
    sql`select code from tech_process_codes where is_active and code = any(${row.codes}::text[])`,
  ]);
  if (processes.length !== row.processIds.length || codes.length !== row.codes.length) throw exchangeError(400, "Выберите действующие процессы и коды ТПр");
  const appetite = row.date ? await activeVersion(sql, row.date) : null;
  if (row.breach === false && !appetite) throw exchangeError(400, "Нет действующего лимита: это «Сравнение не выполнено», не «В пределах».");
  const status = row.complete ? "completed" : "draft";
  const threat = row.threat ?? "";
  const severity = row.severity ?? "";
  const methodNote = row.methodNote ?? "";
  const criteria = row.successCriteria ?? "";
  const [saved] = row.id === undefined ? await sql<{ id: number }>`
    insert into stress_scenarios (title, scenario_type, assumptions, impacted_processes, impacted_tech_processes, result_summary,
      appetite_breach, appetite_version_id, conducted_on, status, author_id, author_label, threat, severity, method_note, success_criteria)
    values (${row.title}, ${row.type}, ${row.assumptions}, ${row.processIds}::text[], ${row.codes}::text[], ${row.result},
      ${row.breach}, ${appetite?.id ?? null}, ${row.date || null}::date, ${status}, ${actor.id}, ${actor.label},
      ${threat}, ${severity}, ${methodNote}, ${criteria}) returning id`
    : await sql<{ id: number }>`
      update stress_scenarios set title = ${row.title}, scenario_type = ${row.type}, assumptions = ${row.assumptions},
        impacted_processes = case when ${canChangeProcesses} then ${row.processIds}::text[] else impacted_processes end,
        impacted_tech_processes = ${row.codes}::text[], result_summary = ${row.result},
        appetite_breach = ${row.breach}, appetite_version_id = ${appetite?.id ?? null}, conducted_on = ${row.date || null}::date,
        status = ${status}, threat = ${threat}, severity = ${severity}, method_note = ${methodNote}, success_criteria = ${criteria},
        updated_at = now() where id = ${row.id} and archived_at is null returning id`;
  if (!saved) throw exchangeError(404, "Сценарий не найден");
  await logDecision(sql, actor, "on", String(saved.id), "stress-save", "Сохранена карточка сценария. Отметка на карточке не утверждает протокол прогона.", { status, breach: row.breach });
  return saved;
}

export async function archiveStress(sql: Sql, actor: Actor, id: number) {
  if (!(await sql`update stress_scenarios set archived_at = now() where id = ${id} and archived_at is null returning id`).length) {
    throw exchangeError(404, "Сценарий не найден");
  }
  await logDecision(sql, actor, "on", String(id), "stress-archive", "Стресс-сценарий перемещён в архив");
  return { id };
}
