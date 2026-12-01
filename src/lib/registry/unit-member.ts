import type { Sql } from "@/lib/db";

/** Участие подразделения. Не затирает primary, владельца и уже существующую связь. */
export async function linkUnitMembers(
  sql: Sql,
  input: {
    unitId: string;
    unitName: string;
    actorId: string;
    actorLabel: string;
    items: { kind: string; id: string }[];
  },
): Promise<{ kind: string; targetId: string }[]> {
  const items = input.items.filter((item) => (item.kind === "process" || item.kind === "subprocess") && item.id);
  if (!items.length || !input.unitId) return [];
  const payload = JSON.stringify(items.map((item) => ({ kind: item.kind, id: item.id })));
  const linked = await sql`
    insert into unit_links (unit_id, kind, target_id, relation, created_by)
    select ${input.unitId}, item.kind, item.id, 'member', ${input.actorId}
    from jsonb_to_recordset(${payload}::jsonb) as item(kind text, id text)
    left join processes p on item.kind = 'process' and p.id = item.id and p.archived_at is null
    left join subprocesses sub on item.kind = 'subprocess' and sub.id = item.id and sub.archived_at is null
    where p.id is not null or sub.id is not null
    on conflict (unit_id, kind, target_id) do nothing
    returning kind, target_id as "targetId"
  `;
  const processIds = items.filter((item) => item.kind === "process").map((item) => item.id);
  if (processIds.length && input.unitName) {
    await sql`
      insert into process_units (unit_name, process_id)
      select ${input.unitName}, p.id
      from processes p
      where p.archived_at is null
        and p.id in (select jsonb_array_elements_text(${JSON.stringify(processIds)}::jsonb))
      on conflict (unit_name, process_id) do nothing
    `;
    await sql`
      insert into dictionaries (kind, value) values ('unit', ${input.unitName})
      on conflict (kind, value) do nothing
    `;
  }
  const created = linked.flatMap((row) => {
    const kind = String(row.kind ?? "");
    const targetId = String((row as { targetId?: string; target_id?: string }).targetId ?? (row as { target_id?: string }).target_id ?? "");
    return kind && targetId ? [{ kind, targetId }] : [];
  });
  if (created.length) {
    await sql`
      insert into audit_events (entity, entity_id, action, summary, actor_id, actor_label)
      select l.kind, l.target_id, 'unit-link',
        'Подразделение «' || ${input.unitName} || '» участвует в «' || coalesce(p.name, s.name, l.target_id) || '». Владелец и основное ответственное подразделение не изменены.',
        ${input.actorId}, ${input.actorLabel}
      from jsonb_to_recordset(${JSON.stringify(created.map((row) => ({ kind: row.kind, target_id: row.targetId })))}::jsonb) as l(kind text, target_id text)
      left join processes p on l.kind = 'process' and p.id = l.target_id
      left join subprocesses s on l.kind = 'subprocess' and s.id = l.target_id
    `;
  }
  return created;
}
