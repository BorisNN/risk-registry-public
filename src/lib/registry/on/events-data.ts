import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { EVENT_KINDS, moscowLocal, type EventTargetOption, type SavedEvent, type ValidEvent } from "./events.ts";
import { syncIncidentCard } from "../template-profile.ts";

const EVENT_TARGET_SCOPE = `with scopes as (
      select 'process' as kind, p.id, p.name, p.id as process_id, p.tech_process_code as code, coalesce(p.on_event_owner_id, p.created_by) as reporter
        from processes p where p.archived_at is null
      union all
      select 'subprocess', s.id, p.name || ' / ' || s.name, p.id, coalesce(s.tech_process_code, p.tech_process_code), coalesce(s.on_event_owner_id, s.created_by)
        from subprocesses s join processes p on p.id = s.parent_id and p.archived_at is null
        where s.archived_at is null and ($1::text is null or s.tech_process_code is not null
          or s.on_event_owner_id is not null or coalesce(p.on_event_owner_id, p.created_by) = $1)
    )`;

export function eventTargets(sql: Sql, ownerId: string | null): Promise<EventTargetOption[]> {
  return sql.query<EventTargetOption>(`
    ${EVENT_TARGET_SCOPE}
    select q.kind, q.id, q.name, q.code,
      coalesce((select jsonb_agg(jsonb_build_object('id', a.id, 'name', a.name) order by a.name, a.id) from it_systems a
        where a.archived_at is null and exists (select 1 from it_links l where l.it_id = a.id and l.process_id = q.process_id
          and (q.kind = 'process' or l.subprocess_id is null or l.subprocess_id = '' or l.subprocess_id = q.id))), '[]'::jsonb) as assets
    from scopes q join tech_process_codes c on c.code = q.code and c.is_active
    where $1::text is null or q.reporter = $1
    order by q.name, q.kind, q.id
  `, [ownerId]);
}

export async function eventTargetCodes(sql: Sql, ownerId: string) {
  const rows = await sql.query<{ code: string }>(`
    ${EVENT_TARGET_SCOPE}
    select distinct q.code from scopes q join tech_process_codes c on c.code = q.code and c.is_active
    where q.reporter = $1 order by q.code
  `, [ownerId]);
  return rows.map(row => row.code);
}

type EventDbRow = Omit<SavedEvent, "editable" | "open" | "durationMinutes" | "degradationPct" | "target" | "assetId" | "endedAt"> & {
  endedAt: string | null; duration: string | null; share: string | null;
  scopeKind: "process" | "subprocess" | null; scopeId: string | null; assetId: string | null; ownerEditable: boolean;
};

export async function listEvents(sql: Sql, ownerId: string | null, manage: boolean): Promise<SavedEvent[]> {
  const rows = await sql.query<EventDbRow>(`
    ${EVENT_TARGET_SCOPE}
    select i.id as "incidentId", i.name, i.description as comment, i.external_no as "externalNo", i.author_label as "reportedBy",
      e.tech_process_code as code, e.event_kind as kind, to_char(e.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "startedAt",
      to_char(e.ended_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "endedAt",
      e.duration_minutes::text as duration, e.degradation_share_actual::text as share, e.affects_on_metrics as "affectsMetrics",
      (e.event_kind in ('downtime', 'degradation') and coalesce(e.duration_minutes > r.rto, false)) as "rtoBreached",
      e.recovery_actions as recovery, e.root_cause as "rootCause", e.scope_kind as "scopeKind", e.scope_id as "scopeId", e.asset_id as "assetId",
      ($1::text is not null and e.event_kind <> 'other' and exists (
        select 1 from scopes q join tech_process_codes c on c.code = q.code and c.is_active
        where q.reporter = $1 and q.kind = e.scope_kind and q.id = e.scope_id
      )) as "ownerEditable"
    from incident_on_events e join incidents i on i.id = e.incident_id and i.archived_at is null
    left join lateral (
      select min(v.rto_minutes) as rto from (
        select distinct on (b.process_id) b.rto_minutes
        from bia_assessments b join processes p on p.id = b.process_id and p.archived_at is null and p.tech_process_code = b.tech_process_code
        left join subprocesses s on e.scope_kind = 'subprocess' and s.id = e.scope_id
        where b.status = 'approved' and b.tech_process_code = e.tech_process_code
          and (e.scope_kind is null or b.process_id = case when e.scope_kind = 'process' then e.scope_id else s.parent_id end)
        order by b.process_id, b.version desc
      ) v
    ) r on true
    where $1::text is null or e.created_by = $1
    order by e.started_at desc, i.id
  `, [ownerId]);
  return rows.map(({ scopeKind, scopeId, duration, share, ownerEditable, ...row }) => ({
    ...row, editable: manage || ownerEditable, open: !row.endedAt,
    startedAt: moscowLocal(row.startedAt), endedAt: row.endedAt ? moscowLocal(row.endedAt) : "",
    durationMinutes: duration === null ? null : Number(duration), degradationPct: share === null ? "" : String(Number((Number(share) * 100).toFixed(10))),
    target: scopeKind && scopeId ? { kind: scopeKind, id: scopeId } : null, assetId: row.assetId ?? "",
  }));
}

