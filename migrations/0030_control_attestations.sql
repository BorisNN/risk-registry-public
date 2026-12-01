create table if not exists control_attestations (
  id serial primary key,
  control_id text not null references controls (id) on delete cascade,
  process_id text not null references processes (id) on delete cascade,
  attested_by_owner text not null,
  attested_label text not null default '',
  request_key uuid not null,
  result text not null check (result in ('works', 'not_works')),
  comment text not null default '',
  attested_on date not null,
  next_due_on date not null,
  period_months integer not null check (period_months between 1 and 36),
  created_at timestamptz not null default now(),
  check (result <> 'not_works' or trim(comment) <> ''),
  unique (attested_by_owner, request_key)
);
create index if not exists control_attestations_latest
  on control_attestations (control_id, process_id, attested_on desc, id desc);
