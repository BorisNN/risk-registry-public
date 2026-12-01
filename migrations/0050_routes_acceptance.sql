-- Общий маршрут участников и расширение одного реестра принятия.
-- Старые формы на карточке риска не становятся акцептами. Шаблон у уже выданных документов не переписывается.

alter table acceptance_documents add column if not exists link_kind text not null default 'https';
alter table acceptance_documents add column if not exists link_check text not null default 'not_checked';
alter table acceptance_documents add column if not exists link_check_note text not null default '';
alter table acceptance_documents add column if not exists external_state text not null default '';
alter table acceptance_documents add column if not exists owner_employee_id text;
alter table acceptance_documents add column if not exists reviewer_employee_id text;
alter table acceptance_documents add column if not exists indefinite boolean not null default false;
alter table acceptance_documents add column if not exists template_version_frozen integer not null default 0;
alter table acceptance_documents add column if not exists source_form_id text not null default '';
alter table acceptance_documents add column if not exists supersedes_id text;

do $$ begin
  alter table acceptance_documents
    add constraint acceptance_documents_supersedes_fk
    foreign key (supersedes_id) references acceptance_documents (id) on delete set null;
exception when duplicate_object then null;
end $$;

create unique index if not exists acceptance_documents_source_form
  on acceptance_documents (source_form_id) where source_form_id <> '';

alter table acceptance_document_risks add column if not exists accepted_level text not null default '';

alter table acceptance_review_tasks add column if not exists assignee_employee_id text not null default '';
alter table acceptance_review_tasks add column if not exists reason text not null default 'scheduled';
alter table acceptance_review_tasks add column if not exists source_key text not null default '';

create table if not exists acceptance_document_links (
  document_id text not null references acceptance_documents (id) on delete cascade,
  kind text not null,
  target_id text not null,
  primary key (document_id, kind, target_id)
);

create table if not exists acceptance_signers (
  id text primary key,
  document_id text not null references acceptance_documents (id) on delete cascade,
  name text not null,
  authority text not null default '',
  employee_id text not null default '',
  historical boolean not null default true
);

create table if not exists acceptance_review_signals (
  id text primary key,
  document_id text not null references acceptance_documents (id) on delete cascade,
  reason text not null,
  source_key text not null,
  created_at timestamptz not null default now(),
  unique (document_id, reason, source_key)
);

create table if not exists route_templates (
  id text primary key,
  subject_kind text not null,
  title text not null,
  version integer not null default 1,
  status text not null default 'active',
  author_label text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists route_template_stages (
  id text primary key,
  template_id text not null references route_templates (id) on delete cascade,
  position integer not null,
  title text not null,
  seat text not null,
  mode text not null default 'one',
  quorum integer not null default 1,
  mandatory boolean not null default true,
  parallel_group text not null default '',
  profile text not null default ''
);

create table if not exists route_cases (
  id text primary key,
  subject_kind text not null,
  subject_id text not null,
  template_id text references route_templates (id),
  template_version integer not null default 1,
  status text not null default 'running',
  version_key text not null default '',
  author_label text not null default '',
  created_by text not null default '',
  updated_by text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index if not exists route_cases_open
  on route_cases (subject_kind, subject_id)
  where status in ('running', 'returned');

create table if not exists route_participants (
  id text primary key,
  case_id text not null references route_cases (id) on delete cascade,
  stage_id text,
  position integer not null default 0,
  title text not null default '',
  seat text not null,
  mode text not null default 'one',
  quorum integer not null default 1,
  mandatory boolean not null default false,
  parallel_group text not null default '',
  profile text not null default '',
  employee_id text not null default '',
  label text not null default '',
  status text not null default 'waiting',
  decision text not null default '',
  comment text not null default '',
  due_on text not null default '',
  added_after_start boolean not null default false,
  decided_at timestamptz
);

create table if not exists route_events (
  id serial primary key,
  case_id text not null references route_cases (id) on delete cascade,
  action text not null,
  detail text not null default '',
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);

insert into route_templates (id, subject_kind, title, version, status, author_label, created_by) values
  ('RT-ACCEPT', 'acceptance', 'Принятие риска', 1, 'active', 'СУР', 'system'),
  ('RT-BIA', 'bia', 'Оценка влияния на бизнес', 1, 'active', 'СУР', 'system'),
  ('RT-CONT', 'continuity', 'План непрерывности', 1, 'active', 'СУР', 'system'),
  ('RT-STRESS', 'stress', 'Стресс-сценарий', 1, 'active', 'СУР', 'system')
on conflict (id) do nothing;

insert into route_template_stages (id, template_id, position, title, seat, mode, quorum, mandatory, parallel_group, profile) values
  ('RTS-A1', 'RT-ACCEPT', 1, 'Согласование', 'approver', 'one', 1, true, '', ''),
  ('RTS-A2', 'RT-ACCEPT', 2, 'Заключение ИТ', 'expert', 'one', 1, false, '', 'it'),
  ('RTS-A3', 'RT-ACCEPT', 3, 'Утверждение', 'final', 'one', 1, true, '', ''),
  ('RTS-B1', 'RT-BIA', 1, 'Согласование', 'approver', 'one', 1, true, '', ''),
  ('RTS-B2', 'RT-BIA', 2, 'Заключение ИТ', 'expert', 'one', 1, false, 'profile', 'it'),
  ('RTS-B3', 'RT-BIA', 2, 'Заключение ИБ', 'expert', 'one', 1, false, 'profile', 'is'),
  ('RTS-B4', 'RT-BIA', 3, 'Утверждение', 'final', 'one', 1, true, '', ''),
  ('RTS-C1', 'RT-CONT', 1, 'Согласование', 'approver', 'one', 1, true, '', ''),
  ('RTS-C2', 'RT-CONT', 2, 'Заключение ИТ', 'expert', 'one', 1, false, 'profile', 'it'),
  ('RTS-C3', 'RT-CONT', 2, 'Заключение ИБ', 'expert', 'one', 1, false, 'profile', 'is'),
  ('RTS-C4', 'RT-CONT', 3, 'Утверждение', 'final', 'one', 1, true, '', ''),
  ('RTS-S1', 'RT-STRESS', 1, 'Согласование', 'approver', 'one', 1, true, '', ''),
  ('RTS-S2', 'RT-STRESS', 2, 'Заключение ИТ', 'expert', 'one', 1, false, 'profile', 'it'),
  ('RTS-S3', 'RT-STRESS', 2, 'Заключение ИБ', 'expert', 'one', 1, false, 'profile', 'is'),
  ('RTS-S4', 'RT-STRESS', 3, 'Утверждение', 'final', 'one', 1, true, '', '')
on conflict (id) do nothing;
