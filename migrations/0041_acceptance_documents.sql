-- Отдельный документ принятия риска: номер, версия шаблона, файл и несколько рисков.
-- Не заменяет форму на карточке риска и не изображает внешние подписи акцептами системы.

create table if not exists acceptance_templates (
  id text primary key,
  title text not null,
  version integer not null,
  purpose text not null default '',
  introduced_on text not null default '',
  status text not null default 'active',
  owner_label text not null default '',
  created_at timestamptz not null default now()
);

insert into acceptance_templates (id, title, version, purpose, introduced_on, status, owner_label)
values ('TPL-ACCEPT-1', 'Форма принятия риска', 1, 'Решение о принятии одного или нескольких рисков', '2026-01-01', 'active', 'СУР')
on conflict (id) do nothing;

create table if not exists acceptance_documents (
  id text primary key,
  number text not null default '',
  version integer not null default 1,
  title text not null,
  origin text not null default 'external',
  template_id text references acceptance_templates (id),
  file_url text not null default '',
  decided_on text not null default '',
  registered_on text not null default '',
  valid_from text not null default '',
  valid_to text not null default '',
  review_on text not null default '',
  reviewer text not null default '',
  conditions text not null default '',
  justification text not null default '',
  registration_status text not null default 'draft',
  author_label text not null default '',
  created_by text not null,
  updated_by text not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists acceptance_document_risks (
  document_id text not null references acceptance_documents (id) on delete cascade,
  risk_id text not null references risks (id),
  conditions text not null default '',
  primary key (document_id, risk_id)
);

create table if not exists acceptance_document_events (
  id serial primary key,
  document_id text not null references acceptance_documents (id) on delete cascade,
  action text not null,
  detail text not null default '',
  actor_id text not null,
  actor_label text not null default '',
  created_at timestamptz not null default now()
);
