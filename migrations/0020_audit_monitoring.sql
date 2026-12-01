-- Мониторинг рекомендаций, сигналы по инцидентам и оценка контрольной среды.

-- Рекомендации как мониторинги: ручная эскалация руководителю и дата последнего мониторинга.
alter table recommendations
  add column if not exists escalated_at timestamptz,
  add column if not exists escalated_by text not null default '',
  add column if not exists escalation_note text not null default '',
  add column if not exists monitored_at timestamptz;

-- Сигналы для обновления годового плана: рост инцидентов по процессу. Решение — за руководителем СУРиВК.
create table if not exists plan_signals (
  id bigserial primary key,
  program_id text not null references audit_programs (id) on delete cascade,
  process_id text not null,
  process_name text not null default '',
  audit_id text references audit_plans (id) on delete set null,
  in_plan boolean not null default true,
  severity text not null default 'Низкий' check (severity in ('Высокий', 'Средний', 'Низкий')),
  incident_count integer not null default 0,
  incident_ids jsonb not null default '[]',
  summary text not null default '',
  status text not null default 'new' check (status in ('new', 'accepted', 'rejected')),
  decision text not null default '' check (decision in ('', 'correction', 'unplanned', 'watch')),
  decision_note text not null default '',
  decided_by text not null default '',
  decided_label text not null default '',
  decided_at timestamptz,
  outcome_ref text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists plan_signals_open on plan_signals (program_id, process_id) where status = 'new';
create index if not exists plan_signals_program on plan_signals (program_id, status);

-- Оценка контрольной среды процесса по итогам проверки: фиксируется при согласовании результатов.
create table if not exists audit_scores (
  audit_id text not null references audit_plans (id) on delete cascade,
  process_id text not null,
  process_name text not null default '',
  score integer,
  scored integer not null default 0,
  tests integer not null default 0,
  critical_failure boolean not null default false,
  weights jsonb not null default '{}',
  computed_at timestamptz not null default now(),
  primary key (audit_id, process_id)
);
create index if not exists audit_scores_process on audit_scores (process_id, computed_at desc);

-- Время создания проверки: от него считаются «новые» инциденты по процессу. Старым проверкам — по журналу решений.
alter table audit_plans add column if not exists created_at timestamptz;
update audit_plans p set created_at = coalesce(
  (select min(d.created_at) from decision_log d where d.entity = 'plan' and d.entity_id = p.id), p.updated_at)
where p.created_at is null;
alter table audit_plans alter column created_at set default now();

-- Ключ запроса на создание проверки: повторное нажатие или повтор сети не создаёт вторую проверку.
alter table audit_plans add column if not exists request_key text;
create unique index if not exists audit_plans_request_key on audit_plans (created_by, request_key) where request_key is not null;

-- Оценки уже завершённых проверок по действующей формуле: 50 × средний балл (0, 1, 2) оценённых тестов.
insert into audit_scores (audit_id, process_id, process_name, score, scored, tests, critical_failure, weights, computed_at)
select p.id, t.process_id,
       coalesce((select max(n.process_name) from audit_plan_items n where n.plan_id = p.id and n.process_id = t.process_id), ''),
       case when count(*) filter (where t.checked = 'Проверен' and t.score is not null) > 0
         then round(50 * avg(t.score) filter (where t.checked = 'Проверен' and t.score is not null))::int end,
       count(*) filter (where t.checked = 'Проверен' and t.score is not null)::int,
       count(*)::int,
       bool_or(t.critical and t.checked = 'Проверен' and t.score = 2),
       '{"weights":{"0":0,"1":1,"2":2},"multiplier":50,"criticalScore":2}'::jsonb,
       coalesce(p.completed_on::timestamptz, now())
from audit_plans p
join audit_plan_items t on t.plan_id = p.id and t.included and (t.control_id <> '' or t.test_name <> '')
where p.completed_on is not null and p.archived_at is null
group by p.id, p.completed_on, t.process_id
on conflict (audit_id, process_id) do nothing;
