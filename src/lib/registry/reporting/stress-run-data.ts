import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { activeVersion } from "../appetite/version-data.ts";
import { exchangeError } from "../exchange-error.ts";
import { latestRouteApproved } from "../route-case-data.ts";
import { limitComparison } from "./stress-compare.ts";

export type RunRow = {
  id: number;
  scenarioId: number;
  conductedOn: string;
  kind: string;
  perimeter: string;
  downtimeMinutes: number | null;
  recoveryMinutes: number | null;
  lossNote: string;
  methodNote: string;
  expert: boolean;
  breach: boolean | null;
  comparison: string;
  uncertainty: string;
  result: string;
  exerciseLineId: number | null;
  status: string;
};

export type ProtocolRow = {
  id: number;
  runId: number;
  number: string;
  decidedOn: string;
  participants: string;
  course: string;
  evidence: string[];
  itNote: string;
  isNote: string;
  surNote: string;
  decisions: string;
  reviewOn: string;
  origin: string;
  fileUrl: string;
  status: string;
  appetiteVersionId: number | null;
  appetiteLabel: string;
  methodSnapshot: string;
  comparisonSnapshot: string;
};

export function listRuns(sql: Sql) {
  return sql<RunRow>`
    select id, scenario_id as "scenarioId", coalesce(conducted_on::text, '') as "conductedOn", kind, perimeter,
      downtime_minutes as "downtimeMinutes", recovery_minutes as "recoveryMinutes", loss_note as "lossNote",
      method_note as "methodNote", expert, breach, comparison, uncertainty, result_summary as result,
      exercise_line_id as "exerciseLineId", status
    from stress_runs
    where scenario_id in (select id from stress_scenarios where archived_at is null)
    order by id
  `;
}

export function listProtocols(sql: Sql) {
  return sql<ProtocolRow>`
    select id, run_id as "runId", number, coalesce(decided_on::text, '') as "decidedOn", participants, course, evidence,
      it_note as "itNote", is_note as "isNote", sur_note as "surNote", decisions, review_on as "reviewOn",
      origin, file_url as "fileUrl", status, appetite_version_id as "appetiteVersionId",
      appetite_label as "appetiteLabel", method_snapshot as "methodSnapshot", comparison_snapshot as "comparisonSnapshot"
    from stress_protocols
    where run_id in (
      select r.id from stress_runs r join stress_scenarios s on s.id = r.scenario_id
      where s.archived_at is null
    )
    order by id
  `;
}

export async function saveRun(sql: Sql, actor: Actor, row: {
  scenarioId: number; conductedOn: string; kind: string; perimeter: string; downtimeMinutes: number | null;
  recoveryMinutes: number | null; lossNote: string; methodNote: string; expert: boolean; breach: boolean | null;
  uncertainty: string; result: string; exerciseLineId: number | null;
}) {
  const [scenario] = await sql<{ methodNote: string }>`
    select method_note as "methodNote" from stress_scenarios where id = ${row.scenarioId} and archived_at is null for share
  `;
  if (!scenario) throw exchangeError(404, "Сценарий не найден");
  if (!["calc", "tabletop", "expert"].includes(row.kind)) throw exchangeError(400, "Выберите вид прогона");
  if (row.exerciseLineId) {
    const line = await sql`
      select l.id from audit_plan_lines l
      join audit_programs p on p.id = l.program_id and p.archived_at is null
      join continuity_plans c on c.id = l.continuity_plan_id and c.status <> 'archived'
      where l.id = ${row.exerciseLineId} and l.archived_at is null for share of l, p, c
    `;
    if (!line[0]) throw exchangeError(400, "Связь с испытанием плана не найдена. Новое мероприятие из прогона не создаётся.");
  }
  const basis = await runBasis(sql, row.conductedOn, row.methodNote || scenario.methodNote, row.expert);
  const breach = basis.appetiteVersionId == null ? null : row.breach;
  const comparison = limitComparison(basis.appetiteVersionId != null, breach, row.expert);
  const [saved] = await sql<{ id: number }>`
    insert into stress_runs (
      scenario_id, conducted_on, kind, perimeter, downtime_minutes, recovery_minutes, loss_note, method_note,
      expert, breach, comparison, uncertainty, result_summary, exercise_line_id, author_label, created_by, comparison_basis
    ) values (
      ${row.scenarioId}, ${row.conductedOn || null}::date, ${row.kind}, ${row.perimeter}, ${row.downtimeMinutes},
      ${row.recoveryMinutes}, ${row.lossNote}, ${row.methodNote}, ${row.expert}, ${breach},
      ${comparison}, ${row.uncertainty}, ${row.result}, ${row.exerciseLineId}, ${actor.label}, ${actor.id}, ${JSON.stringify(basis)}::jsonb
    ) returning id
  `;
  await logDecision(sql, actor, "on", String(row.scenarioId), "stress-run", "Добавлен прогон. Прежние прогоны не перезаписаны.", { runId: saved.id, comparison });
  return { id: saved.id, comparison };
}

