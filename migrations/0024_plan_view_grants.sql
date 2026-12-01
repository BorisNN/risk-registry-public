-- Preserve explicit denials when plan visibility becomes a separate grant.
insert into role_grants (role, key, allowed)
select role, 'view.plan', false
from role_grants
where role in ('sur', 'sur_head', 'eio') and key = 'view.universe' and not allowed
on conflict (role, key) do nothing;
