create table if not exists framework_measures (
  id serial primary key,
  framework_code text not null,
  clause_code text not null,
  title_ru text not null,
  description text not null default '',
  applicability_hint text not null default '',
  sort_order integer not null default 0,
  is_active boolean not null default true,
  unique (framework_code, clause_code)
);
