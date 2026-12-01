create table if not exists control_process_links (
  id serial primary key,
  control_id text not null references controls (id) on delete cascade,
  process_id text not null references processes (id) on delete cascade,
  subprocess_id text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now(),
  unique (control_id, process_id, subprocess_id)
);
