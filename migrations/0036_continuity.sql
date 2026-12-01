create table continuity_plans (
  id serial primary key,
  series_id uuid not null default gen_random_uuid(),
  version int not null default 1,
  kind text not null check (kind in ('BCP', 'ONIVD', 'DR')),
  is_template boolean not null default false,
  template_id int references continuity_plans(id) on delete set null,
  title text not null,
  rto_target int not null check (rto_target > 0),
  rpo_target int not null check (rpo_target >= 0),
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  roles_contacts jsonb not null default '[]' check (jsonb_typeof(roles_contacts) = 'array'),
  file_refs jsonb not null default '[]' check (jsonb_typeof(file_refs) = 'array'),
  status text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'superseded', 'archived')),
  created_by text not null,
  author_label text not null,
  submitted_by text,
  approved_by text,
  approved_label text,
  approved_at timestamptz,
  review_note text not null default '',
  updated_at timestamptz not null default now(),
  unique(series_id, version)
);
create unique index continuity_open_version on continuity_plans(series_id) where status in ('draft','pending');
create unique index continuity_approved_version on continuity_plans(series_id) where status = 'approved';

create table continuity_plan_processes (
  plan_id int not null references continuity_plans(id) on delete cascade,
  process_id text not null,
  process_name text not null,
  owner_id text not null,
  tech_process_code text references tech_process_codes(code),
  primary key (plan_id, process_id)
);
create index continuity_process_plan on continuity_plan_processes(process_id, plan_id);

alter table audit_plan_lines add column continuity_plan_id int references continuity_plans(id) on delete restrict;
create index audit_plan_line_continuity on audit_plan_lines(continuity_plan_id) where continuity_plan_id is not null;
create table continuity_exercise_results (
  line_id bigint primary key references audit_plan_lines(id) on delete cascade,
  started_on date not null,
  completed_on date,
  outcome text check (outcome in ('passed','partial','failed')),
  summary text not null default '',
  evidence jsonb not null default '[]' check (jsonb_typeof(evidence) = 'array'),
  recorded_by text not null,
  recorded_label text not null,
  updated_at timestamptz not null default now(),
  check (completed_on >= started_on),
  check ((completed_on is null) = (outcome is null))
);
alter table recommendations add column continuity_line_id bigint references audit_plan_lines(id) on delete set null;
create index recommendation_continuity_line on recommendations(continuity_line_id) where continuity_line_id is not null;
create trigger framework_coverage_cleanup after delete on continuity_plans
  for each row execute function remove_deleted_entity_coverage('bcp','');
