-- Способ работы с риском, автор связи, передача риска и форма принятия.

alter table risks add column if not exists treatment text not null default '';

alter table risk_links add column if not exists created_by text not null default '';
alter table control_links add column if not exists created_by text not null default '';
alter table kri_links add column if not exists created_by text not null default '';
alter table control_it_links add column if not exists created_by text not null default '';
alter table it_links add column if not exists created_by text not null default '';
alter table os_links add column if not exists created_by text not null default '';

create table if not exists transfers (
  id text primary key,
  risk_id text not null references risks (id) on delete cascade,
  kind text not null default 'Страхование',
  counterparty text not null default '',
  contract text not null default '',
  description text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists acceptances (
  id text primary key,
  risk_id text not null unique references risks (id) on delete cascade,
  compiled_on text not null default '',
  identified_on text not null default '',
  initiator text not null default '',
  owner text not null default '',
  category text not null default '',
  affected text not null default '',
  source text not null default '',
  existing_controls text not null default '',
  probability integer not null default 0,
  impact integer not null default 0,
  justification text not null default '',
  review_on text not null default '',
  rejected text not null default '[]',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists acceptance_acts (
  id serial primary key,
  risk_id text not null references risks (id) on delete cascade,
  role text not null,
  person text not null default '',
  action text not null,
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);
