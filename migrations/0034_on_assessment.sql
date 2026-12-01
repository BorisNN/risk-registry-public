create table bia_assessments (
  id serial primary key,
  process_id text not null references processes(id) on delete cascade,
  tech_process_code text not null references tech_process_codes(code),
  version int not null,
  criticality text not null check (criticality in ('low', 'med', 'high', 'critical')),
  dependencies jsonb not null default '[]'::jsonb,
  mtpd_minutes int not null check (mtpd_minutes > 0),
  rto_minutes int not null check (rto_minutes > 0 and rto_minutes <= mtpd_minutes),
  rpo_minutes int not null check (rpo_minutes >= 0),
  max_degradation_share numeric(7,6) not null check (max_degradation_share between 0 and 1),
  notes text not null default '',
  assessed_on date not null,
  status text not null default 'draft' check (status in ('draft', 'pending_sur', 'challenge', 'pending_eio', 'approved')),
  author_owner_id text not null,
  challenged_by_sur text,
  review_comment text not null default '',
  approved_by text,
  approved_at timestamptz,
  unique (process_id, version)
);
create unique index bia_work_in_progress on bia_assessments(process_id) where status <> 'approved';
create index bia_approved_by_code on bia_assessments(tech_process_code, process_id, version desc) where status = 'approved';

create table on_thresholds (
  id serial primary key,
  tech_process_code text not null references tech_process_codes(code),
  version int not null,
  period_from date not null,
  allowed_downtime_minutes int not null check (allowed_downtime_minutes >= 0),
  allowed_degradation_share numeric(7,6) not null check (allowed_degradation_share between 0 and 1),
  allowed_total_downtime_minutes_12m int not null check (allowed_total_downtime_minutes_12m >= allowed_downtime_minutes),
  override_reason text not null default '',
  submission_note text not null default '',
  status text not null default 'draft' check (status in ('draft', 'owner_review', 'pending_eio', 'approved')),
  drafted_by_sur text not null,
  approved_by_eio text,
  approved_at timestamptz,
  unique (tech_process_code, version)
);
create unique index on_thresholds_work_in_progress on on_thresholds(tech_process_code) where status <> 'approved';
create index on_thresholds_effective on on_thresholds(tech_process_code, period_from desc, version desc) where status = 'approved';

create table on_threshold_reviews (
  threshold_id int not null references on_thresholds(id) on delete cascade,
  owner_id text not null,
  owner_label text not null,
  status text not null check (status in ('realistic', 'unrealistic')),
  comment text not null default '',
  updated_at timestamptz not null default now(),
  primary key (threshold_id, owner_id)
);