function externalProtocolUrl(value: string) {
  const error = "Для внешнего протокола нужна https-ссылка на файл без учётных данных.";
  if (!/^https:\/\/[^\s]+$/i.test(value) || value.includes("\\")) throw exchangeError(400, error);
  let url: URL;
  try { url = new URL(value); }
  catch { throw exchangeError(400, error); }
  if (!url.hostname || url.username || url.password) throw exchangeError(400, error);
}

type ProtocolRun = {
  scenarioId: number; result: string; basis: RunBasis | null; comparison: string;
  runMethod: string; expert: boolean; conductedOn: string; scenarioMethod: string;
};

export async function saveProtocol(sql: Sql, actor: Actor, row: {
  runId: number; number: string; decidedOn: string; participants: string; course: string; evidence: string[];
  itNote: string; isNote: string; surNote: string; decisions: string; reviewOn: string; origin: string; fileUrl: string; approve: boolean;
}) {
  const run = (await sql<ProtocolRun>`
    select r.scenario_id as "scenarioId", r.result_summary as result, r.comparison, r.comparison_basis as basis,
      r.method_note as "runMethod", r.expert, coalesce(r.conducted_on::text, '') as "conductedOn", s.method_note as "scenarioMethod"
    from stress_runs r join stress_scenarios s on s.id = r.scenario_id
    where r.id = ${row.runId} and s.archived_at is null for update of r for share of s
  `)[0];
  if (!run) throw exchangeError(404, "Прогон не найден");
  const existing = (await sql<{ id: number; status: string }>`
    select id, status from stress_protocols where run_id = ${row.runId} order by id desc limit 1
  `)[0];
  if (existing && existing.status !== "draft") {
    throw exchangeError(409, "Протокол этого прогона уже зафиксирован. Повторный прогон — новая запись.");
  }
  const origin = row.origin === "external" ? "external" : "system";
  let status = "draft";
  if (origin === "external") {
    if (row.approve) throw exchangeError(409, "Внешняя ссылка не становится акцептом маршрута.");
    externalProtocolUrl(row.fileUrl);
    status = "registered";
  } else if (row.approve) {
    if (row.number.trim().length < 1 || row.decidedOn.length < 8 || row.participants.trim().length < 3 || row.course.trim().length < 10 || run.result.trim().length < 1) {
      throw exchangeError(400, "Для утверждения нужны номер, дата, участники, ход и результат прогона.");
    }
    if (!await latestRouteApproved(sql, "stress_run", row.runId)) {
      throw exchangeError(409, "Сначала согласуйте текущий маршрут прогона.");
    }
    status = "approved";
  }
  const snapshot = status === "approved" ? await freezeProtocol(sql, run) : { appetiteVersionId: null, appetiteLabel: "", methodSnapshot: "", comparisonSnapshot: "" };
  const evidence = JSON.stringify(row.evidence);
  const [saved] = existing
    ? await sql<{ id: number }>`
      update stress_protocols set number = ${row.number}, decided_on = ${row.decidedOn || null}::date, participants = ${row.participants},
        course = ${row.course}, evidence = ${evidence}::jsonb, it_note = ${row.itNote}, is_note = ${row.isNote},
        sur_note = ${row.surNote}, decisions = ${row.decisions}, review_on = ${row.reviewOn}, origin = ${origin},
        file_url = ${row.fileUrl}, status = ${status}, appetite_version_id = ${snapshot.appetiteVersionId},
        appetite_label = ${snapshot.appetiteLabel}, method_snapshot = ${snapshot.methodSnapshot},
        comparison_snapshot = ${snapshot.comparisonSnapshot}
        where id = ${existing.id} returning id
    `
    : await sql<{ id: number }>`
      insert into stress_protocols (
        run_id, number, decided_on, participants, course, evidence, it_note, is_note, sur_note, decisions,
        review_on, origin, file_url, status, author_label, created_by, appetite_version_id, appetite_label,
        method_snapshot, comparison_snapshot
      ) values (
        ${row.runId}, ${row.number}, ${row.decidedOn || null}::date, ${row.participants}, ${row.course}, ${evidence}::jsonb,
        ${row.itNote}, ${row.isNote}, ${row.surNote}, ${row.decisions}, ${row.reviewOn}, ${origin}, ${row.fileUrl},
        ${status}, ${actor.label}, ${actor.id}, ${snapshot.appetiteVersionId}, ${snapshot.appetiteLabel},
        ${snapshot.methodSnapshot}, ${snapshot.comparisonSnapshot}
      ) returning id
    `;
  await logDecision(sql, actor, "on", String(run.scenarioId), "stress-protocol", status === "approved" ? "Протокол утверждён маршрутом. Версия лимита и методика зафиксированы." : status === "registered" ? "Внешний протокол учтён ссылкой, акцепт не создан" : "Черновик протокола записан", { protocolId: saved.id, status, appetiteVersionId: snapshot.appetiteVersionId });
  return { id: saved.id, status, appetiteVersionId: snapshot.appetiteVersionId };
}

