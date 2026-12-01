-- Сохраняемый реестр самооценки периода и подразделения.
-- Не копирует процессы и риски: строки ссылаются на исходные объекты.
-- Завершённый результат хранит снимок и не следует за последующими правками карточек.

create table if not exists assess_periods (
  id text primary key,
  title text not null,
  starts_on date not null,
  due_on date not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists assess_registries (
  id text primary key,
  period_id text not null references assess_periods (id),
  unit_id text not null references org_units (id),
  version integer not null default 1,
  created_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (period_id, unit_id)
);

create table if not exists assess_rows (
  id text primary key,
  registry_id text not null references assess_registries (id),
  entity_kind text not null check (entity_kind in ('process', 'subprocess')),
  entity_id text not null,
  parent_process_id text not null default '',
  inclusion text not null default 'active' check (inclusion in ('active', 'excluded')),
  work_state text not null default 'not_started' check (work_state in ('not_started', 'in_progress', 'completed')),
  basis text not null default '',
  exclude_reason text not null default '',
  stored_name text not null default '',
  stored_code text not null default '',
  stored_path text not null default '',
  stored_owner text not null default '',
  version integer not null default 1,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (registry_id, entity_kind, entity_id)
);

create table if not exists assess_results (
  id text primary key,
  row_id text not null references assess_rows (id),
  version integer not null,
  status text not null check (status in ('draft', 'completed')),
  is_current boolean not null default true,
  conclusion text not null default '',
  comment text not null default '',
  snapshot jsonb not null default '{}'::jsonb,
  author_id text not null default '',
  author_label text not null default '',
  saved_at timestamptz,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create unique index if not exists assess_results_one_current
  on assess_results (row_id) where is_current;

create table if not exists assess_history (
  id bigserial primary key,
  registry_id text not null,
  row_id text not null default '',
  kind text not null,
  reason text not null default '',
  actor_id text not null default '',
  actor_label text not null default '',
  payload jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

create index if not exists assess_rows_registry on assess_rows (registry_id);
create index if not exists assess_history_registry on assess_history (registry_id, created_at);

