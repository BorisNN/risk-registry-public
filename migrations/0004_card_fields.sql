-- Дополнительные поля карточек из реестра рисков и контролей.
-- Для сохранения по-прежнему достаточно названия: все колонки необязательные.

alter table risks add column if not exists unit text not null default '';
alter table risks add column if not exists scope text not null default '';
alter table risks add column if not exists causes text not null default '';
alter table risks add column if not exists event_text text not null default '';
alter table risks add column if not exists consequences text not null default '';
alter table risks add column if not exists source text not null default '';
alter table risks add column if not exists basis text not null default '';
alter table risks add column if not exists next_review text not null default '';

alter table controls add column if not exists goal text not null default '';
alter table controls add column if not exists procedure_text text not null default '';
alter table controls add column if not exists coverage text not null default '';
alter table controls add column if not exists owner text not null default '';
alter table controls add column if not exists reviewer text not null default '';
alter table controls add column if not exists automation text not null default '';
alter table controls add column if not exists action_kind text not null default '';
alter table controls add column if not exists trigger_text text not null default '';
alter table controls add column if not exists exception_rule text not null default '';
alter table controls add column if not exists evidence text not null default '';
alter table controls add column if not exists evidence_place text not null default '';
alter table controls add column if not exists deviation_action text not null default '';
alter table controls add column if not exists impl_status text not null default '';
alter table controls add column if not exists basis text not null default '';

create table if not exists control_it_links (
  id serial primary key,
  control_id text not null references controls (id) on delete cascade,
  it_id text not null references it_systems (id) on delete cascade,
  unique (control_id, it_id)
);
