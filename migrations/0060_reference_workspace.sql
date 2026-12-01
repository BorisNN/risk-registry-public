alter table dictionaries
  add column ref_parent_id integer references dictionaries (id) on delete set null,
  add column ref_active boolean not null default true,
  add column ref_version integer not null default 1,
  add column ref_changed_at timestamptz not null default now(),
  add column ref_changed_by text;

update dictionaries child set ref_parent_id = parent.id
from dictionaries parent
where child.kind = 'risk_subtype' and parent.kind = 'risk_type'
  and strpos(child.value, '|') > 0 and split_part(child.value, '|', 1) = parent.value;

create function track_dictionary_revision() returns trigger language plpgsql as $$
begin
  if new.kind = 'risk_subtype' and strpos(new.value, '|') > 0 then
    select id into new.ref_parent_id from dictionaries
      where kind = 'risk_type' and value = split_part(new.value, '|', 1);
  elsif new.kind <> 'risk_subtype' then
    new.ref_parent_id := null;
  end if;
  if tg_op = 'UPDATE' then
    if new.value is distinct from old.value or new.ref_active is distinct from old.ref_active
      or new.ref_parent_id is distinct from old.ref_parent_id then
      new.ref_version := old.ref_version + 1;
      new.ref_changed_at := now();
    end if;
  end if;
  return new;
end;
$$;

create trigger dictionaries_revision before insert or update on dictionaries
  for each row execute function track_dictionary_revision();

create function attach_dictionary_children() returns trigger language plpgsql as $$
begin
  if new.kind = 'risk_type' then
    update dictionaries set ref_parent_id = new.id
      where kind = 'risk_subtype' and ref_parent_id is null
        and strpos(value, '|') > 0 and split_part(value, '|', 1) = new.value;
  end if;
  return new;
end;
$$;

create trigger dictionaries_attach_children after insert on dictionaries
  for each row execute function attach_dictionary_children();

create table reference_operations (
  id uuid primary key default gen_random_uuid(),
  actor_id text not null,
  origin text not null check (origin in ('table', 'xlsx')),
  created_at timestamptz not null default now(),
  changes jsonb not null
);
