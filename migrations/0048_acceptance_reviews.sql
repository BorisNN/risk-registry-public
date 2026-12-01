-- Задача пересмотра документа принятия. Закрытие не продлевает срок принятия.

create table if not exists acceptance_review_tasks (
  id text primary key,
  document_id text not null references acceptance_documents (id),
  due_on text not null default '',
  status text not null default 'open',
  result text not null default '',
  decision_ref text not null default '',
  author_label text not null default '',
  created_by text not null default '',
  updated_by text not null default '',
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create unique index if not exists acceptance_review_open
  on acceptance_review_tasks (document_id)
  where status = 'open';
