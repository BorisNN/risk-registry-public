-- Ответственный рекомендации и ответственный за мероприятия инцидента ссылаются на тот же справочник.
-- Неоднозначное имя не угадывается: текст остаётся, идентификатор пустой.

alter table recommendations add column if not exists owner_employee_id text references employees (id);
alter table incidents add column if not exists assignee_employee_id text references employees (id);

update recommendations p set owner_employee_id = e.id
from employees e
where p.owner_employee_id is null and btrim(p.owner) <> '' and lower(btrim(p.owner)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.owner))) = 1;

update incidents p set assignee_employee_id = e.id
from employees e
where p.assignee_employee_id is null and btrim(p.assignee) <> '' and lower(btrim(p.assignee)) = lower(e.name)
  and (select count(*) from employees x where lower(x.name) = lower(btrim(p.assignee))) = 1;
