import type { Sql } from "../audit/programs.ts";
import { rtoQuery } from "./bia-data.ts";
import { nextQuarter } from "./tech.ts";
import { PERIOD_MONTH, type ReportPeriod } from "./resilience.ts";

type MetricRow = {
  code: string; title: string; actualMinutes: number; reportMinutes: number; openEvents: number; events: number;
  calendarYearMinutes: number; totalScope: "rolling_12_months" | "calendar_year";
  maxDuration: number; overlapping: boolean; maxDegradationPct: number | null; rto: number | null; confirmed: boolean; plannedMinutes: number | null;
  downtime: number | null; total: number | null; degradationPct: number | null; changedSincePrevious: boolean;
};

export async function onMetrics(sql: Sql, asOf: string, period?: ReportPeriod) {
  const quarter = nextQuarter(asOf);
  const rows = await sql.query<MetricRow>(`
    with bounds as (
      select $1::date as day,
        (date_trunc('quarter', $1::date)::date - 1) as previous,
        (date_trunc('year', $1::date::timestamp) at time zone 'Europe/Moscow') as year_start,
        (($1::date + 1)::timestamp at time zone 'Europe/Moscow') as ending,
        (($1::date + 1 - interval '12 months') at time zone 'Europe/Moscow') as beginning
    ), events_in_window as (
      select e.tech_process_code, e.started_at, e.ended_at, e.degradation_share_actual, b.beginning, b.ending, b.year_start,
        max(e.ended_at) over (partition by e.tech_process_code order by e.started_at, e.incident_id
          rows between unbounded preceding and 1 preceding) as prior_end
      from incident_on_events e join incidents i on i.id = e.incident_id and i.archived_at is null cross join bounds b
      where e.affects_on_metrics and e.event_kind in ('downtime', 'degradation')
        and e.started_at < b.ending and (e.ended_at is null or e.ended_at > b.beginning)
    ), facts as (
      select e.tech_process_code as code,
        sum(extract(epoch from least(e.ended_at, e.ending) - greatest(e.started_at, e.beginning)) / 60)
          filter (where e.ended_at is not null) as total,
        sum(extract(epoch from least(e.ended_at, e.ending) - greatest(e.started_at, e.year_start)) / 60)
          filter (where e.ended_at > e.year_start) as year_total,
        count(*) filter (where e.ended_at is null)::int as opened,
        count(*) filter (where e.ended_at is not null)::int as events,
        max(extract(epoch from least(e.ended_at, e.ending) - e.started_at) / 60) filter (where e.ended_at is not null) as maximum,
        max(e.degradation_share_actual) filter (where e.ended_at is not null) as degradation,
        bool_or(e.prior_end > e.started_at and e.ended_at > e.started_at) as overlapping
      from events_in_window e
      group by e.tech_process_code
    )
    select c.code, c.title, coalesce(f.total, 0)::float8 as "actualMinutes", round(coalesce(f.total, 0))::int as "reportMinutes",
      coalesce(f.year_total, 0)::float8 as "calendarYearMinutes",
      coalesce(current.level_snapshot->>'totalScope', 'rolling_12_months') as "totalScope",
      coalesce(f.events, 0) as events, coalesce(f.opened, 0) as "openEvents", coalesce(f.maximum, 0)::float8 as "maxDuration", coalesce(f.overlapping, false) as overlapping,
      (100 * f.degradation)::float8 as "maxDegradationPct", r.rto, (p.confirmed_at is not null) as confirmed,
      round(p.planned_operating_hours_next_period * 60)::int as "plannedMinutes", current.allowed_downtime_minutes as downtime,
      current.allowed_total_downtime_minutes_12m as total, (100 * current.allowed_degradation_share)::float8 as "degradationPct",
      (row(current.allowed_downtime_minutes, current.allowed_total_downtime_minutes_12m, current.allowed_degradation_share)
        is distinct from row(prior.allowed_downtime_minutes, prior.allowed_total_downtime_minutes_12m, prior.allowed_degradation_share))
        as "changedSincePrevious"
    from tech_process_codes c cross join bounds b left join facts f on f.code = c.code
    left join (${rtoQuery(true)}) r on r.code = c.code
    left join tech_process_hours p on p.code = c.code and p.year = $2 and p.quarter = $3
    left join lateral (
      select * from on_thresholds t where t.tech_process_code = c.code and t.status = 'approved' and t.period_from <= b.day
      order by t.period_from desc, t.version desc limit 1
    ) current on true
    left join lateral (
      select * from on_thresholds t where t.tech_process_code = c.code and t.status = 'approved' and t.period_from <= b.previous
      order by t.period_from desc, t.version desc limit 1
    ) prior on true
    where c.is_active or f.code is not null
    order by c.sort_order, c.code
  `, [asOf, quarter.year, quarter.quarter]);
  return { asOf, period: period ?? (Object.keys(PERIOD_MONTH) as ReportPeriod[])[Math.floor((Number(asOf.slice(5, 7)) - 1) / 3)],
    plannedQuarter: quarter, rows: rows.map(row => {
      const signals: string[] = [];
      if (row.overlapping) signals.push("События пересекаются. Проверьте суммарный факт.");
      const calendar = row.totalScope === "calendar_year";
      if (row.total !== null && (calendar ? row.calendarYearMinutes : row.actualMinutes) > row.total) {
        signals.push(calendar ? "Превышен порог за календарный год" : "Превышен порог за 12 месяцев");
      }
      if (row.downtime !== null && row.maxDuration > row.downtime) signals.push("Превышен порог одного события");
      if (row.degradationPct !== null && row.maxDegradationPct !== null && row.maxDegradationPct > row.degradationPct) signals.push("Превышена допустимая доля деградации");
      if (row.rto !== null && row.maxDuration > row.rto) signals.push("Есть событие с превышением ЦВВ");
      if (row.rto !== null && row.downtime !== null && row.downtime > row.rto) signals.push("Порог выше ЦВВ");
      return { ...row, signals };
    }) };
}
