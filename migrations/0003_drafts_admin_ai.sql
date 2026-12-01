-- Черновики самооценки, роль администрации и учёт использования ИИ.

create table if not exists work_drafts (
  user_id text not null,
  kind text not null default 'assessment',
  payload text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind)
);

create table if not exists app_admins (
  user_id text primary key,
  email text not null default '',
  label text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists ai_uses (
  id text primary key,
  name text not null,
  goal text not null default '',
  process_id text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists ai_uses_process_idx on ai_uses (process_id);
