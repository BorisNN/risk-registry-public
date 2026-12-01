-- Подтверждённые грамматические эквиваленты периодичности.
-- «По событию», «по запросу» и «по заявке» не объединяются.
-- Уже записанные значения и журнал решений не переписываются.

create table if not exists dict_aliases (
  kind text not null,
  alias text not null,
  canonical text not null,
  primary key (kind, alias)
);

insert into dict_aliases (kind, alias, canonical) values
  ('frequency', 'Ежедневный', 'Ежедневно'),
  ('frequency', 'Ежеквартальный', 'Ежеквартально'),
  ('frequency', 'Ежемесячный', 'Ежемесячно'),
  ('frequency', 'Еженедельный', 'Еженедельно'),
  ('frequency', 'Ежегодный', 'Ежегодно')
on conflict (kind, alias) do nothing;

insert into dictionaries (kind, value)
select kind, canonical from dict_aliases
on conflict (kind, value) do nothing;
