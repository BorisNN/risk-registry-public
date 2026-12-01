-- Durable operation state: a timed-out create is never automatically retried.
create table if not exists pyrus_recommendation_sync (
  recommendation_id text primary key references recommendations(id) on delete cascade,
  task_id text not null default '',
  state text not null default 'idle' check (state in ('idle','sending','synced','error','uncertain')),
  unresolved_create boolean not null default false,
  operation text not null default '',
  attempt_id text not null default '',
  snapshot jsonb not null default '{}',
  remote_status text not null default '',
  remote_result text not null default '',
  last_error text not null default '',
  started_at timestamptz,
  synced_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index if not exists pyrus_recommendation_task_unique on pyrus_recommendation_sync(task_id) where task_id <> '';
create table if not exists pyrus_sync_events (
  id bigserial primary key,
  recommendation_id text not null,
  actor_id text not null,
  operation text not null,
  outcome text not null,
  detail text not null default '',
  created_at timestamptz not null default now()
);
