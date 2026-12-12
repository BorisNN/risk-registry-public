-- RR-152: значения до и после изменения для событий прав, ключей API и входа.
alter table audit_events add column if not exists before_value jsonb;
alter table audit_events add column if not exists after_value jsonb;
create index if not exists audit_events_access_idx on audit_events (entity, entity_id, created_at desc);
