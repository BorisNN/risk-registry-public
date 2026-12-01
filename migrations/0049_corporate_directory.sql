-- Корпоративный каталог. Локальные сотрудники не удаляются, если источник недоступен.
-- Однофамильцы не сливаются. Подтверждение группы само по себе не выдаёт право, пока его не применили.

alter table employees add column if not exists email text not null default '';
alter table employees add column if not exists title text not null default '';
alter table employees add column if not exists provider text not null default 'local';
alter table employees add column if not exists external_key text not null default '';
alter table employees add column if not exists issuer text not null default '';
alter table employees add column if not exists subject text not null default '';
alter table employees add column if not exists unit_key text not null default '';
alter table employees add column if not exists manager_employee_id text references employees (id);
alter table employees add column if not exists source text not null default 'manual';
alter table employees add column if not exists synced_at timestamptz;

create unique index if not exists employees_external_identity
  on employees (provider, external_key) where external_key <> '';

create table if not exists directory_runs (
  id text primary key,
  status text not null,
  source text not null,
  message text not null default '',
  created_n int not null default 0,
  updated_n int not null default 0,
  disabled_n int not null default 0,
  blocked_n int not null default 0,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists directory_notes (
  id serial primary key,
  run_id text not null references directory_runs (id) on delete cascade,
  kind text not null,
  detail text not null
);

create table if not exists directory_groups (
  key text primary key,
  label text not null default '',
  provider text not null default 'file'
);

create table if not exists directory_group_members (
  group_key text not null references directory_groups (key) on delete cascade,
  employee_id text not null references employees (id),
  primary key (group_key, employee_id)
);

create table if not exists role_mappings (
  id text primary key,
  source_kind text not null check (source_kind in ('group', 'unit')),
  source_key text not null,
  source_label text not null default '',
  profile text not null,
  scope text not null default '',
  status text not null default 'proposed',
  version int not null default 1,
  confirmed_by text not null default '',
  confirmed_label text not null default '',
  valid_from text not null default '',
  valid_to text not null default '',
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (source_kind, source_key, profile, scope)
);

create table if not exists role_mapping_grants (
  mapping_id text not null references role_mappings (id) on delete cascade,
  user_id text not null,
  profile text not null,
  previous_role text not null default '',
  had_role boolean not null default false,
  primary key (mapping_id, user_id)
);

create table if not exists role_mapping_events (
  id serial primary key,
  mapping_id text not null references role_mappings (id) on delete cascade,
  action text not null,
  detail text not null default '',
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists acting_assignments (
  id text primary key,
  employee_id text not null references employees (id),
  covers_employee_id text not null references employees (id),
  scope text not null default '',
  valid_from text not null default '',
  valid_to text not null default '',
  reason text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
