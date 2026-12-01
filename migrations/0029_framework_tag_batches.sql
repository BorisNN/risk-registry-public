create table if not exists framework_tag_batches (
  id serial primary key,
  created_by text not null,
  created_label text not null,
  created_at timestamptz not null default now(),
  kinds text[] not null default '{}',
  saved_count integer not null default 0,
  rolled_back_at timestamptz,
  rolled_back_label text not null default '',
  removed_count integer not null default 0
);

alter table framework_coverage add column if not exists tag_batch_id integer
  references framework_tag_batches (id) on delete set null;
create index if not exists framework_coverage_tag_batch on framework_coverage (tag_batch_id) where tag_batch_id is not null;
