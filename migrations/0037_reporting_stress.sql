create table stress_scenarios (
  id serial primary key,
  title text not null,
  scenario_type text not null check (scenario_type in ('ops','cyber','vendor','liquidity_ops','other')),
  assumptions text not null,
  impacted_processes text[] not null default '{}',
  impacted_tech_processes text[] not null default '{}',
  result_summary text not null default '',
  appetite_breach boolean,
  appetite_version_id int references risk_appetite_versions(id) on delete set null,
  conducted_on date,
  status text not null default 'draft' check (status in ('draft','completed')),
  author_id text not null,
  author_label text not null,
  updated_at timestamptz not null default now(),
  archived_at timestamptz
);

create table report_packs (
  id serial primary key,
  form_code text not null default '0420721' check (form_code = '0420721'),
  period_type text not null check (period_type in ('Q1','H1','9M','Y')),
  period_year int not null check (period_year between 2000 and 2100),
  as_of date not null,
  organization text not null,
  families text[] not null,
  force_full boolean not null default false,
  exclusions jsonb not null default '{}',
  baseline_id int references report_packs(id) on delete set null,
  snapshot jsonb not null,
  completeness jsonb not null,
  status text not null default 'draft' check (status in ('draft','ready','approved')),
  author_id text not null,
  author_label text not null,
  submitted_by text,
  review_note text not null default '',
  approved_by text,
  approved_label text,
  approved_at timestamptz,
  updated_at timestamptz not null default now()
);
create unique index report_pack_period_org on report_packs(period_year, period_type, lower(btrim(organization)));
