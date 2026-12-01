create table if not exists tech_process_codes (
  code text primary key,
  operator_family text not null check (operator_family in ('OIP','FP','OIS','OOCFA','CUSTOM')),
  title text not null,
  description text not null default '',
  is_active boolean not null default true,
  sort_order integer not null default 0
);
create table if not exists tech_segments (
  code text primary key,
  title_ru text not null,
  description text not null default ''
);

-- Working labels for the codes from the reporting instructions under 7122-U.
insert into tech_process_codes (code, operator_family, title, sort_order) values
  ('ТПрОИП1','OIP','Доступ к инвестиционной платформе',1),
  ('ТПрОИП2','OIP','Размещение инвестиционного предложения',2),
  ('ТПрОИП3','OIP','Инвестирование через займы',3),
  ('ТПрОИП4','OIP','Инвестирование в эмиссионные ценные бумаги',4),
  ('ТПрОИП5','OIP','Инвестирование в утилитарные цифровые права',5),
  ('ТПрОИП6','OIP','Инвестирование в цифровые финансовые активы',6),
  ('ТПрФП1','FP','Финансовые сделки на платформе',7),
  ('ТПрОИС1','OIS','Доступ к информационной системе и реестр пользователей',8),
  ('ТПрОИС2','OIS','Выпуск цифровых финансовых активов',9),
  ('ТПрОИС3','OIS','Обращение и погашение цифровых финансовых активов',10),
  ('ТПрОИС4','OIS','Внесение записей по части 2 статьи 6 закона № 259-ФЗ',11),
  ('ТПрОИС5','OIS','Учёт прав на акции непубличных обществ',12),
  ('ТПрОИС6','OIS','Взаимодействие с оператором обмена ЦФА',13),
  ('ТПрОИС7','OIS','Сверка информации в базах распределённого реестра',14),
  ('ТПрООЦФА1','OOCFA','Сделки с цифровыми финансовыми активами',15),
  ('ТПрООЦФА2','OOCFA','Взаимодействие с оператором информационной системы',16)
on conflict (code) do nothing;
insert into tech_segments (code, title_ru) values
  ('ИАА','Идентификация, аутентификация и авторизация'),
  ('ФПП','Подготовка, передача и приём электронных сообщений'),
  ('УП','Подтверждение права распоряжения имуществом'),
  ('ОУ','Проведение финансовых операций и учёт результатов'),
  ('ХИ','Хранение сообщений и сведений об операциях')
on conflict (code) do nothing;

alter table processes add column if not exists tech_process_code text references tech_process_codes(code);
alter table subprocesses add column if not exists tech_process_code text references tech_process_codes(code);
create index if not exists processes_tech_process_code on processes(tech_process_code);
create index if not exists subprocesses_tech_process_code on subprocesses(tech_process_code);

-- Recognize exact legacy codes while preserving custom legacy labels.
update processes p set tech_process_code = c.code from tech_process_codes c
where p.tech_process_code is null and p.is_tp = c.code;
update subprocesses p set tech_process_code = c.code from tech_process_codes c
where p.tech_process_code is null and p.is_tp = c.code;

create table if not exists it_tech_segments (
  it_id text not null references it_systems(id) on delete cascade,
  segment_code text not null references tech_segments(code),
  primary key (it_id, segment_code)
);

create table if not exists tech_process_profiles (
  code text primary key references tech_process_codes(code),
  description_override text not null default '',
  owner text not null default '',
  updated_at timestamptz not null default now()
);
create table if not exists tech_process_hours (
  code text not null references tech_process_codes(code),
  year integer not null check (year between 2000 and 2100),
  quarter integer not null check (quarter between 1 and 4),
  planned_operating_hours_next_period numeric(12,6) check (planned_operating_hours_next_period >= 0),
  confirmed_by text,
  confirmed_at timestamptz,
  primary key (code, year, quarter),
  check (confirmed_at is null or (confirmed_by is not null and planned_operating_hours_next_period is not null))
);
create index if not exists tech_process_hours_period on tech_process_hours(year, quarter);
