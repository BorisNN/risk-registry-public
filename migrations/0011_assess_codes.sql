-- Срок самооценки, свой код связи в шаблоне, типология рисков, процесс у рекомендации.

create table if not exists app_settings (
  key text primary key,
  value text not null default ''
);

alter table processes add column if not exists ref_code text not null default '';
alter table subprocesses add column if not exists ref_code text not null default '';
alter table risks add column if not exists ref_code text not null default '';
alter table controls add column if not exists ref_code text not null default '';
alter table kris add column if not exists ref_code text not null default '';
alter table it_systems add column if not exists ref_code text not null default '';
alter table outsource add column if not exists ref_code text not null default '';
alter table ai_uses add column if not exists ref_code text not null default '';
alter table recommendations add column if not exists ref_code text not null default '';
alter table recommendations add column if not exists process_id text not null default '';
alter table recommendations add column if not exists risk_id text not null default '';

insert into dictionaries (kind, value) values
  ('risk_type', 'Кредитный'),
  ('risk_type', 'Рыночный'),
  ('risk_type', 'Процентный риск банковского портфеля'),
  ('risk_type', 'Риск ликвидности'),
  ('risk_type', 'Риск концентрации'),
  ('risk_type', 'Операционный'),
  ('risk_type', 'Регуляторный (комплаенс-риск)'),
  ('risk_type', 'Стратегический'),
  ('risk_type', 'Репутационный (риск потери деловой репутации)'),
  ('risk_subtype', 'Операционный|Риск информационной безопасности'),
  ('risk_subtype', 'Операционный|Риск информационных систем'),
  ('risk_subtype', 'Операционный|Правовой'),
  ('risk_subtype', 'Операционный|Риск ошибок в управлении проектами'),
  ('risk_subtype', 'Операционный|Риск ошибок в управленческих процессах'),
  ('risk_subtype', 'Операционный|Риск ошибок в процессах внутреннего контроля'),
  ('risk_subtype', 'Операционный|Модельный'),
  ('risk_subtype', 'Операционный|Поведенческий'),
  ('risk_subtype', 'Операционный|Риск ошибок в управлении персоналом'),
  ('risk_subtype', 'Операционный|Операционный риск платёжной системы'),
  ('risk_subtype', 'Операционный|Риск нарушения непрерывности деятельности'),
  ('risk_subtype', 'Операционный|Риск аутсорсинга')
on conflict (kind, value) do nothing;
