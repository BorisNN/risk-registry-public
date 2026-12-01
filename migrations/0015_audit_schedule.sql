alter table audit_plans
  add column if not exists planned_start_on date,
  add column if not exists started_on date,
  add column if not exists is_unplanned boolean not null default false;
