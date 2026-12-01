-- Профили ИТ и ИБ совместимы с основной ролью и не выдаются членством в подразделении.

create table if not exists expert_profiles (
  user_id text not null,
  kind text not null check (kind in ('it', 'is')),
  email text not null default '',
  label text not null default '',
  primary key (user_id, kind)
);

create table if not exists expert_requests (
  id text primary key,
  kind text not null check (kind in ('it', 'is')),
  subject_kind text not null,
  subject_id text not null,
  question text not null,
  expected text not null default '',
  reason text not null default '',
  due_on text not null default '',
  assignee_id text not null default '',
  assignee_label text not null default '',
  status text not null default 'open',
  result text not null default '',
  answer text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists expert_request_events (
  id serial primary key,
  request_id text not null references expert_requests (id) on delete cascade,
  action text not null,
  detail text not null default '',
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);
