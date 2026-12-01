-- NULL identifies rows saved before the exact perimeter was recorded.
alter table assess_rows add column if not exists perimeter_parent text;
alter table assess_work_rows add column if not exists perimeter_parent text;
