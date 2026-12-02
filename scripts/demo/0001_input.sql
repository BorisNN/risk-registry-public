-- Install through scripts/demo/setup.mjs in the dedicated demo database.
do $$
begin
  if current_database() <> 'risk_registry_demo' then
    raise exception 'Demo input requires the risk_registry_demo database';
  end if;
end;
$$;

create schema if not exists demo_input;
revoke all on schema demo_input from public;
grant usage on schema demo_input to risk_registry_demo_app;

create table if not exists demo_input.quota (
  kind text primary key check (kind in ('process', 'risk', 'control', 'kri', 'incident')),
  used integer not null check (used between 1 and 50)
);
grant select on demo_input.quota to risk_registry_demo_app;

-- The shared app role can call this function and read counts. It has no direct
-- write privileges on registry tables or the quota table.
create or replace function demo_input.create_record(p_kind text, p_name text, p_description text)
returns text
language plpgsql
security definer
set search_path = pg_catalog, pg_temp
as $$
declare
  slot integer;
  record_id text;
  title text := btrim(coalesce(p_name, ''));
  details text := btrim(coalesce(p_description, ''));
begin
  if p_kind is null or p_kind not in ('process', 'risk', 'control', 'kri', 'incident')
     or char_length(title) not between 1 and 120 or char_length(details) > 1000
     or title ~ U&'^[[:space:]\FEFF\200B]*[-=+@＝＋＠－]'
     or details ~ U&'^[[:space:]\FEFF\200B]*[-=+@＝＋＠－]' then
    raise exception 'Invalid demo record' using errcode = '22023';
  end if;

  insert into demo_input.quota (kind, used) values (p_kind, 1)
  on conflict (kind) do update set used = demo_input.quota.used + 1
    where demo_input.quota.used < 50
  returning used into slot;

  if slot is null then
    return null;
  end if;

  record_id := 'DEMO-INPUT-' || upper(p_kind) || '-' || lpad(slot::text, 2, '0');
  case p_kind
    when 'process' then
      insert into public.processes (id, name, description, created_by, updated_by, author_label)
      values (record_id, title, details, 'demo-nfo', 'demo-nfo', 'Посетитель демо');
    when 'risk' then
      insert into public.risks (id, name, description, risk_type, created_by, updated_by, author_label)
      values (record_id, title, details, 'Операционный', 'demo-nfo', 'demo-nfo', 'Посетитель демо');
    when 'control' then
      insert into public.controls (id, name, description, created_by, updated_by, author_label)
      values (record_id, title, details, 'demo-nfo', 'demo-nfo', 'Посетитель демо');
    when 'kri' then
      insert into public.kris (id, name, metric, created_by, updated_by, author_label)
      values (record_id, title, details, 'demo-nfo', 'demo-nfo', 'Посетитель демо');
    when 'incident' then
      insert into public.incidents (id, name, description, happened_on, created_by, updated_by, author_label)
      values (record_id, title, details, current_date::text, 'demo-nfo', 'demo-nfo', 'Посетитель демо');
  end case;
  return record_id;
end;
$$;

revoke all on function demo_input.create_record(text, text, text) from public;
grant execute on function demo_input.create_record(text, text, text) to risk_registry_demo_app;
