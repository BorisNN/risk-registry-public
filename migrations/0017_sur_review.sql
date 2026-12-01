-- Separate preparation and managerial approval; existing completed checks remain historical.
alter table audit_plans
  add column submitted_on timestamptz,
  add column submitted_by text not null default '',
  add column review_note text not null default '';
