-- Даты оценок: текущая и предыдущая. Самооценка процесса, уровень риска, оценки контроля, статус инцидента у СУР.

alter table processes add column if not exists assessed_on text not null default '';
alter table processes add column if not exists prev_assessed_on text not null default '';

alter table risks add column if not exists level_assessed_on text not null default '';
alter table risks add column if not exists level_prev_assessed_on text not null default '';

alter table controls add column if not exists sur_assessed_on text not null default '';
alter table controls add column if not exists sur_prev_assessed_on text not null default '';
alter table controls add column if not exists audit_assessed_on text not null default '';
alter table controls add column if not exists audit_prev_assessed_on text not null default '';

alter table incidents add column if not exists sur_assessed_on text not null default '';
alter table incidents add column if not exists sur_prev_assessed_on text not null default '';
