-- Результаты оценки контроля, отметки плана и рекомендации.

alter table controls add column if not exists sur_result text not null default '';
alter table controls add column if not exists audit_result text not null default '';

alter table audit_plan_items add column if not exists checked text not null default '';
alter table audit_plan_items add column if not exists result text not null default '';

alter table audit_plan_items add column if not exists control_id text not null default '';
alter table audit_plan_items add column if not exists control_name text not null default '';

insert into role_grants (role, key, allowed) values ('sur', 'view.refs', true)
on conflict (role, key) do update set allowed = true;

create table if not exists recommendations (
  id text primary key,
  title text not null,
  body text not null default '',
  owner text not null default '',
  due_on text not null default '',
  status text not null default 'Открыта',
  pyrus_ref text not null default '',
  author_label text not null default '',
  created_by text not null,
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);
