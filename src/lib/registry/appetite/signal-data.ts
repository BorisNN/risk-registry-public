import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { levelRank } from "../access.ts";
import { onMetrics } from "../on/metrics-data.ts";
import { signalKind, type AppetiteSignal, type LimitInput, type SignalKind } from "./model.ts";
import { activeVersion, versionLimits } from "./version-data.ts";

type Observation = { subjectId: string; subjectName: string; actual: number; observedOn: string };
type Candidate = Observation & { limitId: number; kind: SignalKind };

export async function observations(sql: Sql, limit: LimitInput, effective: string, today: string, metrics: Awaited<ReturnType<typeof onMetrics>>["rows"]) {
  if (limit.scope === "kri") {
    return sql<Observation>`
      select k.id as "subjectId", k.name as "subjectName", f.value::float8 as actual, f.measured_on::text as "observedOn"
      from kris k join lateral (
        select * from kri_facts f where f.kri_id = k.id and f.unit = ${limit.unit} and f.measured_on between ${effective}::date and ${today}::date
        order by f.measured_on desc, f.id desc limit 1
      ) f on true
      where k.id = ${limit.targetId} and k.archived_at is null
    `;
  }
  if (limit.scope === "tech_process") {
    const row = metrics.find(metric => metric.code === limit.targetId);
    const actual = limit.metric === "on_total" ? row?.actualMinutes : limit.metric === "on_duration" ? row?.maxDuration : row?.maxDegradationPct;
    return row && actual != null ? [{ subjectId: row.code, subjectName: row.title, actual, observedOn: today }] : [];
  }
  return residualObservations(await residualRows(sql, [limit]), [limit], today)[limit.id!] ?? [];
}

type ResidualRow = { id: string; name: string; residual: string; processIds: string[]; riskTypes: string[] };

async function residualRows(sql: Sql, limits: LimitInput[]) {
  const processIds = [...new Set(limits.filter(l => l.scope === "process").map(l => l.targetId))];
  const riskTypes = [...new Set(limits.filter(l => l.scope === "risk_type").map(l => l.targetId))];
  if (!processIds.length && !riskTypes.length) return [];
  return sql<ResidualRow>`
    select r.id, r.name, r.level_after as residual,
      coalesce((select array_agg(distinct l.process_id) from risk_links l join processes p on p.id = l.process_id and p.archived_at is null
        where l.risk_id = r.id and l.process_id = any(${processIds}::text[])), '{}') as "processIds",
      coalesce((select array_agg(distinct trim(split_part(t.value, '›', 1))) from regexp_split_to_table(r.risk_type, '[;,]') as t(value)
        where trim(t.value) <> ''), '{}') as "riskTypes"
    from risks r
    where r.archived_at is null and r.status <> 'Закрыт' and (
      (${processIds}::text[] <> '{}' and exists (select 1 from risk_links l join processes p on p.id = l.process_id and p.archived_at is null
        where l.risk_id = r.id and l.process_id = any(${processIds}::text[])))
      or (${riskTypes}::text[] <> '{}' and exists (
        select 1 from regexp_split_to_table(r.risk_type, '[;,]') as t(value)
        where trim(split_part(t.value, '›', 1)) = any(${riskTypes}::text[])
          or (${riskTypes}::text[] @> array['Прочее'] and lower(trim(t.value)) like 'прочее:%')
      ))
    )
  `;
}


type KriRow = { id: string; name: string; actual: number; observedOn: string; unit: string };

export async function kriRows(sql: Sql, limits: LimitInput[], effective: string, today: string) {
  const ids = [...new Set(limits.filter(l => l.scope === "kri").map(l => l.targetId))];
  if (!ids.length) return [];
  return sql<KriRow>`
    select distinct on (k.id, f.unit) k.id, k.name, f.value::float8 as actual, f.measured_on::text as "observedOn", f.unit
    from kris k join kri_facts f on f.kri_id = k.id
    where k.id = any(${ids}::text[]) and k.archived_at is null
      and f.measured_on between ${effective}::date and ${today}::date
    order by k.id, f.unit, f.measured_on desc, f.id desc
  `;
}

