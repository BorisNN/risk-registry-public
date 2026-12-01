-- Годовой план проверок как отдельная сущность: версии, журнал, связь проверок и рекомендаций.
-- Миграция только добавляет таблицы и столбцы; существующие проверки группируются по году без потери данных.

create table if not exists audit_programs (
  id text primary key,
  year integer not null check (year between 2000 and 2100),
  title text not null,
  status text not null default 'Черновик'
    check (status in ('Черновик', 'На согласовании', 'Утверждён', 'Корректировка')),
  current_version integer not null default 0,
  approved_by text not null default '',
  approved_label text not null default '',
  approved_at timestamptz,
  review_note text not null default '',
  author_label text not null default '',
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
create unique index if not exists audit_programs_year_active on audit_programs (year) where archived_at is null;

create table if not exists audit_program_versions (
  id bigserial primary key,
  program_id text not null references audit_programs (id) on delete cascade,
  version integer not null,
  reason text not null default '',
  status text not null default 'Черновик'
    check (status in ('Черновик', 'На согласовании', 'Утверждена')),
  snapshot jsonb not null default '[]',
  created_by text not null,
  created_label text not null default '',
  created_at timestamptz not null default now(),
  submitted_by text not null default '',
  submitted_at timestamptz,
  approved_by text not null default '',
  approved_label text not null default '',
  approved_at timestamptz,
  review_note text not null default '',
  unique (program_id, version)
);

alter table audit_plans
  add column if not exists program_id text references audit_programs (id) on delete set null,
  add column if not exists kind text not null default 'planned',
  add column if not exists trigger_reason text not null default '';
alter table audit_plans drop constraint if exists audit_plan_kind_check;
alter table audit_plans add constraint audit_plan_kind_check check (kind in ('planned', 'unplanned'));
update audit_plans set kind = 'unplanned' where is_unplanned and kind = 'planned';
create index if not exists audit_plans_program on audit_plans (program_id);

alter table recommendations
  add column if not exists audit_id text references audit_plans (id) on delete set null;
update recommendations r set audit_id = i.plan_id
from audit_plan_items i
where r.test_id = i.id and r.audit_id is null;
create index if not exists recommendations_audit on recommendations (audit_id);

create table if not exists recommendation_events (
  id bigserial primary key,
  recommendation_id text not null references recommendations (id) on delete cascade,
  kind text not null,
  from_status text not null default '',
  to_status text not null default '',
  from_due text not null default '',
  to_due text not null default '',
  note text not null default '',
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists recommendation_events_rec on recommendation_events (recommendation_id, id);

alter table decision_log add column if not exists detail jsonb not null default '{}';
create index if not exists decision_log_entity on decision_log (entity, entity_id);

-- Годовые планы для уже созданных проверок. Год: из поля «Период», иначе из планового начала, иначе из даты изменения.
with years as (
  select id, coalesce(
    nullif(substring(period from '(20[0-9]{2})'), '')::int,
    extract(year from planned_start_on)::int,
    extract(year from updated_at)::int
  ) as year
  from audit_plans
)
insert into audit_programs (id, year, title, status, current_version, author_label, created_by)
select distinct 'GP-' || y.year, y.year, 'Годовой план проверок ' || y.year, 'Черновик', 0, 'Перенос данных', 'migration'
from years y
where not exists (select 1 from audit_programs p where p.year = y.year and p.archived_at is null)
on conflict (id) do nothing;

update audit_plans a set program_id = p.id
from audit_programs p
where a.program_id is null and p.archived_at is null and p.year = coalesce(
  nullif(substring(a.period from '(20[0-9]{2})'), '')::int,
  extract(year from a.planned_start_on)::int,
  extract(year from a.updated_at)::int
);

insert into audit_program_versions (program_id, version, reason, status, created_by, created_label)
select p.id, 1, 'Исходный состав: проверки, созданные до появления годового плана', 'Черновик', 'migration', 'Перенос данных'
from audit_programs p
where p.created_by = 'migration'
  and not exists (select 1 from audit_program_versions v where v.program_id = p.id);

insert into recommendation_events (recommendation_id, kind, to_status, to_due, note, actor_id, actor_label, created_at)
select r.id, 'created', r.status, r.due_on, 'Запись создана до ведения истории', r.created_by, r.author_label, r.updated_at
from recommendations r
where not exists (select 1 from recommendation_events e where e.recommendation_id = r.id);

-- Согласование работы СУРиВК закреплено за руководителем СУРиВК. Администратор может вернуть право в разделе «Роли».
update role_grants set allowed = false where role = 'eio' and key = 'act.review';
