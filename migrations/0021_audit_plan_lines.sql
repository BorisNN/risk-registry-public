-- Строки годового плана проверок, область проверки и исторические версии.

create table if not exists audit_plan_lines (
  id bigserial primary key,
  program_id text not null references audit_programs (id) on delete cascade,
  name text not null,
  position integer not null default 0,
  start_month integer not null check (start_month between 1 and 12),
  end_month integer not null check (end_month between 1 and 12),
  kind text not null default 'planned' check (kind in ('planned', 'unplanned')),
  reason text not null default '',
  units jsonb not null default '[]',
  added_version integer not null default 1,
  signal_id bigint,
  source_audit_id text,
  created_by text not null default '',
  created_label text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_version integer,
  check (end_month >= start_month)
);
create index if not exists audit_plan_lines_program on audit_plan_lines (program_id, position) where archived_at is null;
create unique index if not exists audit_plan_lines_source on audit_plan_lines (source_audit_id) where source_audit_id is not null;

-- Область строки: процессы (control_id = '') и их контроли. Контроль можно исключить, не удаляя.
create table if not exists audit_plan_line_scope (
  line_id bigint not null references audit_plan_lines (id) on delete cascade,
  process_id text not null,
  process_name text not null default '',
  control_id text not null default '',
  control_name text not null default '',
  included boolean not null default true,
  primary key (line_id, process_id, control_id)
);

-- Связь тематических проверок со строками плана: многие ко многим.
create table if not exists audit_line_links (
  audit_id text not null references audit_plans (id) on delete cascade,
  line_id bigint not null references audit_plan_lines (id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (audit_id, line_id)
);
create index if not exists audit_line_links_line on audit_line_links (line_id);

-- Состав версии плана в виде строк. Прежний столбец snapshot (список проверок) сохраняется как был.
alter table audit_program_versions add column if not exists line_snapshot jsonb;
-- Сигнал может вести к строке плана.
alter table plan_signals add column if not exists line_id bigint;

-- Перенос: каждая проверка годового плана становится строкой с тем же названием, процессами и контролями.
insert into audit_plan_lines (program_id, name, position, start_month, end_month, kind, reason, units,
                              added_version, source_audit_id, created_by, created_label, created_at)
select a.program_id, a.name,
       row_number() over (partition by a.program_id order by a.planned_start_on nulls last, a.id)::int,
       coalesce(extract(month from a.planned_start_on)::int, 1),
       greatest(coalesce(extract(month from a.planned_start_on)::int, 1),
         case when a.due_on is null then coalesce(extract(month from a.planned_start_on)::int, 12)
              when extract(year from a.due_on) > coalesce(extract(year from a.planned_start_on), extract(year from a.due_on)) then 12
              else extract(month from a.due_on)::int end),
       coalesce(a.kind, 'planned'), coalesce(a.trigger_reason, ''), '[]'::jsonb,
       1, a.id, coalesce(a.created_by, ''), coalesce(a.author_label, ''), coalesce(a.created_at, now())
from audit_plans a
where a.program_id is not null and a.archived_at is null
  and not exists (select 1 from audit_line_links l where l.audit_id = a.id)
on conflict do nothing;

insert into audit_plan_line_scope (line_id, process_id, process_name, control_id, control_name, included)
select l.id, i.process_id, max(i.process_name), '', '', true
from audit_plan_lines l join audit_plan_items i on i.plan_id = l.source_audit_id
where l.source_audit_id is not null and i.process_id <> ''
group by l.id, i.process_id
on conflict do nothing;

insert into audit_plan_line_scope (line_id, process_id, process_name, control_id, control_name, included)
select l.id, i.process_id, max(i.process_name), i.control_id, max(i.control_name), bool_or(i.included)
from audit_plan_lines l join audit_plan_items i on i.plan_id = l.source_audit_id
where l.source_audit_id is not null and i.process_id <> '' and i.control_id <> ''
group by l.id, i.process_id, i.control_id
on conflict do nothing;

insert into audit_line_links (audit_id, line_id)
select l.source_audit_id, l.id from audit_plan_lines l
join audit_plans a on a.id = l.source_audit_id
where l.source_audit_id is not null
on conflict do nothing;

-- Состав уже поданных и утверждённых версий в виде строк: строки тех проверок, что были в версии.
update audit_program_versions v set line_snapshot = coalesce((
  select jsonb_agg(jsonb_build_object(
    'id', l.id, 'name', l.name, 'position', l.position, 'startMonth', l.start_month, 'endMonth', l.end_month,
    'kind', l.kind, 'reason', l.reason, 'units', l.units,
    'processes', coalesce((select jsonb_agg(jsonb_build_object(
        'id', p.process_id, 'name', p.process_name,
        'controls', coalesce((select jsonb_agg(jsonb_build_object('id', c.control_id, 'name', c.control_name, 'included', c.included)
          order by c.control_name, c.control_id)
          from audit_plan_line_scope c where c.line_id = l.id and c.process_id = p.process_id and c.control_id <> ''), '[]'::jsonb))
        order by p.process_name, p.process_id)
      from audit_plan_line_scope p where p.line_id = l.id and p.control_id = ''), '[]'::jsonb)
  ) order by l.position, l.id)
  from audit_plan_lines l
  where l.program_id = v.program_id and l.source_audit_id in (select s->>'id' from jsonb_array_elements(v.snapshot) s)
), '[]'::jsonb)
where v.line_snapshot is null and v.status <> 'Черновик' and jsonb_typeof(v.snapshot) = 'array';
