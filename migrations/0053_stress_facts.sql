-- Снимок лимита и методики пишется только при утверждении протокола.
-- Недостаток ссылается на уже существующие записи и сам их не создаёт.
-- Зависимость процессов хранит идентификаторы, а не похожие названия.

alter table stress_protocols add column if not exists appetite_version_id int;
alter table stress_protocols add column if not exists appetite_label text not null default '';
alter table stress_protocols add column if not exists method_snapshot text not null default '';
alter table stress_protocols add column if not exists comparison_snapshot text not null default '';

create table if not exists stress_findings (
  id serial primary key,
  protocol_id int not null references stress_protocols(id) on delete cascade,
  note text not null,
  recommendation_id text references recommendations(id) on delete set null,
  plan_id int references continuity_plans(id) on delete set null,
  risk_id text references risks(id) on delete set null,
  document_id text references acceptance_documents(id) on delete set null,
  appetite_version_id int references risk_appetite_versions(id) on delete set null,
  process_id text references processes(id) on delete set null,
  system_id text references it_systems(id) on delete set null,
  review_note text not null default '',
  author_label text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);

create index if not exists stress_findings_protocol on stress_findings (protocol_id, id);

create table if not exists process_dependencies (
  process_id text not null references processes(id) on delete cascade,
  depends_on_id text not null references processes(id) on delete cascade,
  note text not null default '',
  confirmed_by text not null default '',
  author_label text not null default '',
  confirmed_at timestamptz not null default now(),
  primary key (process_id, depends_on_id),
  check (process_id <> depends_on_id)
);
