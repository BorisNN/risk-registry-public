create table on_level_rulepacks (
  version text primary key,
  rules jsonb not null check (jsonb_typeof(rules) = 'array'),
  created_by text not null,
  verified_by text,
  verified_at timestamptz,
  created_at timestamptz not null default now()
);

create table on_level_caps (
  code text not null references tech_process_codes(code),
  appendix_row text not null,
  short_name text not null,
  standard_minutes integer check (standard_minutes >= 0),
  minimal_minutes integer check (minimal_minutes >= 0),
  pack_version text not null default '2026.11.06',
  primary key (pack_version, code),
  unique (pack_version, appendix_row)
);

insert into on_level_caps values
 ('ТПрОИС1','16.1','Доступ к ИС и реестр пользователей',360,720),
 ('ТПрОИС2','16.2','Выпуск ЦФА',1440,1440),
 ('ТПрОИС3','16.3','Обращение ЦФА и погашение записей',360,720),
 ('ТПрОИС4','16.4','Внесение записей оператором',120,240),
 ('ТПрОИС5','16.5','Записи об акциях непубличных обществ',1440,1440),
 ('ТПрОИС6','16.6','Взаимодействие с оператором обмена',360,720),
 ('ТПрОИС7','16.7','Сверка данных распределённого реестра',360,720),
 ('ТПрООЦФА1','17.1','Сделки с ЦФА',360,720),
 ('ТПрООЦФА2','17.2','Взаимодействие с оператором ИС',360,720);

create table on_level_determinations (
  id serial primary key,
  organization text not null,
  scope text not null,
  as_of date not null,
  pack_version text not null references on_level_rulepacks(version),
  input jsonb not null,
  snapshot jsonb not null,
  state text not null check (state in ('draft','needs_info','review','approved','superseded','scenario')),
  revision integer not null default 1,
  author_id text not null,
  author_label text not null,
  contributor_ids text[] not null default '{}',
  approved_by text,
  approved_label text,
  approved_at timestamptz,
  review_note text not null default '',
  updated_at timestamptz not null default now()
);
create index on_level_determination_scope on on_level_determinations (organization,scope,as_of desc) where state in ('approved','superseded');

create table on_level_calendars (
  version text primary key,
  year integer not null check (year between 2000 and 2100),
  working_days date[] not null,
  source text not null,
  created_by text not null,
  created_at timestamptz not null default now()
);

alter table on_thresholds add column level_determination_id integer references on_level_determinations(id);
alter table on_thresholds add column level_snapshot jsonb;

create table on_level_facts (
  process_id text primary key references processes(id) on delete cascade,
  author_id text not null,
  evidence jsonb not null,
  updated_at timestamptz not null default now()
);

create table on_level_config (
  id boolean primary key default true check (id),
  approver_role text not null default 'eio' check (approver_role in ('eio','sur_head')),
  allow_self_approval boolean not null default false
);
insert into on_level_config default values;

