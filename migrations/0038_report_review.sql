alter table report_packs add column computed_snapshot jsonb;
alter table report_packs add column computed_completeness jsonb;
alter table report_packs add column confirmation_snapshot jsonb;

create table report_pack_overrides (
  pack_id int not null references report_packs(id) on delete cascade,
  section text not null check (section in ('1','2','3','4','5','6')),
  row_key text not null,
  column_key text not null,
  value jsonb not null check (jsonb_typeof(value) in ('number','string','null')),
  reason text not null,
  author_id text not null,
  author_label text not null,
  updated_at timestamptz not null default now(),
  primary key (pack_id, section, row_key, column_key)
);

create table report_pack_row_confirms (
  pack_id int not null references report_packs(id) on delete cascade,
  row_key text not null,
  tech_process_code text,
  entity_ref text,
  fingerprint text not null,
  confirmed_by text not null,
  confirmed_label text not null,
  confirmed_at timestamptz not null default now(),
  note text not null default '',
  primary key (pack_id, row_key)
);