export function lockEventWrites(sql: Sql) {
  return sql`lock table incident_on_events in share row exclusive mode`;
}

export async function activeEventCodes(sql: Sql, codes: string[], lock: boolean) {
  if (!codes.length) return new Set<string>();
  const rows = await sql.query<{ code: string }>(`
    select code from tech_process_codes where code = any($1::text[]) and is_active order by code ${lock ? "for share" : ""}
  `, [codes]);
  return new Set(rows.map(row => row.code));
}

export function importEventNumbers(sql: Sql, numbers: string[]) {
  if (!numbers.length) return [];
  return sql<{ raw: string; normalized: string; exists: boolean }>`
    select raw, lower(raw) as normalized, exists (
      select 1 from incidents where card_kind = 'on_event' and btrim(external_no) <> ''
        and lower(btrim(external_no)) = lower(raw)
    ) as exists
    from unnest(${numbers}::text[]) as input(raw)
  `;
}

export async function checkEventReferences(sql: Sql, row: ValidEvent, ownerId: string | null, targets: EventTargetOption[], priorCode = "") {
  if (row.code !== priorCode && !(await activeEventCodes(sql, [row.code], true)).has(row.code)) {
    throw exchangeError(400, "Выберите действующий код ТПр");
  }
  const target = row.target && targets.find(item => item.kind === row.target?.kind && item.id === row.target?.id && item.code === row.code);
  if (row.target && !target) throw exchangeError(ownerId ? 403 : 400, "Выберите доступный процесс или подпроцесс с указанным кодом ТПр");
  if (row.assetId && !target?.assets.some(item => item.id === row.assetId)) throw exchangeError(400, "Выберите ИТ-систему, связанную с процессом");
}

export async function checkExternalNo(sql: Sql, row: ValidEvent) {
  if (row.externalNo && (await sql`
    select id from incidents where card_kind = 'on_event' and lower(btrim(external_no)) = lower(${row.externalNo}) and id <> ${row.incidentId}
  `).length) throw exchangeError(409, "Событие с таким внешним номером уже есть");
}

type EventInterval = Pick<ValidEvent, "incidentId" | "code" | "kind" | "affectsMetrics" | "startedAt" | "endedAt">;

export function importEventConflicts(sql: Sql, intervals: { row: number; code: string; startedAt: string; endedAt: string | null }[]) {
  if (!intervals.length) return [];
  return sql<{ row: number; id: string }>`
    select item.row, collision.id
    from jsonb_to_recordset(${JSON.stringify(intervals)}::jsonb)
      as item(row int, code text, "startedAt" timestamptz, "endedAt" timestamptz)
    cross join lateral (
      select i.id from incident_on_events e join incidents i on i.id = e.incident_id and i.archived_at is null
      where e.tech_process_code = item.code and e.event_kind in ('downtime', 'degradation') and e.affects_on_metrics
        and tstzrange(e.started_at, e.ended_at, '[)') && tstzrange(item."startedAt", item."endedAt", '[)')
      order by e.started_at, i.id limit 1
    ) collision
  `;
}