insert into on_level_rulepacks (version,rules,created_by,verified_by,verified_at) values
 ('2026.11.06', $rules$[
  {
    "id": "R-IB-OIS-STD",
    "sourceId": "757",
    "source": "https://cbr.ru/Queries/XsltBlock/File/105012/-1/2282",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "1.4.3, абз. 13–14",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-01-01",
    "effectiveTo": null
  },
  {
    "id": "R-IB-OIS-MIN",
    "sourceId": "757",
    "source": "https://cbr.ru/Queries/XsltBlock/File/105012/-1/2282",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "1.4.4",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-10-01",
    "effectiveTo": null
  },
  {
    "id": "R-IB-ANNUAL",
    "sourceId": "757",
    "source": "https://cbr.ru/Queries/XsltBlock/File/105012/-1/2282",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "1.4.1",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-10-01",
    "effectiveTo": null
  },
  {
    "id": "R-IB-COMBINE",
    "sourceId": "757",
    "source": "https://cbr.ru/Queries/XsltBlock/File/105012/-1/2282",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "4.2",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-10-01",
    "effectiveTo": null
  },
  {
    "id": "R-IB-COMPLIANCE",
    "sourceId": "757",
    "source": "https://cbr.ru/Queries/XsltBlock/File/105012/-1/2282",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "1.7",
    "legalStatus": "in_force",
    "effectiveFrom": "2023-07-01",
    "effectiveTo": null
  },
  {
    "id": "R-ON-OIS-FULL",
    "sourceId": "779",
    "source": "https://minjust.consultant.ru/documents/30846",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "1.2",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-10-01",
    "effectiveTo": null
  },
  {
    "id": "R-ON-LIGHT",
    "sourceId": "779",
    "source": "https://minjust.consultant.ru/documents/30846",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "1.16",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-10-01",
    "effectiveTo": null
  },
  {
    "id": "R-CAP-MIN-SAME-SCOPE",
    "sourceId": "779-APP",
    "source": "https://rags.ru/documents/dop_documents/14/gost_87299/0/poloz_10951.html",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "16.1–17.2",
    "legalStatus": "in_force",
    "effectiveFrom": "2022-10-01",
    "effectiveTo": null
  },
  {
    "id": "R-CD-APPLICANT-890",
    "sourceId": "890",
    "source": "https://www.consultant.ru/document/cons_doc_LAW_543110/eeb5679e3c5ccae487c71b3bcf35b0463a558df9/",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "2.1",
    "legalStatus": "in_force",
    "effectiveFrom": "2026-10-05",
    "effectiveTo": null
  },
  {
    "id": "R-REP-0420721",
    "sourceId": "7122",
    "source": "https://www.cbr.ru/Queries/XsltBlock/File/87500/-1/2587",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "0420721, п. 1",
    "legalStatus": "in_force",
    "effectiveFrom": "2026-01-01",
    "effectiveTo": null
  },
  {
    "id": "R-REP-0420722",
    "sourceId": "7122",
    "source": "https://www.cbr.ru/Queries/XsltBlock/File/87500/-1/2587",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "0420722, п. 1",
    "legalStatus": "in_force",
    "effectiveFrom": "2026-01-01",
    "effectiveTo": null
  },
  {
    "id": "R-ON-7221",
    "sourceId": "7221",
    "source": "https://www.cbr.ru/Queries/UniDbQuery/File/90134/7465",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "п. 1.3 779-П в редакции 7221-У",
    "legalStatus": "published_future",
    "effectiveFrom": "2027-01-01",
    "effectiveTo": null
  },
  {
    "id": "R-7219-SLOT",
    "sourceId": "7219",
    "source": "https://www.consultant.ru/document/cons_doc_LAW_526699/",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "пакет изменений 757-П",
    "legalStatus": "not_verified",
    "effectiveFrom": "2027-01-01",
    "effectiveTo": null
  },
  {
    "id": "R-CD-DRAFT",
    "sourceId": "757-DRAFT",
    "source": "https://www.garant.ru/products/ipo/prime/doc/414875002/",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "пп. 1.1.1–1.1.3 и п. 2 проекта",
    "legalStatus": "draft_project",
    "effectiveFrom": "2027-01-01",
    "effectiveTo": null
  },
  {
    "id": "R-ON-7MR",
    "sourceId": "7MR",
    "source": "https://legalacts.ru/doc/metodicheskie-rekomendatsii-po-upravleniiu-riskom-informatsionnoi-bezopasnosti-i-obespecheniiu/",
    "edition": "Срез RR-LVL 2026-11-06",
    "clause": "п. 3",
    "legalStatus": "recommendation",
    "effectiveFrom": "2024-03-21",
    "effectiveTo": null
  }
]$rules$::jsonb,'seed:RR-LVL','seed:RR-LVL','2026-11-06T00:00:00+03:00');

alter table on_level_caps add foreign key (pack_version) references on_level_rulepacks(version);

create table on_level_pyrus_tasks (
  determination_id integer not null references on_level_determinations(id) on delete cascade,
  process_id text not null references processes(id) on delete cascade,
  rule_id text not null,
  due date not null,
  state text not null check (state in ('sending','sent','retryable','uncertain')),
  task_id text,
  updated_at timestamptz not null default now(),
  primary key (determination_id,process_id,rule_id,due)
);
