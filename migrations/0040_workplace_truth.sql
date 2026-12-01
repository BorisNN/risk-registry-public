-- Основное ответственное подразделение не выводится из порядка списка участников.
alter table processes add column if not exists primary_unit text not null default '';

-- Участие без смены владельца. Владелец остаётся в processes.owner / subprocesses.owner.
create table if not exists process_members (
  kind text not null,
  target_id text not null,
  user_id text not null,
  user_label text not null default '',
  member_role text not null default 'participant',
  created_at timestamptz not null default now(),
  primary key (kind, target_id, user_id, member_role)
);