export function kriObservations(rows: KriRow[], limits: LimitInput[], today: string): Record<number, Observation[]> {
  const byLimit: Record<number, Observation[]> = {};
  for (const limit of limits) {
    if (limit.scope !== "kri") continue;
    const matched = rows.filter(row => row.id === limit.targetId && row.unit === limit.unit);
    byLimit[limit.id!] = matched.map(row => ({ subjectId: row.id, subjectName: row.name, actual: row.actual, observedOn: row.observedOn }));
  }
  return byLimit;
}
export function residualObservations(rows: ResidualRow[], limits: LimitInput[], today: string): Record<number, Observation[]> {
  const byLimit: Record<number, Observation[]> = {};
  for (const limit of limits) {
    if (limit.scope !== "process" && limit.scope !== "risk_type") continue;
    const matched = rows.filter(row =>
      limit.scope === "process" ? row.processIds.includes(limit.targetId) :
      row.riskTypes.some(type => type === limit.targetId || (limit.targetId === "Прочее" && type.toLowerCase().startsWith("прочее:")))
    );
    byLimit[limit.id!] = matched.flatMap(row => {
      const actual = levelRank(row.residual);
      return actual ? [{ subjectId: row.id, subjectName: row.name, actual, observedOn: today }] : [];
    });
  }
  return byLimit;
}

/** Acknowledged episodes remain acknowledged until the reading normalizes or changes severity. */
export async function refreshAppetiteSignals(sql: Sql, today: string) {
  await sql`lock table appetite_plan_signals in share row exclusive mode`;
  const version = await activeVersion(sql, today);
  const limits = version ? await versionLimits(sql, version.id) : [];
  const metrics = limits.some(limit => limit.scope === "tech_process") ? (await onMetrics(sql, today)).rows : [];
  const residual = limits.filter(limit => limit.scope === "process" || limit.scope === "risk_type");
  const residualMap = residual.length ? residualObservations(await residualRows(sql, residual), residual, today) : {};
  const kri = limits.filter(limit => limit.scope === "kri");
  const effective = version?.effective ?? today;
  const kriMap = kri.length ? kriObservations(await kriRows(sql, kri, effective, today), kri, today) : {};
  const groups = await Promise.all(limits.map(async limit => {
    const rows = residualMap[limit.id!] ?? kriMap[limit.id!] ?? await observations(sql, limit, effective, today, metrics);
    return rows.flatMap(row => {
      const kind = signalKind(row.actual, limit);
      return kind ? [{ ...row, limitId: limit.id, kind }] : [];
    });
  }));
  const observed: Candidate[] = groups.flat();
  const active = await sql<{ id: number; limitId: number; subjectId: string; kind: SignalKind }>`
    select id, limit_id as "limitId", subject_id as "subjectId", kind from appetite_plan_signals where is_current
  `;
  const key = (row: { limitId: number; subjectId: string }) => `${row.limitId}:${row.subjectId}`;
  const byKey = new Map(observed.map(row => [key(row), row.kind]));
  const ended = active.filter(row => byKey.get(key(row)) !== row.kind).map(row => row.id);
  if (ended.length) await sql`update appetite_plan_signals set is_current = false, ended_at = now() where id = any(${ended}::int[])`;
  if (!observed.length) return;
  await sql`
    insert into appetite_plan_signals (limit_id, subject_id, subject_name, kind, actual, observed_on)
    select x."limitId", x."subjectId", x."subjectName", x.kind, x.actual, x."observedOn"
    from jsonb_to_recordset(${JSON.stringify(observed)}::jsonb) as x("limitId" int, "subjectId" text, "subjectName" text,
      kind text, actual numeric, "observedOn" date)
    on conflict (limit_id, subject_id) where is_current do update set
      actual = excluded.actual, observed_on = excluded.observed_on, subject_name = excluded.subject_name
    where appetite_plan_signals.closed_at is null and
      (appetite_plan_signals.actual, appetite_plan_signals.observed_on, appetite_plan_signals.subject_name)
        is distinct from (excluded.actual, excluded.observed_on, excluded.subject_name)
  `;
}

export function listAppetiteSignals(sql: Sql, history: boolean) {
  return sql<AppetiteSignal>`
    select s.id, s.kind, l.scope, l.metric, l.target_id as "targetId", s.subject_id as "subjectId", s.subject_name as "subjectName",
      s.actual::float8 as actual, s.observed_on::text as "observedOn", l.signal_level::float8 as signal, l.control_level::float8 as control,
      l.unit, s.is_current as current, s.closed_at::text as "closedAt", s.close_note as "closeNote"
    from appetite_plan_signals s join risk_appetite_limits l on l.id = s.limit_id
    where ${history} or (s.is_current and s.closed_at is null)
    order by (s.is_current and s.closed_at is null) desc, (s.kind = 'appetite_breach') desc, s.id desc
    limit 200
  `;
}

export async function closeAppetiteSignal(sql: Sql, actor: Actor, id: number, note: string) {
  if (!(await sql`update appetite_plan_signals set closed_at = now(), closed_by = ${actor.id}, close_note = ${note}
    where id = ${id} and is_current and closed_at is null returning id`).length) {
    throw exchangeError(409, "Сигнал уже закрыт или больше не действует");
  }
  await logDecision(sql, actor, "appetite", String(id), "appetite-signal-close", "Закрыт сигнал риск-аппетита", { note });
  return { id };
}
