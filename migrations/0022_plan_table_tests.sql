-- Область годового плана, тесты тематической проверки и состояния синхронизации рекомендаций.

alter table audit_plan_lines add column if not exists code text not null default '';

create table if not exists audit_program_scope (
  program_id text not null references audit_programs (id) on delete cascade,
  kind text not null check (kind in ('process', 'unit')),
  ref text not null,
  name text not null default '',
  created_at timestamptz not null default now(),
  primary key (program_id, kind, ref)
);

alter table audit_program_versions add column if not exists scope_snapshot jsonb;

alter table audit_plan_items add column if not exists objective text not null default '';
alter table audit_plan_items add column if not exists methods jsonb not null default '[]';
alter table audit_plan_items add column if not exists sources text not null default '';
alter table audit_plan_items add column if not exists sample text not null default '';
alter table audit_plan_items add column if not exists performer_id text not null default '';
alter table audit_plan_items add column if not exists performer_label text not null default '';
alter table audit_plan_items add column if not exists evidence text not null default '';
alter table audit_plan_items add column if not exists result_by text not null default '';
alter table audit_plan_items add column if not exists result_by_label text not null default '';
alter table audit_plan_items add column if not exists result_at timestamptz;

alter table pyrus_recommendation_sync add column if not exists applied_status text not null default '';
alter table pyrus_recommendation_sync add column if not exists status_checked_at timestamptz;

-- Номера строк по текущему порядку: 01_2026, 02_2026… Сначала действующие строки, затем исключённые.
update audit_plan_lines l set code = lpad(n.rn::text, 2, '0') || '_' || n.year
from (
  select l2.id, p.year,
         row_number() over (partition by l2.program_id order by (l2.archived_at is not null), l2.position, l2.id) as rn
  from audit_plan_lines l2 join audit_programs p on p.id = l2.program_id
) n
where n.id = l.id and l.code = '';

-- Номер строки в уже сохранённых версиях плана.
update audit_program_versions v set line_snapshot = (
  select coalesce(jsonb_agg(
    case when s ? 'code' then s
         else s || jsonb_build_object('code', coalesce((select l.code from audit_plan_lines l where l.id::text = s ->> 'id'), '')) end
    order by t.ord), '[]'::jsonb)
  from jsonb_array_elements(v.line_snapshot) with ordinality as t (s, ord)
)
where jsonb_typeof(v.line_snapshot) = 'array'
  and exists (select 1 from jsonb_array_elements(v.line_snapshot) s where not (s ? 'code'));

-- Набор на год для существующих планов: процессы и подразделения их действующих строк.
insert into audit_program_scope (program_id, kind, ref, name)
select x.program_id, x.kind, x.ref, max(x.name)
from (
  select l.program_id, 'process' as kind, s.process_id as ref, s.process_name as name
  from audit_plan_lines l join audit_plan_line_scope s on s.line_id = l.id and s.control_id = ''
  where l.archived_at is null
  union all
  select l.program_id, 'unit', u.value, u.value
  from audit_plan_lines l cross join lateral jsonb_array_elements_text(l.units) u
  where l.archived_at is null
) x
where not exists (select 1 from audit_program_scope e where e.program_id = x.program_id)
group by x.program_id, x.kind, x.ref
on conflict do nothing;

-- Набор на год в версиях: текущий набор плана.
update audit_program_versions v set scope_snapshot = coalesce((
  select jsonb_build_object(
    'units', coalesce((select jsonb_agg(s.ref order by s.ref) from audit_program_scope s where s.program_id = v.program_id and s.kind = 'unit'), '[]'::jsonb),
    'processes', coalesce((select jsonb_agg(jsonb_build_object('id', s.ref, 'name', s.name) order by s.name, s.ref)
      from audit_program_scope s where s.program_id = v.program_id and s.kind = 'process'), '[]'::jsonb))
), '{"units":[],"processes":[]}'::jsonb)
where v.scope_snapshot is null;

-- Контроли из области строк переходят в план тестирования связанных проверок, план тестирования которых ещё в черновике.
-- В утверждённые и начатые проверки ничего не добавляется: их состав тестов уже утверждён руководителем.
insert into audit_plan_items (plan_id, process_id, process_name, unit, residual, source, incident_count, reason, control_id, control_name, included)
select distinct on (a.id, s.process_id, s.control_id)
       a.id, s.process_id, head.process_name, head.unit, head.residual, head.source, head.incident_count,
       'Контроль из области строки годового плана', s.control_id, s.control_name, true
from audit_line_links k
join audit_plans a on a.id = k.audit_id and a.archived_at is null and a.status = 'Черновик'
join audit_plan_line_scope s on s.line_id = k.line_id and s.control_id <> '' and s.included
join audit_plan_items head on head.plan_id = a.id and head.process_id = s.process_id and head.control_id = '' and head.test_name = ''
where not exists (select 1 from audit_plan_items i where i.plan_id = a.id and i.process_id = s.process_id and i.control_id = s.control_id)
order by a.id, s.process_id, s.control_id, head.id;
