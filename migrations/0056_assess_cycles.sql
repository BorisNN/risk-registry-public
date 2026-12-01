-- Год учёта, кампания, задания и строки работы.
-- Год не вычисляется из названия или дедлайна.
-- Период, у которого начало и срок в одном календарном году, классифицируется как годовой этого года:
-- это факт дат, а не догадка. Период через 31 декабря остаётся неразобранным и в годовые итоги не входит.
-- Старые реестры и результаты не становятся выданными заданиями.

alter table assess_periods
  add column if not exists accounting_year integer,
  add column if not exists classification text not null default 'unclassified';

update assess_periods
set accounting_year = extract(year from starts_on)::int,
    classification = 'annual'
where classification = 'unclassified'
  and extract(year from starts_on) = extract(year from due_on);

alter table assess_periods drop constraint if exists assess_periods_classification_chk;
alter table assess_periods
  add constraint assess_periods_classification_chk
  check (classification in ('unclassified', 'annual', 'unscheduled'));

create table if not exists assess_campaigns (
  id text primary key,
  accounting_year integer not null,
  review_kind text not null default 'annual' check (review_kind = 'annual'),
  title text not null default '',
  status text not null default 'open' check (status in ('open', 'closed')),
  suggested_due date,
  created_by text not null default '',
  origin text not null default 'user' check (origin in ('user', 'migration')),
  legacy_period_id text,
  created_at timestamptz not null default now()
);

create unique index if not exists assess_campaigns_one_annual
  on assess_campaigns (accounting_year);

insert into assess_campaigns (id, accounting_year, title, origin, legacy_period_id, created_by)
select 'SAC-' || accounting_year::text, accounting_year,
       'Годовая кампания ' || accounting_year::text,
       'migration', min(id), 'migration'
from assess_periods
where classification = 'annual' and accounting_year is not null
group by accounting_year
on conflict (id) do nothing;

alter table assess_registries alter column period_id drop not null;
alter table assess_registries add column if not exists campaign_id text;
alter table assess_registries add column if not exists accounting_year integer;
alter table assess_registries add column if not exists review_kind text not null default 'annual';
alter table assess_registries add column if not exists cycle_key text not null default '';

update assess_registries r
set accounting_year = p.accounting_year,
    review_kind = 'annual'
from assess_periods p
where r.period_id = p.id
  and p.classification = 'annual'
  and p.accounting_year is not null
  and r.accounting_year is null;

-- Кампания связывается только с одним годовым реестром подразделения.
-- Второй реестр того же года остаётся читаемым, но в итог молча не сливается.
update assess_registries r
set campaign_id = 'SAC-' || r.accounting_year::text
where r.review_kind = 'annual'
  and r.accounting_year is not null
  and r.campaign_id is null
  and r.id = (
    select r2.id from assess_registries r2
    where r2.unit_id = r.unit_id
      and r2.accounting_year = r.accounting_year
      and r2.review_kind = 'annual'
    order by r2.created_at, r2.id
    limit 1
  );

create unique index if not exists assess_registries_annual_unit
  on assess_registries (campaign_id, unit_id)
  where review_kind = 'annual' and campaign_id is not null;

alter table assess_rows add column if not exists work_unit boolean not null default true;

create table if not exists assess_tasks (
  id text primary key,
  accounting_year integer not null,
  review_kind text not null check (review_kind in ('annual', 'unscheduled')),
  campaign_id text,
  registry_id text,
  scope_kind text not null check (scope_kind in ('process', 'unit')),
  unit_id text not null,
  process_id text not null default '',
  coverage text not null default 'selected' check (coverage in ('full', 'selected')),
  reason text not null default '',
  note text not null default '',
  initiator_id text not null default '',
  initiator_label text not null default '',
  executor_id text not null default '',
  executor_label text not null default '',
  started_on date not null,
  due_on date not null,
  status text not null check (status in ('draft', 'issued', 'in_progress', 'completed', 'cancelled')),
  prior_task_id text not null default '',
  client_request_id text not null default '',
  version integer not null default 1,
  origin text not null default 'user' check (origin in ('user', 'migration')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists assess_tasks_request
  on assess_tasks (initiator_id, client_request_id)
  where client_request_id <> '';

create index if not exists assess_tasks_year on assess_tasks (accounting_year, unit_id);

create table if not exists assess_work_rows (
  id text primary key,
  task_id text not null references assess_tasks (id),
  entity_kind text not null check (entity_kind in ('process', 'subprocess')),
  entity_id text not null,
  parent_process_id text not null default '',
  work_unit boolean not null default true,
  inclusion text not null default 'active' check (inclusion in ('active', 'excluded')),
  work_state text not null default 'not_started' check (work_state in ('not_started', 'in_progress', 'completed')),
  exclude_reason text not null default '',
  version integer not null default 1,
  stored_name text not null default '',
  stored_code text not null default '',
  stored_owner text not null default '',
  stored_path text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (task_id, entity_kind, entity_id)
);

alter table assess_results add column if not exists work_row_id text;
drop index if exists assess_results_one_current;
create unique index if not exists assess_results_legacy_current
  on assess_results (row_id)
  where is_current and coalesce(work_row_id, '') = '';
create unique index if not exists assess_results_work_current
  on assess_results (work_row_id)
  where is_current and coalesce(work_row_id, '') <> '';

insert into assess_history (registry_id, row_id, kind, reason, actor_id, actor_label, payload)
select '', '', 'migration-year',
       'Год определён по совпадению календарного года начала и срока. Название и дедлайн источником не были. Задание задним числом не создано.',
       'migration', 'Миграция',
       jsonb_build_object('periodId', id, 'year', accounting_year)
from assess_periods
where classification = 'annual' and accounting_year is not null
  and not exists (
    select 1 from assess_history h
    where h.kind = 'migration-year' and h.payload->>'periodId' = assess_periods.id
  );