export function eventOverlapMessage(id: string) {
  return `Период пересекается с событием ${id} по тому же коду ТПр`;
}

export async function checkEventOverlap(sql: Sql, row: EventInterval, ownerId: string | null = null) {
  if (row.kind === "other" || !row.affectsMetrics) return;
  const [overlap] = await sql<{ id: string | null }>`
    select case when ${ownerId}::text is null or e.created_by = ${ownerId} then i.id end as id from incident_on_events e join incidents i on i.id = e.incident_id and i.archived_at is null
    where e.tech_process_code = ${row.code} and e.incident_id <> ${row.incidentId} and e.event_kind in ('downtime', 'degradation') and e.affects_on_metrics
      and tstzrange(e.started_at, e.ended_at, '[)') && tstzrange(${row.startedAt}::timestamptz, ${row.endedAt}::timestamptz, '[)')
    order by e.started_at, i.id limit 1
  `;
  if (overlap) throw exchangeError(409, overlap.id
    ? eventOverlapMessage(overlap.id)
    : "Период пересекается с другим событием по тому же коду ТПр");
}

export async function checkEventRestore(sql: Sql, id: string) {
  await lockEventWrites(sql);
  const [row] = await sql<EventInterval>`
    select e.incident_id as "incidentId", e.tech_process_code as code, e.event_kind as kind,
      e.affects_on_metrics as "affectsMetrics", e.started_at::text as "startedAt", e.ended_at::text as "endedAt"
    from incident_on_events e join incidents i on i.id = e.incident_id
    where i.id = ${id} and i.archived_at is not null
  `;
  if (row) await checkEventOverlap(sql, row);
}

type PriorEvent = {
  name: string; comment: string; externalNo: string; card: Record<string, string>; dueOn: string; assignee: string; code: string | null;
  createdBy: string | null; rootCause: string | null; affectsMetrics: boolean | null; kind: string | null;
  startedAt: string | null; endedAt: string | null; share: number | null; recovery: string | null;
  scopeKind: string | null; scopeId: string | null; assetId: string | null;
};

async function addEventLink(sql: Sql, actor: Actor, id: string, kind: string, targetId: string) {
  await sql`insert into incident_links (incident_id, kind, target_id, created_by, on_managed)
    values (${id}, ${kind}, ${targetId}, ${actor.id}, true) on conflict do nothing`;
}

