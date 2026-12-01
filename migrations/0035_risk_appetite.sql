create table risk_appetite_versions (
  id serial primary key,
  title text not null,
  effective_from date not null,
  status text not null default 'draft' check (status in ('draft', 'pending', 'approved', 'archived')),
  notes text not null default '',
  version int not null unique,
  copied_from int references risk_appetite_versions(id) on delete set null,
  author_id text not null,
  author_label text not null,
  submitted_by text,
  reviewed_by text,
  approved_by text,
  approved_at timestamptz,
  review_note text not null default '',
  created_at timestamptz not null default now()
);
create index appetite_effective on risk_appetite_versions(effective_from desc, version desc) where status in ('approved', 'archived');

create table risk_appetite_limits (
  id serial primary key,
  version_id int not null references risk_appetite_versions(id) on delete cascade,
  scope text not null check (scope in ('risk_type', 'process', 'tech_process', 'kri')),
  target_id text not null,
  metric text not null check (metric in ('residual', 'kri', 'on_total', 'on_duration', 'on_degradation')),
  direction text not null check (direction in ('above', 'below')),
  signal_level numeric(20,6) not null,
  control_level numeric(20,6) not null,
  unit text not null,
  check ((direction = 'above' and signal_level < control_level) or (direction = 'below' and signal_level > control_level)),
  unique (version_id, scope, target_id, metric)
);

create table kri_facts (
  id serial primary key,
  kri_id text not null references kris(id) on delete cascade,
  measured_on date not null,
  value numeric(20,6) not null,
  unit text not null,
  comment text not null default '',
  author_id text not null,
  author_label text not null,
  created_at timestamptz not null default now()
);
create index kri_facts_latest on kri_facts(kri_id, measured_on desc, id desc);

create table appetite_plan_signals (
  id serial primary key,
  limit_id int not null references risk_appetite_limits(id) on delete restrict,
  subject_id text not null,
  subject_name text not null,
  kind text not null check (kind in ('appetite_signal', 'appetite_breach')),
  actual numeric(20,6) not null,
  observed_on date not null,
  is_current boolean not null default true,
  opened_at timestamptz not null default now(),
  ended_at timestamptz,
  closed_at timestamptz,
  closed_by text,
  close_note text not null default ''
);
create unique index appetite_signal_current on appetite_plan_signals(limit_id, subject_id) where is_current;