type RunBasis = { appetiteVersionId: number | null; appetiteLabel: string; methodSnapshot: string };

async function runBasis(sql: Sql, conductedOn: string, method: string, expert: boolean): Promise<RunBasis> {
  const version = conductedOn ? await activeVersion(sql, conductedOn) : null;
  return {
    appetiteVersionId: version?.id ?? null,
    appetiteLabel: version ? `${version.title} · v${version.version} · с ${version.effective}` : "Сравнение не выполнено: на дату прогона действующего лимита нет",
    methodSnapshot: `${method || "Методика в прогоне и сценарии не указана"}${expert ? ". Экспертная оценка, не расчёт модели." : ""}`,
  };
}

async function freezeProtocol(sql: Sql, detail: ProtocolRun) {
  const basis = detail.basis ?? await runBasis(sql, detail.conductedOn, detail.runMethod || detail.scenarioMethod, detail.expert);
  return {
    ...basis,
    comparisonSnapshot: detail.comparison || "Сравнение не выполнено",
  };
}

export type FindingInput = {
  protocolId: number;
  note: string;
  recommendationId: string | null;
  planId: number | null;
  riskId: string | null;
  documentId: string | null;
  appetiteVersionId: number | null;
  processId: string | null;
  systemId: string | null;
};

export type FindingRow = {
  id: number;
  protocolId: number;
  note: string;
  recommendationId: string;
  planId: number | null;
  riskId: string;
  documentId: string;
  appetiteVersionId: number | null;
  processId: string;
  systemId: string;
  reviewNote: string;
};

export function listFindings(sql: Sql) {
  return sql<FindingRow>`
    select id, protocol_id as "protocolId", note, coalesce(recommendation_id, '') as "recommendationId",
      plan_id as "planId", coalesce(risk_id, '') as "riskId", coalesce(document_id, '') as "documentId",
      appetite_version_id as "appetiteVersionId", coalesce(process_id, '') as "processId",
      coalesce(system_id, '') as "systemId", review_note as "reviewNote"
    from stress_findings
    where protocol_id in (
      select p.id from stress_protocols p join stress_runs r on r.id = p.run_id
      join stress_scenarios s on s.id = r.scenario_id where s.archived_at is null
    )
    order by id
  `;
}

async function requireFindingTarget(found: Promise<unknown[]>) {
  if (!(await found).length) {
    throw exchangeError(400, "Связь указывает на несуществующую запись. Совпадение названия новую запись не создаёт.");
  }
}

export async function saveFinding(sql: Sql, actor: Actor, row: FindingInput) {
  const [protocol] = await sql<{ id: number }>`
    select p.id from stress_protocols p join stress_runs r on r.id = p.run_id
    join stress_scenarios s on s.id = r.scenario_id
    where p.id = ${row.protocolId} and s.archived_at is null for share of s
  `;
  if (!protocol) throw exchangeError(404, "Сначала сохраните протокол прогона");
  if (row.recommendationId) await requireFindingTarget(sql`
    select id from recommendations where id = ${row.recommendationId} and archived_at is null
  `);
  if (row.planId != null) await requireFindingTarget(sql`
    select id from continuity_plans where id = ${row.planId} and status <> 'archived' and not is_template for share
  `);
  if (row.riskId) await requireFindingTarget(sql`select id from risks where id = ${row.riskId} and archived_at is null`);
  if (row.documentId) await requireFindingTarget(sql`select id from acceptance_documents where id = ${row.documentId}`);
  if (row.appetiteVersionId != null) await requireFindingTarget(sql`
    select id from risk_appetite_versions where id = ${row.appetiteVersionId}
  `);
  if (row.processId) await requireFindingTarget(sql`select id from processes where id = ${row.processId} and archived_at is null`);
  if (row.systemId) await requireFindingTarget(sql`select id from it_systems where id = ${row.systemId} and archived_at is null`);
  const [saved] = await sql<{ id: number }>`
    insert into stress_findings (
      protocol_id, note, recommendation_id, plan_id, risk_id, document_id, appetite_version_id, process_id, system_id,
      author_label, created_by
    ) values (
      ${row.protocolId}, ${row.note}, ${row.recommendationId}, ${row.planId}, ${row.riskId}, ${row.documentId},
      ${row.appetiteVersionId}, ${row.processId}, ${row.systemId}, ${actor.label}, ${actor.id}
    ) returning id
  `;
  await logDecision(sql, actor, "on", String(row.protocolId), "stress-finding", "Недостаток связан с существующими записями. Новые мероприятие, план и акцепт не созданы.", { findingId: saved.id });
  return { id: saved.id, ...row };
}

export async function markFindingReview(sql: Sql, id: number, reviewNote: string) {
  await sql`update stress_findings set review_note = ${reviewNote} where id = ${id}`;
}
