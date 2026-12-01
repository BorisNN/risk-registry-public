alter table audit_plans
  add column due_on date,
  add column completed_on date,
  add column schedule_history jsonb not null default '[]',
  add constraint audit_plan_date_order check (due_on >= planned_start_on);

alter table audit_plan_items
  add column test_name text not null default '',
  add column included boolean not null default true,
  add column critical boolean not null default false,
  add column method text not null default '',
  add column score integer check (score between 0 and 2);

alter table recommendations
  add column risk_level text not null default '',
  add column followup_note text not null default '',
  add column verified_on date,
  add column test_id integer references audit_plan_items(id) on delete set null;
