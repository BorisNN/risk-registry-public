-- Инцидент можно связать не только с риском, но и с процессом, системой и контролем.

create table if not exists incident_links (
  id serial primary key,
  incident_id text not null,
  kind text not null,
  target_id text not null,
  created_by text not null default '',
  unique (incident_id, kind, target_id)
);

create index if not exists incident_links_incident_idx on incident_links (incident_id);
