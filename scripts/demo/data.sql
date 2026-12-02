-- Данные вымышленной НФО. Загружать только в выделенную демо-базу.
insert into org_units (id, name) values
  ('DEMO-UNIT-OPS', 'Операционный отдел'),
  ('DEMO-UNIT-IT', 'Отдел ИТ'),
  ('DEMO-UNIT-RISK', 'Служба управления рисками')
on conflict do nothing;

insert into employees (id, name, email, title, unit, unit_id) values
  ('DEMO-EMP-OPS', 'Марина Лескова', 'operations@example.invalid', 'Руководитель отдела',
    'Операционный отдел', 'DEMO-UNIT-OPS'),
  ('DEMO-EMP-IT', 'Илья Ветров', 'it@example.invalid', 'Инженер', 'Отдел ИТ', 'DEMO-UNIT-IT'),
  ('DEMO-EMP-RISK', 'Анна Полевая', 'risk@example.invalid', 'Риск-аналитик',
    'Служба управления рисками', 'DEMO-UNIT-RISK')
on conflict (id) do nothing;

insert into processes (id, name, description, owner, owner_employee_id, primary_unit, direction,
                       created_by, updated_by, author_label) values
  ('DEMO-P-01', 'Обработка заявок клиентов', 'Приём заявки, проверка комплектности и решение.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный отдел', 'Клиентские операции',
    'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-P-02', 'Проведение и сверка платежей', 'Отправка платёжных поручений и сверка с выпиской.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный отдел', 'Клиентские операции',
    'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-P-03', 'Восстановление ИТ-сервисов', 'Резервное копирование и контроль восстановления.',
    'Илья Ветров', 'DEMO-EMP-IT', 'Отдел ИТ', 'Информационные Технологии',
    'demo-seed', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into unit_links (unit_id, kind, target_id, relation, created_by) values
  ('DEMO-UNIT-OPS', 'process', 'DEMO-P-01', 'primary', 'demo-seed'),
  ('DEMO-UNIT-OPS', 'process', 'DEMO-P-02', 'primary', 'demo-seed'),
  ('DEMO-UNIT-IT', 'process', 'DEMO-P-03', 'primary', 'demo-seed')
on conflict do nothing;

insert into subprocesses (id, parent_id, name, description, owner, owner_employee_id, created_by, updated_by)
values ('DEMO-SP-01', 'DEMO-P-02', 'Сверка выписки', 'Сопоставление выписки и журнала платежей.',
        'Марина Лескова', 'DEMO-EMP-OPS', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into risks (id, name, description, owner, owner_employee_id, risk_type, level_before,
                   level_after, created_by, updated_by, author_label) values
  ('DEMO-R-01', 'Пропуск обязательной проверки заявки', 'Решение принято по неполному комплекту данных.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный', 'Средний', 'Низкий', 'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-R-02', 'Повторная отправка платежа', 'Повторная обработка задания после задержки ответа.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный', 'Высокий', 'Средний', 'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-R-03', 'Превышение срока восстановления сервиса', 'Повреждение резервной копии продлевает простой.',
    'Илья Ветров', 'DEMO-EMP-IT', 'Операционный', 'Высокий', 'Средний', 'demo-seed', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into risk_links (risk_id, process_id, subprocess_id) values
  ('DEMO-R-01', 'DEMO-P-01', ''), ('DEMO-R-02', 'DEMO-P-02', 'DEMO-SP-01'),
  ('DEMO-R-03', 'DEMO-P-03', '')
on conflict do nothing;

insert into controls (id, name, description, frequency, owner, owner_employee_id, source, created_by, updated_by)
values
  ('DEMO-C-01', 'Проверка комплектности заявки', 'Система проверяет обязательные поля перед передачей в работу.',
    'При каждой операции', 'Марина Лескова', 'DEMO-EMP-OPS', 'Журнал заявок', 'demo-seed', 'demo-seed'),
  ('DEMO-C-02', 'Сверка платежей с выпиской', 'Расхождения попадают в список для проверки ответственным.',
    'Ежедневно', 'Марина Лескова', 'DEMO-EMP-OPS', 'Журнал сверки', 'demo-seed', 'demo-seed'),
  ('DEMO-C-03', 'Тест восстановления резервной копии', 'ИТ фиксирует время и результат тестового восстановления.',
    'Ежемесячно', 'Илья Ветров', 'DEMO-EMP-IT', 'Протокол восстановления', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into control_links (control_id, risk_id) values
  ('DEMO-C-01', 'DEMO-R-01'), ('DEMO-C-02', 'DEMO-R-02'), ('DEMO-C-03', 'DEMO-R-03')
on conflict do nothing;

insert into control_process_links (control_id, process_id, subprocess_id, created_by) values
  ('DEMO-C-01', 'DEMO-P-01', '', 'demo-seed'), ('DEMO-C-02', 'DEMO-P-02', 'DEMO-SP-01', 'demo-seed'),
  ('DEMO-C-03', 'DEMO-P-03', '', 'demo-seed')
on conflict do nothing;

insert into it_systems (id, name, description, owner, created_by, updated_by) values
  ('DEMO-IT-01', 'Клиентский кабинет', 'Сервис регистрации и обработки заявок.', 'Илья Ветров', 'demo-seed', 'demo-seed'),
  ('DEMO-IT-02', 'Платёжный модуль', 'Контур подготовки платежей и сверки выписки.', 'Илья Ветров', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into it_links (it_id, process_id) values
  ('DEMO-IT-01', 'DEMO-P-01'), ('DEMO-IT-02', 'DEMO-P-02'), ('DEMO-IT-02', 'DEMO-P-03')
on conflict do nothing;

insert into kris (id, name, metric, frequency, owner, owner_employee_id, source, created_by, updated_by)
values ('DEMO-KRI-01', 'Платежи с расхождениями', 'Количество расхождений за неделю',
        'Еженедельно', 'Анна Полевая', 'DEMO-EMP-RISK', 'Журнал сверки', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into kri_links (kri_id, risk_id) values ('DEMO-KRI-01', 'DEMO-R-02') on conflict do nothing;

insert into incidents (id, name, happened_on, description, risk_id, impact, unit, created_by, updated_by)
values ('DEMO-INC-01', 'Дублирование задания на оплату', '2026-11-24',
        'Сверка выявила повторное задание. Дубликат отменён до списания.',
        'DEMO-R-02', 'Задержка сверки на 30 минут. Потерь нет.', 'Операционный отдел', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into incident_links (incident_id, kind, target_id, created_by) values
  ('DEMO-INC-01', 'process', 'DEMO-P-02', 'demo-seed'),
  ('DEMO-INC-01', 'control', 'DEMO-C-02', 'demo-seed')
on conflict do nothing;

insert into audit_programs (id, year, title, created_by, author_label)
values ('DEMO-PROGRAM-01', 2026, 'Годовой план проверок НФО', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into audit_plans (id, name, period, program_id, created_by, author_label)
values ('DEMO-AUDIT-01', 'Проверка сверки платежей', 'IV квартал 2026', 'DEMO-PROGRAM-01', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into audit_plan_lines (program_id, name, position, start_month, end_month, source_audit_id, created_by)
values ('DEMO-PROGRAM-01', 'Проверка сверки платежей', 1, 11, 12, 'DEMO-AUDIT-01', 'demo-seed')
on conflict do nothing;

insert into audit_plan_line_scope (line_id, process_id, process_name, control_id, control_name)
select id, 'DEMO-P-02', 'Проведение и сверка платежей', scope.control_id, scope.control_name
from audit_plan_lines
cross join (values ('', ''), ('DEMO-C-02', 'Сверка платежей с выпиской')) as scope(control_id, control_name)
where source_audit_id = 'DEMO-AUDIT-01'
on conflict do nothing;

insert into audit_line_links (audit_id, line_id)
select 'DEMO-AUDIT-01', id from audit_plan_lines where source_audit_id = 'DEMO-AUDIT-01'
on conflict do nothing;

insert into recommendations (id, title, body, owner, owner_employee_id, due_on, process_id, risk_id,
                             audit_id, created_by, author_label)
values ('DEMO-REC-01', 'Блокировать дублирующие задания на оплату',
        'Проверять уникальный ключ задания до передачи в платёжный модуль.',
        'Марина Лескова', 'DEMO-EMP-OPS', '2026-12-15', 'DEMO-P-02', 'DEMO-R-02',
        'DEMO-AUDIT-01', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

-- Дополнительные сценарии: инцидент подрядчика и устранение недостатка по итогам проверки.
insert into processes (id, name, description, owner, owner_employee_id, primary_unit, direction,
                       created_by, updated_by, author_label) values
  ('DEMO-P-04', 'Сопровождение договоров', 'Изменение условий, сверка графиков и уведомление клиентов.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный отдел', 'Клиентские операции',
    'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-P-05', 'Контроль внешних поставщиков', 'Мониторинг доступности услуг и соблюдения SLA.',
    'Илья Ветров', 'DEMO-EMP-IT', 'Отдел ИТ', 'Информационные Технологии',
    'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-P-06', 'Рассмотрение обращений', 'Регистрация, классификация и контроль сроков ответа.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный отдел', 'Клиентские операции',
    'demo-seed', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into unit_links (unit_id, kind, target_id, relation, created_by) values
  ('DEMO-UNIT-OPS', 'process', 'DEMO-P-04', 'primary', 'demo-seed'),
  ('DEMO-UNIT-IT', 'process', 'DEMO-P-05', 'primary', 'demo-seed'),
  ('DEMO-UNIT-OPS', 'process', 'DEMO-P-06', 'primary', 'demo-seed')
on conflict do nothing;

insert into risks (id, name, description, owner, owner_employee_id, risk_type, level_before,
                   level_after, created_by, updated_by, author_label) values
  ('DEMO-R-04', 'Ошибочный график после изменения договора',
    'Изменённые даты платежей могут разойтись с графиком, отправленным клиенту.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный', 'Средний', 'Низкий', 'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-R-05', 'Недоступность канала уведомлений',
    'Задержка у поставщика приводит к накоплению очереди уведомлений.',
    'Илья Ветров', 'DEMO-EMP-IT', 'Операционный', 'Высокий', 'Средний', 'demo-seed', 'demo-seed', 'Демо НФО'),
  ('DEMO-R-06', 'Просрочка ответа на обращение',
    'Обращение остаётся в очереди без ответственного после перевода в другое подразделение.',
    'Марина Лескова', 'DEMO-EMP-OPS', 'Операционный', 'Высокий', 'Средний', 'demo-seed', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into risk_links (risk_id, process_id) values
  ('DEMO-R-04', 'DEMO-P-04'), ('DEMO-R-05', 'DEMO-P-05'), ('DEMO-R-06', 'DEMO-P-06')
on conflict do nothing;

insert into controls (id, name, description, frequency, owner, owner_employee_id, source, created_by, updated_by)
values
  ('DEMO-C-04', 'Сверка двух версий графика', 'Сотрудник сверяет даты и суммы перед отправкой уведомления.',
    'При каждой операции', 'Марина Лескова', 'DEMO-EMP-OPS', 'Лист проверки договора', 'demo-seed', 'demo-seed'),
  ('DEMO-C-05', 'Контроль очереди уведомлений', 'Сервис мониторинга фиксирует рост очереди и задержки.',
    'Ежедневно', 'Илья Ветров', 'DEMO-EMP-IT', 'Журнал доставки', 'demo-seed', 'demo-seed'),
  ('DEMO-C-06', 'Проверка сроков по обращениям', 'Руководитель проверяет обращения, срок которых истекает через два дня.',
    'Ежедневно', 'Марина Лескова', 'DEMO-EMP-OPS', 'Реестр обращений', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into control_links (control_id, risk_id) values
  ('DEMO-C-04', 'DEMO-R-04'), ('DEMO-C-05', 'DEMO-R-05'), ('DEMO-C-06', 'DEMO-R-06')
on conflict do nothing;

insert into control_process_links (control_id, process_id, created_by) values
  ('DEMO-C-04', 'DEMO-P-04', 'demo-seed'), ('DEMO-C-05', 'DEMO-P-05', 'demo-seed'),
  ('DEMO-C-06', 'DEMO-P-06', 'demo-seed')
on conflict do nothing;

insert into outsource (id, name, description, owner, created_by, updated_by) values
  ('DEMO-OS-01', 'Сервис доставки уведомлений', 'Вымышленный подрядчик отправляет уведомления клиентам.',
    'Илья Ветров', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into os_links (os_id, process_id) values ('DEMO-OS-01', 'DEMO-P-05') on conflict do nothing;

insert into kris (id, name, metric, frequency, owner, owner_employee_id, source, created_by, updated_by)
values
  ('DEMO-KRI-02', 'Задержка доставки уведомлений', 'Доля уведомлений, доставленных позже 15 минут',
    'Ежедневно', 'Илья Ветров', 'DEMO-EMP-IT', 'Журнал доставки', 'demo-seed', 'demo-seed'),
  ('DEMO-KRI-03', 'Просроченные обращения', 'Количество обращений с истекшим сроком ответа',
    'Еженедельно', 'Анна Полевая', 'DEMO-EMP-RISK', 'Реестр обращений', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into kri_links (kri_id, risk_id) values
  ('DEMO-KRI-02', 'DEMO-R-05'), ('DEMO-KRI-03', 'DEMO-R-06')
on conflict do nothing;

insert into incidents (id, name, happened_on, description, risk_id, impact, unit, created_by, updated_by)
values
  ('DEMO-INC-02', 'Задержка рассылки уведомлений', '2026-11-26',
    'Очередь уведомлений выросла после сбоя у поставщика. После восстановления очередь обработана.',
    'DEMO-R-05', '42 уведомления отправлены с задержкой до 50 минут.', 'Отдел ИТ', 'demo-seed', 'demo-seed'),
  ('DEMO-INC-03', 'Обращение осталось без исполнителя', '2026-11-27',
    'При переводе обращения в другую очередь система сняла назначение. Ответственного нашли на следующий день.',
    'DEMO-R-06', 'Ответ отправлен на один рабочий день позже срока.', 'Операционный отдел', 'demo-seed', 'demo-seed')
on conflict (id) do nothing;

insert into incident_links (incident_id, kind, target_id, created_by) values
  ('DEMO-INC-02', 'process', 'DEMO-P-05', 'demo-seed'),
  ('DEMO-INC-02', 'os', 'DEMO-OS-01', 'demo-seed'),
  ('DEMO-INC-03', 'process', 'DEMO-P-06', 'demo-seed'),
  ('DEMO-INC-03', 'control', 'DEMO-C-06', 'demo-seed')
on conflict do nothing;

insert into audit_plans (id, name, period, program_id, created_by, author_label)
values ('DEMO-AUDIT-02', 'Проверка обработки обращений', 'IV квартал 2026', 'DEMO-PROGRAM-01', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;

insert into audit_plan_lines (program_id, name, position, start_month, end_month, source_audit_id, created_by)
values ('DEMO-PROGRAM-01', 'Проверка обработки обращений', 2, 11, 12, 'DEMO-AUDIT-02', 'demo-seed')
on conflict do nothing;

insert into audit_plan_line_scope (line_id, process_id, process_name, control_id, control_name)
select id, 'DEMO-P-06', 'Рассмотрение обращений', scope.control_id, scope.control_name
from audit_plan_lines
cross join (values ('', ''), ('DEMO-C-06', 'Проверка сроков по обращениям')) as scope(control_id, control_name)
where source_audit_id = 'DEMO-AUDIT-02'
on conflict do nothing;

insert into audit_line_links (audit_id, line_id)
select 'DEMO-AUDIT-02', id from audit_plan_lines where source_audit_id = 'DEMO-AUDIT-02'
on conflict do nothing;

insert into recommendations (id, title, body, owner, owner_employee_id, due_on, process_id, risk_id,
                             audit_id, created_by, author_label)
values ('DEMO-REC-02', 'Сохранять ответственного при переводе обращения',
        'На переводе передавать ответственность новому подразделению и уведомлять его руководителя.',
        'Марина Лескова', 'DEMO-EMP-OPS', '2026-12-18', 'DEMO-P-06', 'DEMO-R-06',
        'DEMO-AUDIT-02', 'demo-seed', 'Демо НФО')
on conflict (id) do nothing;
