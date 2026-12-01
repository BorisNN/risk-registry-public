-- Дополнительные коды ТПр не заменяют processes.tech_process_code: это по-прежнему основной код.
create table if not exists process_tech_codes (
  process_id text not null references processes(id) on delete cascade,
  code text not null references tech_process_codes(code),
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (process_id, code)
);

create unique index if not exists process_tech_codes_one_primary
  on process_tech_codes (process_id) where is_primary;

create index if not exists process_tech_codes_code_idx on process_tech_codes (code);

insert into process_tech_codes (process_id, code, is_primary)
select p.id, p.tech_process_code, true
from processes p
join tech_process_codes c on c.code = p.tech_process_code
where p.tech_process_code is not null
on conflict (process_id, code) do update set is_primary = true;
