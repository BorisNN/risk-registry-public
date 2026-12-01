-- Один контрагент для внешнего исполнителя, облачного поставщика и передачи риска.
-- Одинаковое имя с разными ИНН не сливается. Текст в старых полях остаётся.
-- Карточка внешнего исполнителя и облака не создаёт передачу риска.

create table if not exists counterparties (
  id text primary key,
  name text not null,
  inn text not null default '',
  name_key text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (name_key, inn)
);

create table if not exists contracts (
  id text primary key,
  counterparty_id text not null references counterparties (id),
  number text not null,
  number_key text not null,
  kind text not null default '',
  starts_on text not null default '',
  ends_on text not null default '',
  terms text not null default '',
  created_at timestamptz not null default now(),
  unique (counterparty_id, number_key)
);

alter table outsource add column if not exists counterparty_id text references counterparties (id);
alter table cloud_solutions add column if not exists counterparty_id text references counterparties (id);
alter table transfers add column if not exists counterparty_id text references counterparties (id);
alter table transfers add column if not exists contract_id text references contracts (id);

insert into counterparties (id, name, inn, name_key)
select 'CP-' || substr(md5(lower(btrim(name))), 1, 12), min(btrim(name)), coalesce(max(nullif(inn, '')), ''), lower(btrim(name))
from (
  select name, ''::text as inn from outsource where btrim(name) <> ''
  union all
  select counterparty, '' from transfers where btrim(counterparty) <> ''
  union all
  select provider_name, btrim(provider_inn_tin) from cloud_solutions where btrim(provider_name) <> ''
) s
group by lower(btrim(name))
having count(distinct nullif(inn, '')) <= 1
on conflict (id) do nothing;

update outsource o set counterparty_id = c.id
from counterparties c
where o.counterparty_id is null and lower(btrim(o.name)) = c.name_key
  and (select count(*) from counterparties x where x.name_key = c.name_key) = 1;

update transfers t set counterparty_id = c.id
from counterparties c
where t.counterparty_id is null and lower(btrim(t.counterparty)) = c.name_key
  and (select count(*) from counterparties x where x.name_key = c.name_key) = 1;

update cloud_solutions o set counterparty_id = c.id
from counterparties c
where o.counterparty_id is null and lower(btrim(o.provider_name)) = c.name_key
  and (c.inn = '' or c.inn = btrim(o.provider_inn_tin))
  and (select count(*) from counterparties x where x.name_key = c.name_key) = 1;

insert into contracts (id, counterparty_id, number, number_key, ends_on)
select 'CTR-' || substr(md5(t.counterparty_id || '|' || lower(btrim(t.contract))), 1, 12),
  t.counterparty_id, min(btrim(t.contract)), lower(btrim(t.contract)), coalesce(max(nullif(t.due_on, '')), '')
from transfers t
where t.counterparty_id is not null and btrim(t.contract) <> ''
group by t.counterparty_id, lower(btrim(t.contract))
on conflict (id) do nothing;

update transfers t set contract_id = c.id
from contracts c
where t.contract_id is null and t.counterparty_id = c.counterparty_id and lower(btrim(t.contract)) = c.number_key;
