-- Один справочник сотрудников. Текстовые поля владельца не затираются, пока назначение не выбрано заново.

create table if not exists employees (
  id text primary key,
  name text not null,
  unit text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now()
);

insert into employees (id, name, unit)
select 'EMP-' || substr(md5(lower(btrim(name)) || '|' || lower(btrim(unit))), 1, 12), btrim(name), btrim(unit)
from (
  select value as name, ''::text as unit from dictionaries where kind = 'employee' and btrim(value) <> ''
  union
  select employee, unit from org_links where btrim(employee) <> ''
) s
on conflict (id) do nothing;

alter table processes add column if not exists owner_employee_id text references employees (id);
alter table subprocesses add column if not exists owner_employee_id text references employees (id);
alter table risks add column if not exists owner_employee_id text references employees (id);
alter table controls add column if not exists owner_employee_id text references employees (id);
alter table controls add column if not exists executor_employee_id text references employees (id);
alter table kris add column if not exists owner_employee_id text references employees (id);

update processes p set owner_employee_id = e.id
from employees e
where p.owner_employee_id is null and btrim(p.owner) <> '' and lower(btrim(p.owner)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.owner))) = 1;

update subprocesses p set owner_employee_id = e.id
from employees e
where p.owner_employee_id is null and btrim(p.owner) <> '' and lower(btrim(p.owner)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.owner))) = 1;

update risks p set owner_employee_id = e.id
from employees e
where p.owner_employee_id is null and btrim(p.owner) <> '' and lower(btrim(p.owner)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.owner))) = 1;

update controls p set owner_employee_id = e.id
from employees e
where p.owner_employee_id is null and btrim(p.owner) <> '' and lower(btrim(p.owner)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.owner))) = 1;

update controls p set executor_employee_id = e.id
from employees e
where p.executor_employee_id is null and btrim(p.executor) <> '' and lower(btrim(p.executor)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.executor))) = 1;

update kris p set owner_employee_id = e.id
from employees e
where p.owner_employee_id is null and btrim(p.owner) <> '' and lower(btrim(p.owner)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.owner))) = 1;
