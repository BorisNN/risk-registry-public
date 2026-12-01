-- Подпроцесс может лежать внутри другого подпроцесса. Пустая строка — сразу под процессом.
-- parent_id по-прежнему указывает корневой процесс, чтобы связь и каскад не терялись.
alter table subprocesses add column if not exists parent_sub_id text not null default '';

create index if not exists subprocesses_parent_sub_idx on subprocesses (parent_sub_id);
