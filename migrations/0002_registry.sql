-- Shared process and risk registry. Rows are visible to every signed-in
-- colleague; created_by records who entered them and is never taken from the client.

create table if not exists id_seq (
  prefix text primary key,
  n integer not null
);

create table if not exists dictionaries (
  id serial primary key,
  kind text not null,
  value text not null,
  unique (kind, value)
);

create table if not exists org_links (
  id serial primary key,
  employee text not null,
  unit text not null,
  unique (employee, unit)
);

create table if not exists processes (
  id text primary key,
  name text not null,
  description text not null default '',
  owner text not null default '',
  direction text not null default '',
  is_pd text not null default 'Нет',
  is_tp text not null default 'Не связан',
  comment text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists subprocesses (
  id text primary key,
  parent_id text not null references processes (id) on delete cascade,
  name text not null,
  description text not null default '',
  owner text not null default '',
  is_pd text not null default 'Нет',
  is_tp text not null default 'Не связан',
  comment text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists it_systems (
  id text primary key,
  name text not null,
  description text not null default '',
  owner text not null default '',
  is_pd text not null default 'Нет',
  is_tp text not null default 'Не связан',
  comment text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists outsource (
  id text primary key,
  name text not null,
  description text not null default '',
  owner text not null default '',
  is_pd text not null default 'Нет',
  is_tp text not null default 'Не связан',
  comment text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists risks (
  id text primary key,
  name text not null,
  description text not null default '',
  owner text not null default '',
  level_before text not null default 'Средний',
  level_after text not null default 'Низкий',
  comment text not null default '',
  risk_type text not null default '',
  status text not null default 'На оценке',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists controls (
  id text primary key,
  name text not null,
  description text not null default '',
  frequency text not null default '',
  executor text not null default '',
  source text not null default '',
  comment text not null default '',
  control_type text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists kris (
  id text primary key,
  name text not null,
  metric text not null default '',
  frequency text not null default '',
  owner text not null default '',
  source text not null default '',
  indicators text not null default '',
  comment text not null default '',
  kri_type text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists process_units (
  id serial primary key,
  unit_name text not null,
  process_id text not null references processes (id) on delete cascade,
  unique (unit_name, process_id)
);

create table if not exists it_links (
  id serial primary key,
  it_id text not null references it_systems (id) on delete cascade,
  process_id text not null references processes (id) on delete cascade,
  subprocess_id text not null default '',
  unique (it_id, process_id, subprocess_id)
);

create table if not exists os_links (
  id serial primary key,
  os_id text not null references outsource (id) on delete cascade,
  process_id text not null references processes (id) on delete cascade,
  subprocess_id text not null default '',
  unique (os_id, process_id, subprocess_id)
);

create table if not exists risk_links (
  id serial primary key,
  risk_id text not null references risks (id) on delete cascade,
  process_id text not null references processes (id) on delete cascade,
  subprocess_id text not null default '',
  unique (risk_id, process_id, subprocess_id)
);

create table if not exists control_links (
  id serial primary key,
  control_id text not null references controls (id) on delete cascade,
  risk_id text not null references risks (id) on delete cascade,
  unique (control_id, risk_id)
);

create table if not exists kri_links (
  id serial primary key,
  kri_id text not null references kris (id) on delete cascade,
  risk_id text not null references risks (id) on delete cascade,
  unique (kri_id, risk_id)
);

create table if not exists assessments (
  id text primary key,
  initiator text not null,
  direction text not null default '',
  unit text not null default '',
  process_id text,
  created_by text not null,
  author_label text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists audit_events (
  id serial primary key,
  entity text not null,
  entity_id text not null,
  action text not null,
  summary text not null,
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists processes_name_idx on processes (name);
create index if not exists risks_status_idx on risks (status);
create index if not exists audit_events_created_idx on audit_events (created_at desc);

insert into dictionaries (kind, value) values
  ('direction', 'Финансы и Закупки'),
  ('direction', 'Информационные Технологии'),
  ('direction', 'Управление Рисками'),
  ('level', 'Высокий'),
  ('level', 'Средний'),
  ('level', 'Низкий'),
  ('status', 'Черновик'),
  ('status', 'На оценке'),
  ('status', 'Принят'),
  ('status', 'Закрыт'),
  ('pd', 'Да'),
  ('pd', 'Нет'),
  ('tp', 'Не связан'),
  ('tp', 'Доступ к ИС и реестр пользователей'),
  ('tp', 'Выпуск ЦФА в ИС'),
  ('tp', 'Внесение записей оператором (ч. 2 ст. 6 259-ФЗ)'),
  ('risk_type', 'Операционный'),
  ('risk_type', 'Регуляторный'),
  ('risk_type', 'Репутационный'),
  ('risk_type', 'Финансовый'),
  ('risk_type', 'Информационной безопасности'),
  ('control_type', 'Автоматизированный'),
  ('control_type', 'Полуавтоматизированный'),
  ('control_type', 'Ручной'),
  ('kri_type', 'Автоматизированный'),
  ('kri_type', 'Полуавтоматизированный'),
  ('kri_type', 'Ручной'),
  ('frequency', 'При каждом действии'),
  ('frequency', 'Ежедневный'),
  ('frequency', 'Ежемесячно'),
  ('frequency', 'Ежеквартальный'),
  ('frequency', 'Ежегодно'),
  ('frequency', 'По заявкам'),
  ('frequency', 'По запросу')
on conflict (kind, value) do nothing;
