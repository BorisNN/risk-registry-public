-- Роли, архив вместо удаления, переоценка СУР, инциденты и план проверок.

alter table processes add column if not exists archived_at timestamptz;
alter table processes add column if not exists archived_by text not null default '';
alter table subprocesses add column if not exists archived_at timestamptz;
alter table subprocesses add column if not exists archived_by text not null default '';
alter table risks add column if not exists archived_at timestamptz;
alter table risks add column if not exists archived_by text not null default '';
alter table controls add column if not exists archived_at timestamptz;
alter table controls add column if not exists archived_by text not null default '';
alter table kris add column if not exists archived_at timestamptz;
alter table kris add column if not exists archived_by text not null default '';
alter table it_systems add column if not exists archived_at timestamptz;
alter table it_systems add column if not exists archived_by text not null default '';
alter table outsource add column if not exists archived_at timestamptz;
alter table outsource add column if not exists archived_by text not null default '';
alter table transfers add column if not exists archived_at timestamptz;
alter table transfers add column if not exists archived_by text not null default '';
alter table ai_uses add column if not exists archived_at timestamptz;
alter table ai_uses add column if not exists archived_by text not null default '';

create table if not exists app_roles (
  user_id text primary key,
  email text not null default '',
  label text not null default '',
  role text not null
);

create table if not exists role_grants (
  role text not null,
  key text not null,
  allowed boolean not null default false,
  primary key (role, key)
);

create table if not exists reassessments (
  id text primary key,
  risk_id text not null references risks (id) on delete cascade,
  assessed_on text not null default '',
  residual text not null default '',
  justification text not null default '',
  author_label text not null default '',
  created_by text not null,
  created_at timestamptz not null default now()
);

create table if not exists control_reviews (
  id serial primary key,
  reassessment_id text not null references reassessments (id) on delete cascade,
  control_id text not null,
  result text not null default '',
  comment text not null default ''
);

create table if not exists incidents (
  id text primary key,
  name text not null,
  happened_on text not null default '',
  description text not null default '',
  risk_id text not null default '',
  impact text not null default '',
  status text not null default 'Открыт',
  unit text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by text not null default ''
);

create table if not exists audit_plans (
  id text primary key,
  name text not null,
  period text not null default '',
  status text not null default 'Черновик',
  comment text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by text not null default ''
);

create table if not exists audit_plan_items (
  id serial primary key,
  plan_id text not null references audit_plans (id) on delete cascade,
  process_id text not null default '',
  process_name text not null default '',
  unit text not null default '',
  residual text not null default '',
  source text not null default '',
  incident_count integer not null default 0,
  reason text not null default ''
);

create table if not exists decision_log (
  id serial primary key,
  entity text not null,
  entity_id text not null,
  kind text not null,
  summary text not null,
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);
