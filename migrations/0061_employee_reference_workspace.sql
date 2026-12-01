alter table employees
  add column ref_version integer not null default 1,
  add column ref_changed_at timestamptz not null default now(),
  add column ref_changed_by text,
  add column local_block boolean not null default false,
  add column source_active boolean not null default true,
  add column source_state text not null default 'local';

update employees set source_active = active, source_state = case when active then 'enabled' else 'disabled' end
where provider <> 'local';
update employees set local_block = not active;

create function track_employee_revision() returns trigger language plpgsql as $$
begin
  if tg_op = 'UPDATE' then
    if new.active is distinct from old.active and new.local_block is not distinct from old.local_block
      and new.source_active is not distinct from old.source_active then
      if new.provider <> 'local' then
        new.source_active := new.active;
      else
        new.local_block := not new.active;
      end if;
    end if;
    new.active := new.source_active and not new.local_block;
    if row(new.name, new.email, new.title, new.unit, new.unit_id, new.local_block, new.source_active,
           new.source_state, new.provider, new.external_key) is distinct from
       row(old.name, old.email, old.title, old.unit, old.unit_id, old.local_block, old.source_active,
           old.source_state, old.provider, old.external_key) then
      new.ref_version := old.ref_version + 1;
      new.ref_changed_at := now();
    end if;
  else
    if not new.active then
      if new.provider <> 'local' then new.source_active := false;
      else new.local_block := true;
      end if;
    end if;
    new.active := new.source_active and not new.local_block;
  end if;
  return new;
end;
$$;

create trigger employees_reference_revision before insert or update on employees
  for each row execute function track_employee_revision();

create table employee_external_identities (
  employee_id text not null references employees (id),
  connection_id text not null,
  external_id text not null,
  primary key (connection_id, external_id)
);

create table employee_sync_connections (
  id text primary key,
  provider text not null,
  scope_signature text not null,
  last_success_at timestamptz not null default now(),
  last_count integer not null check (last_count >= 0)
);

create table employee_agent_snapshots (
  connection_id text primary key,
  people jsonb not null,
  received_at timestamptz not null default now()
);
