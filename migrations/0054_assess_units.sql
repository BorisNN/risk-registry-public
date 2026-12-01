-- Устойчивые подразделения и явная связь процесса или подпроцесса.
-- Участие пользователя (process_members) сюда не переносится.

create table if not exists org_units (
  id text primary key,
  name text not null,
  unique (name)
);

alter table employees add column if not exists unit_id text references org_units (id);

create table if not exists unit_links (
  id serial primary key,
  unit_id text not null references org_units (id),
  kind text not null check (kind in ('process', 'subprocess')),
  target_id text not null,
  relation text not null check (relation in ('primary', 'member')),
  created_by text not null default '',
  created_at timestamptz not null default now(),
  unique (unit_id, kind, target_id)
);

insert into org_units (id, name)
select 'OU-' || substr(md5(lower(btrim(name))), 1, 12), btrim(name)
from (
  select value as name from dictionaries where kind = 'unit' and btrim(value) <> ''
  union
  select unit from employees where btrim(unit) <> ''
  union
  select unit_name from process_units where btrim(unit_name) <> ''
  union
  select primary_unit from processes where btrim(primary_unit) <> ''
) names
on conflict (name) do nothing;

update employees e
set unit_id = u.id
from org_units u
where e.unit_id is null and btrim(e.unit) <> '' and lower(btrim(e.unit)) = lower(u.name);

insert into unit_links (unit_id, kind, target_id, relation, created_by)
select u.id, 'process', p.id, 'primary', 'migration'
from processes p
join org_units u on lower(u.name) = lower(btrim(p.primary_unit))
where btrim(p.primary_unit) <> ''
on conflict (unit_id, kind, target_id) do nothing;

insert into unit_links (unit_id, kind, target_id, relation, created_by)
select u.id, 'process', pu.process_id, 'member', 'migration'
from process_units pu
join org_units u on lower(u.name) = lower(btrim(pu.unit_name))
where btrim(pu.unit_name) <> ''
  and not exists (
    select 1 from processes p
    where p.id = pu.process_id and lower(btrim(p.primary_unit)) = lower(btrim(pu.unit_name))
  )
on conflict (unit_id, kind, target_id) do nothing;
