-- Отдельно фиксируем исключения из состава года и границы частичных проверок.
alter table audit_programs add column if not exists scope_exclusions jsonb not null default '{}';
alter table audit_plan_lines add column if not exists partial_scope text not null default '';
alter table audit_plan_items add column if not exists partial_scope text not null default '';
