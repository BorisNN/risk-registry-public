-- BCP и ОНиВД становятся одним видом. Строки не склеиваются: у бывшего ОНиВД остаётся свой id, версия и связи.
alter table continuity_plans add column if not exists legacy_kind text not null default '';

update continuity_plans
set legacy_kind = 'ONIVD'
where kind = 'ONIVD' and legacy_kind = '';

do $$ begin
  alter table continuity_plans drop constraint continuity_plans_kind_check;
exception when undefined_object then null;
end $$;

update continuity_plans set kind = 'BCP' where kind = 'ONIVD';

alter table continuity_plans drop constraint if exists continuity_plans_kind_canonical;
alter table continuity_plans add constraint continuity_plans_kind_canonical check (kind in ('BCP', 'DR'));

alter table continuity_consolidations add column if not exists status text not null default 'draft';
alter table continuity_consolidations add column if not exists sequence jsonb not null default '[]';
alter table continuity_consolidations add column if not exists conflicts jsonb not null default '[]';
alter table continuity_consolidations add column if not exists snapshot jsonb not null default '{}';
alter table continuity_consolidations add column if not exists approved_at timestamptz;

alter table continuity_consolidations drop constraint if exists continuity_consolidations_status_check;
alter table continuity_consolidations add constraint continuity_consolidations_status_check check (status in ('draft', 'approved'));

create table if not exists continuity_impact_tasks (
  id serial primary key,
  consolidation_id int not null references continuity_consolidations(id) on delete cascade,
  reason text not null,
  source_key text not null,
  status text not null default 'open',
  detail text not null default '',
  created_at timestamptz not null default now(),
  unique (consolidation_id, source_key)
);

alter table stress_scenarios add column if not exists threat text not null default '';
alter table stress_scenarios add column if not exists severity text not null default '';
alter table stress_scenarios add column if not exists method_note text not null default '';
alter table stress_scenarios add column if not exists success_criteria text not null default '';

create table if not exists stress_runs (
  id serial primary key,
  scenario_id int not null references stress_scenarios(id) on delete cascade,
  conducted_on date,
  kind text not null default 'expert' check (kind in ('calc', 'tabletop', 'expert')),
  perimeter text not null default '',
  downtime_minutes int,
  recovery_minutes int,
  loss_note text not null default '',
  method_note text not null default '',
  expert boolean not null default true,
  breach boolean,
  comparison text not null default 'Сравнение не выполнено',
  uncertainty text not null default '',
  result_summary text not null default '',
  exercise_line_id bigint,
  status text not null default 'draft' check (status in ('draft', 'ready')),
  author_label text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists stress_protocols (
  id serial primary key,
  run_id int not null references stress_runs(id) on delete cascade,
  number text not null default '',
  decided_on date,
  participants text not null default '',
  course text not null default '',
  evidence jsonb not null default '[]',
  it_note text not null default '',
  is_note text not null default '',
  sur_note text not null default '',
  decisions text not null default '',
  review_on text not null default '',
  origin text not null default 'system' check (origin in ('system', 'external')),
  file_url text not null default '',
  status text not null default 'draft' check (status in ('draft', 'approved', 'registered')),
  author_label text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);

insert into stress_runs (
  scenario_id, conducted_on, kind, result_summary, breach, comparison, expert, status, author_label, created_by
)
select s.id, s.conducted_on, 'expert', s.result_summary, s.appetite_breach,
  case
    when s.appetite_version_id is null or s.appetite_breach is null then 'Сравнение не выполнено'
    when s.appetite_breach then 'Лимит нарушен. Экспертная оценка, не расчёт модели.'
    else 'В пределах лимита. Экспертная оценка, не расчёт модели.'
  end,
  true,
  case when s.status = 'completed' then 'ready' else 'draft' end,
  s.author_label, s.author_id
from stress_scenarios s
where (s.conducted_on is not null or s.result_summary <> '')
  and not exists (select 1 from stress_runs r where r.scenario_id = s.id);

insert into route_templates (id, subject_kind, title, version, status, author_label, created_by) values
  ('RT-COMMON', 'common', 'Общий план непрерывности', 1, 'active', 'СУР', 'system'),
  ('RT-STRESS-RUN', 'stress_run', 'Протокол стресс-прогона', 1, 'active', 'СУР', 'system')
on conflict (id) do nothing;

insert into route_template_stages (id, template_id, position, title, seat, mode, quorum, mandatory, parallel_group, profile) values
  ('RTS-M1', 'RT-COMMON', 1, 'Согласование', 'approver', 'one', 1, true, '', ''),
  ('RTS-M2', 'RT-COMMON', 2, 'Заключение ИТ', 'expert', 'one', 1, false, 'profile', 'it'),
  ('RTS-M3', 'RT-COMMON', 2, 'Заключение ИБ', 'expert', 'one', 1, false, 'profile', 'is'),
  ('RTS-M4', 'RT-COMMON', 3, 'Утверждение', 'final', 'one', 1, true, '', ''),
  ('RTS-R1', 'RT-STRESS-RUN', 1, 'Согласование', 'approver', 'one', 1, true, '', ''),
  ('RTS-R2', 'RT-STRESS-RUN', 2, 'Заключение ИТ', 'expert', 'one', 1, false, 'profile', 'it'),
  ('RTS-R3', 'RT-STRESS-RUN', 2, 'Заключение ИБ', 'expert', 'one', 1, false, 'profile', 'is'),
  ('RTS-R4', 'RT-STRESS-RUN', 3, 'Утверждение', 'final', 'one', 1, true, '', '')
on conflict (id) do nothing;
