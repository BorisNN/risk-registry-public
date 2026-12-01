create table incident_on_events (
  incident_id text primary key references incidents(id) on delete cascade,
  tech_process_code text not null references tech_process_codes(code),
  event_kind text not null check (event_kind in ('downtime', 'degradation', 'other')),
  started_at timestamptz not null,
  ended_at timestamptz,
  duration_minutes numeric generated always as (extract(epoch from ended_at - started_at) / 60) stored,
  degradation_share_actual numeric check (degradation_share_actual between 0 and 1),
  affects_on_metrics boolean not null default true,
  recovery_actions text not null default '',
  root_cause text not null default '',
  scope_kind text check (scope_kind in ('process', 'subprocess')),
  scope_id text,
  asset_id text,
  created_by text not null,
  created_at timestamptz not null default now(),
  updated_by text not null,
  updated_at timestamptz not null default now(),
  check (ended_at >= started_at),
  check ((scope_kind is null) = (scope_id is null))
);

create index incident_on_events_code_start on incident_on_events(tech_process_code, started_at);
create index incident_on_events_scope on incident_on_events(scope_kind, scope_id);
create unique index incidents_on_event_external_no on incidents (lower(btrim(external_no)))
  where card_kind = 'on_event' and btrim(external_no) <> '';

alter table incident_links add column on_managed boolean not null default false;

alter table processes add column on_event_owner_id text;
alter table subprocesses add column on_event_owner_id text;
