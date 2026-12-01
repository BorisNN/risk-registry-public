-- A process's editable owner label cannot grant access to audit results.
create table if not exists process_audit_result_access (
  process_id text not null references processes (id) on delete cascade,
  user_id text not null references "user" (id) on delete cascade,
  primary key (process_id, user_id)
);
