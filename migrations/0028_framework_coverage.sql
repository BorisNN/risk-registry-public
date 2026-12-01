create table if not exists framework_coverage (
  id serial primary key,
  measure_id integer not null references framework_measures (id) on delete restrict,
  entity_kind text not null check (entity_kind in (
    'process', 'subprocess', 'risk', 'control', 'kri', 'asset', 'incident', 'plan_line',
    'bia', 'bcp', 'appetite', 'tech_process', 'vendor_cloud', 'report_pack'
  )),
  entity_id text not null,
  status text not null check (status in ('covered', 'partial', 'planned', 'n/a')),
  evidence_text text not null default '',
  evidence_refs jsonb not null default '[]' check (jsonb_typeof(evidence_refs) = 'array'),
  assessed_by text not null,
  assessed_at timestamptz not null default now(),
  next_review_on date,
  unique (measure_id, entity_kind, entity_id)
);
create index if not exists framework_coverage_entity on framework_coverage (entity_kind, entity_id);

-- Remove links on permanent deletion, including cascaded deletes. Archiving preserves them.
create or replace function remove_deleted_entity_coverage() returns trigger language plpgsql as $$
begin
  delete from framework_coverage where entity_kind = TG_ARGV[0] and entity_id = TG_ARGV[1] || old.id::text;
  return old;
end;
$$;

do $$
declare entry record;
begin
  for entry in select * from (values
    ('processes', 'process', ''), ('subprocesses', 'subprocess', ''), ('risks', 'risk', ''),
    ('controls', 'control', ''), ('kris', 'kri', ''), ('it_systems', 'asset', 'it:'), ('outsource', 'asset', 'os:'),
    ('incidents', 'incident', ''), ('audit_plan_lines', 'plan_line', '')
  ) as targets(table_name, kind, id_prefix)
  loop
    if not exists (select 1 from pg_trigger where tgrelid = entry.table_name::regclass and tgname = 'framework_coverage_cleanup') then
      execute format('create trigger framework_coverage_cleanup after delete on %I for each row execute function remove_deleted_entity_coverage(%L, %L)',
        entry.table_name, entry.kind, entry.id_prefix);
    end if;
  end loop;
end;
$$;