export async function saveEvent(sql: Sql, actor: Actor, row: ValidEvent, owner: boolean, targets: EventTargetOption[], importing = false) {
  const [prior] = row.incidentId ? await sql<PriorEvent>`
    select i.name, i.description as comment, i.external_no as "externalNo", i.card, i.due_on as "dueOn", i.assignee, e.tech_process_code as code,
      to_char(e.started_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "startedAt",
      to_char(e.ended_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as "endedAt", e.degradation_share_actual::float8 as share, e.recovery_actions as recovery,
      e.created_by as "createdBy", e.root_cause as "rootCause", e.affects_on_metrics as "affectsMetrics", e.event_kind as kind,
      e.scope_kind as "scopeKind", e.scope_id as "scopeId", e.asset_id as "assetId"
    from incidents i left join incident_on_events e on e.incident_id = i.id
    where i.id = ${row.incidentId} and i.archived_at is null for update of i
  ` : [];
  if (row.incidentId && !prior) throw exchangeError(owner ? 403 : 404, "Карточка события недоступна");
  if (owner && prior && (prior.createdBy !== actor.id || prior.kind === "other" ||
      !targets.some(target => target.kind === prior.scopeKind && target.id === prior.scopeId))) {
    throw exchangeError(403, "Карточка события недоступна");
  }
  const historicalScope = prior && !owner && row.code === prior.code && row.target?.kind === prior.scopeKind &&
    row.target?.id === prior.scopeId && row.assetId === (prior.assetId ?? "");
  await checkEventReferences(sql, historicalScope ? { ...row, target: null, assetId: "" } : row, owner ? actor.id : null, targets, prior?.code ?? "");
  await checkExternalNo(sql, row);
  const affects = owner ? prior?.affectsMetrics ?? true : row.affectsMetrics;
  const unchangedInterval = prior?.affectsMetrics && prior.kind !== "other" && prior.code === row.code
    && prior.startedAt === row.startedAt && prior.endedAt === row.endedAt;
  if (!unchangedInterval) await checkEventOverlap(sql, { ...row, affectsMetrics: affects }, owner ? actor.id : null);
  const date = moscowLocal(row.startedAt).slice(0, 10);
  const card = syncIncidentCard(prior?.card ?? {}, { happenedOn: date, description: row.comment, externalNo: row.externalNo, dueOn: prior?.dueOn ?? "", assignee: prior?.assignee ?? "" });
  let id = row.incidentId;
  if (!id) {
    const [seq] = await sql<{ n: number }>`insert into id_seq (prefix, n) values ('INC', 1)
      on conflict (prefix) do update set n = id_seq.n + 1 returning n`;
    id = `INC-${seq.n}`;
    await sql`insert into incidents (id, name, happened_on, description, status, external_no, card_kind, card, author_label, created_by, updated_by)
      values (${id}, ${row.name}, ${date}, ${row.comment}, ${row.endedAt ? "В работе" : "Открыт"}, ${row.externalNo}, 'on_event',
        ${JSON.stringify(card)}::jsonb, ${actor.label}, ${actor.id}, ${actor.id})`;
  } else {
    await sql`update incidents set name = ${row.name}, happened_on = ${date}, description = ${row.comment}, external_no = ${row.externalNo},
      card_kind = 'on_event', card = ${JSON.stringify(card)}::jsonb, updated_by = ${actor.id}, updated_at = now() where id = ${id}`;
  }
  const rootCause = owner ? prior?.rootCause ?? "" : row.rootCause;
  await sql`
    insert into incident_on_events (incident_id, tech_process_code, event_kind, started_at, ended_at, degradation_share_actual, affects_on_metrics,
      recovery_actions, root_cause, scope_kind, scope_id, asset_id, created_by, updated_by)
    values (${id}, ${row.code}, ${row.kind}, ${row.startedAt}, ${row.endedAt}, ${row.share}, ${affects}, ${row.recovery}, ${rootCause},
      ${row.target?.kind ?? null}, ${row.target?.id ?? null}, ${row.assetId || null}, ${actor.id}, ${actor.id})
    on conflict (incident_id) do update set tech_process_code = excluded.tech_process_code, event_kind = excluded.event_kind,
      started_at = excluded.started_at, ended_at = excluded.ended_at, degradation_share_actual = excluded.degradation_share_actual,
      affects_on_metrics = excluded.affects_on_metrics, recovery_actions = excluded.recovery_actions, root_cause = excluded.root_cause,
      scope_kind = excluded.scope_kind, scope_id = excluded.scope_id, asset_id = excluded.asset_id, updated_by = excluded.updated_by, updated_at = now()
  `;
  await sql`delete from incident_links where incident_id = ${id} and on_managed`;
  if (row.target) await addEventLink(sql, actor, id, row.target.kind, row.target.id);
  if (row.assetId) await addEventLink(sql, actor, id, "it", row.assetId);
  await logDecision(sql, actor, "incident", id, importing ? "on-event-import" : "on-event-save", `Сохранено событие ОН: ${EVENT_KINDS[row.kind]}`, {
    before: prior?.kind ? { kind: prior.kind, code: prior.code, startedAt: prior.startedAt, endedAt: prior.endedAt, share: prior.share,
      affectsMetrics: prior.affectsMetrics, recovery: prior.recovery, rootCause: prior.rootCause, scopeKind: prior.scopeKind,
      scopeId: prior.scopeId, assetId: prior.assetId } : null,
    after: { kind: row.kind, code: row.code, startedAt: row.startedAt, endedAt: row.endedAt, share: row.share, affectsMetrics: affects,
      recovery: row.recovery, rootCause, scopeKind: row.target?.kind ?? null, scopeId: row.target?.id ?? null, assetId: row.assetId || null },
  });
  return { id };
}
