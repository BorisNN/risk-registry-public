import type { Sql as TransactionSql } from "../../db.ts";
import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { latestRouteApproved, markRouteMaterial } from "../route-case-data.ts";
import { parseRecoverySteps, recoveryOutlook, type RecoveryStep } from "./recovery.ts";

export type RollupRow = {
  processId: string;
  name: string;
  code: string | null;
  codeTitle: string;
  biaId: number | null;
  biaVersion: number | null;
  biaStatus: string | null;
  rto: number | null;
  rpo: number | null;
  mtpd: number | null;
  planId: number | null;
  planVersion: number | null;
  planTitle: string | null;
  planStatus: string | null;
  planRto: number | null;
  systems: string;
};

type PlanRecord = {
  id: number;
  title: string;
  note: string;
  composition: SnapshotItem[];
  author: string;
  createdAt: string;
  status: string;
  sequence: RecoveryStep[];
  conflicts: string[];
  approvedAt: string | null;
};

type SnapshotItem = { processId: string; name: string; code: string | null; biaId: number | null; biaVersion: number | null; planId: number | null; planVersion: number | null };

type CodeView = {
  code: string;
  title: string;
  processes: { id: string; name: string; primary: boolean }[];
  systems: string[];
  plans: { id: number; title: string; status: string }[];
  gaps: string[];
};

const localSourceJoins = `
      left join lateral (
        select id, version, status, rto_minutes as rto, rpo_minutes as rpo, mtpd_minutes as mtpd
        from bia_assessments where process_id = p.id and tech_process_code = p.tech_process_code
        order by case when status = 'approved' then 0 else 1 end, version desc limit 1
      ) b on true
      left join lateral (
        select cp.id, cp.version, cp.title, cp.status, cp.rto_target as rto
        from continuity_plan_processes q join continuity_plans cp on cp.id = q.plan_id
        where q.process_id = p.id and not cp.is_template and cp.status not in ('archived', 'superseded')
        order by case when cp.status = 'approved' then 0 else 1 end, cp.version desc limit 1
      ) plan on true
`;

export function readRollup(sql: TransactionSql) {
  return sql.transaction(async tx => {
    await tx`set transaction isolation level repeatable read read only`;
    return loadRollup(tx);
  });
}

async function loadRollup(sql: Sql) {
  const [rows, sharedCodes, sharedSystems, snapshots, pairs, codeRows] = await Promise.all([
    sql.query<RollupRow & { systemIds: string[] }>(`
      select p.id as "processId", p.name, p.tech_process_code as code, coalesce(c.title, '') as "codeTitle",
        b.id as "biaId", b.version as "biaVersion", b.status as "biaStatus", b.rto, b.rpo, b.mtpd,
        plan.id as "planId", plan.version as "planVersion", plan.title as "planTitle", plan.status as "planStatus", plan.rto as "planRto",
        coalesce(sys.names, '') as systems, coalesce(sys.ids, '{}'::text[]) as "systemIds"
      from processes p
      left join tech_process_codes c on c.code = p.tech_process_code
      ${localSourceJoins}
      left join lateral (
        select string_agg(i.name, ', ' order by i.name, i.id) as names, array_agg(i.id order by i.id) as ids
        from (
          select distinct i.id, i.name
          from it_links l join it_systems i on i.id = l.it_id and i.archived_at is null
          where l.process_id = p.id
        ) i
      ) sys on true
      where p.archived_at is null
      order by p.tech_process_code nulls last, p.name, p.id
    `),
    sql<{ code: string }>`
      select code from (
        select tech_process_code as code, id as process_id from processes
        where archived_at is null and tech_process_code is not null
        union
        select j.code, j.process_id from process_tech_codes j
        join processes p on p.id = j.process_id and p.archived_at is null
      ) links
      group by code having count(distinct process_id) > 1
    `,
    sql<{ id: string; name: string; processes: string }>`
      select i.id, i.name, string_agg(distinct p.name, ', ' order by p.name) as processes
      from it_links l
      join it_systems i on i.id = l.it_id and i.archived_at is null
      join processes p on p.id = l.process_id and p.archived_at is null
      group by i.id, i.name
      having count(distinct l.process_id) > 1
      order by i.name, i.id
    `,
    sql<PlanRecord>`
      select id, title, note, composition, author_label as author, created_at::text as "createdAt",
        status, sequence, conflicts, approved_at::text as "approvedAt"
      from continuity_consolidations
      where id in (
        (select id from continuity_consolidations order by id desc limit 1),
        (select id from continuity_consolidations where status = 'approved' order by id desc limit 1)
      )
      order by id desc
    `,
    sql<{ leftTitle: string; rightTitle: string; leftLegacy: string; rightLegacy: string }>`
      select distinct a.title as "leftTitle", b.title as "rightTitle",
        coalesce(a.legacy_kind, '') as "leftLegacy", coalesce(b.legacy_kind, '') as "rightLegacy"
      from continuity_plans a
      join continuity_plan_processes pa on pa.plan_id = a.id
      join continuity_plan_processes pb on pb.process_id = pa.process_id and pb.plan_id <> a.id
      join continuity_plans b on b.id = pb.plan_id and b.id > a.id and b.series_id <> a.series_id
      where a.status not in ('archived', 'superseded') and b.status not in ('archived', 'superseded')
        and not a.is_template and not b.is_template
      limit 20
    `,
    sql<{ code: string; title: string; processes: unknown; systems: unknown; plans: unknown }>`
      select c.code, c.title,
        coalesce((
          select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'primary', p.tech_process_code is not distinct from c.code) order by p.name, p.id)
          from processes p
          where p.archived_at is null and (
            p.tech_process_code = c.code
            or exists (select 1 from process_tech_codes j where j.process_id = p.id and j.code = c.code)
          )
        ), '[]'::jsonb) as processes,
        coalesce((
          select jsonb_agg(s.name order by s.name)
          from (
            select distinct i.name
            from processes p
            join it_links l on l.process_id = p.id
            join it_systems i on i.id = l.it_id and i.archived_at is null
            where p.archived_at is null and (
              p.tech_process_code = c.code
              or exists (select 1 from process_tech_codes j where j.process_id = p.id and j.code = c.code)
            )
          ) s
        ), '[]'::jsonb) as systems,
        coalesce((
          select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status) order by s.title, s.id)
          from (
            select distinct cp.id, cp.title, cp.status
            from processes p
            join continuity_plan_processes q on q.process_id = p.id
            join continuity_plans cp on cp.id = q.plan_id and not cp.is_template and cp.status not in ('archived', 'superseded')
            where p.archived_at is null and (
              p.tech_process_code = c.code
              or exists (select 1 from process_tech_codes j where j.process_id = p.id and j.code = c.code)
            )
          ) s
        ), '[]'::jsonb) as plans
      from tech_process_codes c
      where exists (
        select 1 from processes p where p.archived_at is null and (
          p.tech_process_code = c.code
          or exists (select 1 from process_tech_codes j where j.process_id = p.id and j.code = c.code)
        )
      )
      order by c.sort_order, c.code
    `,
  ]);
  const codes = new Set(sharedCodes.map((row) => row.code));
  const sharedSystemIds = new Set(sharedSystems.map((row) => row.id));
  const items = rows.map(({ systemIds, ...row }) => ({
    ...row, gaps: gapsOf(row, codes, systemIds.some(id => sharedSystemIds.has(id))),
  }));
  const latest = snapshots[0] ?? null;
  const frozen = snapshots.find((row) => row.status === "approved") ?? null;
  const basis = frozen ?? latest;
  const composition = basis && Array.isArray(basis.composition) ? basis.composition : [];
  const tasks = frozen
    ? await sql<{ id: number; detail: string; status: string; sourceKey: string }>`
      select id, detail, status, source_key as "sourceKey" from continuity_impact_tasks
      where consolidation_id = ${frozen.id} order by id desc limit 20
    `
    : [];
  const sequence = Array.isArray(latest?.sequence) ? latest.sequence : [];
  return {
    rows: items,
    sharedSystems: sharedSystems.map(({ name, processes }) => ({ name, processes })),
    snapshot: latest,
    frozen,
    drift: frozen ? driftOf(Array.isArray(frozen.composition) ? frozen.composition : [], rows) : [],
    duplicates: pairs.map((pair) => `«${pair.leftTitle}»${pair.leftLegacy === "ONIVD" ? " (ранее ОНиВД)" : ""} и «${pair.rightTitle}»${pair.rightLegacy === "ONIVD" ? " (ранее ОНиВД)" : ""} делят процесс. Документы не склеены.`),
    tasks,
    outlook: recoveryOutlook(sequence),
    uncovered: items.filter((row) => row.gaps.length).length,
    compositionCount: composition.length,
    byCode: codeRows.map((row) => {
      const processes = jsonList<{ id: string; name: string; primary: boolean }>(row.processes);
      const systems = jsonList<string>(row.systems);
      const plans = jsonList<{ id: number; title: string; status: string }>(row.plans);
      const view: CodeView = { code: row.code, title: row.title, processes, systems, plans, gaps: codeGaps(processes, plans) };
      return view;
    }),
  };
}

function jsonList<T>(value: unknown): T[] {
  return Array.isArray(value) ? value as T[] : [];
}

function codeGaps(processes: { primary: boolean }[], plans: { status: string }[]) {
  const gaps: string[] = [];
  if (processes.length > 1) gaps.push("Один код у нескольких процессов. Документы не склеиваются.");
  if (processes.some((item) => !item.primary)) gaps.push("Есть дополнительная связь: основной код процесса другой.");
  if (!plans.some((item) => item.status === "approved")) gaps.push(plans.length ? "Нет утверждённого плана на этом коде." : "Нет плана на этом коде.");
  return gaps;
}

function gapsOf(row: RollupRow, codes: Set<string>, sharedSystem: boolean) {
  const gaps: string[] = [];
  if (!row.code) gaps.push("Нет кода ТПр. Процесс остаётся в периметре.");
  if (row.biaStatus !== "approved") gaps.push(row.biaId ? "Локальная BIA не утверждена." : "Нет локальной BIA.");
  if (row.planStatus !== "approved") gaps.push(row.planId ? "Локальный план не утверждён." : "Нет локального плана.");
  if (row.biaStatus === "approved" && row.planStatus === "approved" && row.rto != null && row.planRto != null && row.planRto > row.rto) {
    gaps.push(`Конфликт сроков: план ${row.planRto} мин, допустимый перерыв BIA ${row.rto} мин. Это не согласовано автоматически.`);
  }
  if (row.code && codes.has(row.code)) gaps.push("Один ТПр у нескольких процессов.");
  if (sharedSystem) gaps.push("Общая ИТ-система. Очередь восстановления не назначается сама.");
  return gaps;
}

function driftOf(composition: SnapshotItem[], rows: RollupRow[]) {
  const current = new Map(rows.map((row) => [row.processId, row]));
  const captured = new Set(composition.map((item) => item.processId));
  const lines: string[] = [];
  for (const item of composition) {
    const row = current.get(item.processId);
    if (!row) {
      lines.push(`${item.name}: вышел из периметра. Снимок не изменён.`);
      continue;
    }
    const bia = row.biaStatus === "approved" ? { id: row.biaId, version: row.biaVersion } : { id: null, version: null };
    const plan = row.planStatus === "approved" ? { id: row.planId, version: row.planVersion } : { id: null, version: null };
    if (bia.version !== item.biaVersion || plan.version !== item.planVersion
      || (item.biaId !== undefined && bia.id !== item.biaId)
      || (item.planId !== undefined && plan.id !== item.planId)) {
      lines.push(`${row.name}: локальная версия изменилась после фиксации. Снимок не переписан.`);
    }
  }
  for (const row of rows) {
    if (!captured.has(row.processId)) lines.push(`${row.name}: не входил в зафиксированный состав.`);
  }
  return lines;
}

export async function saveRollup(sql: Sql, actor: Actor, title: string) {
  const composition = await sql.query<SnapshotItem>(`
    select p.id as "processId", p.name, p.tech_process_code as code,
      case when b.status = 'approved' then b.id end as "biaId",
      case when b.status = 'approved' then b.version end as "biaVersion",
      case when plan.status = 'approved' then plan.id end as "planId",
      case when plan.status = 'approved' then plan.version end as "planVersion"
    from processes p
    ${localSourceJoins}
    where p.archived_at is null
    order by p.tech_process_code nulls last, p.name, p.id
  `);
  const [saved] = await sql<{ id: number }>`
    insert into continuity_consolidations (title, note, composition, created_by, author_label)
    values (${title}, ${"Состав и версии источников. Не утверждение и не общий срок."}, ${JSON.stringify(composition)}::jsonb, ${actor.id}, ${actor.label})
    returning id
  `;
  await logDecision(sql, actor, "continuity", String(saved.id), "continuity-rollup", "Зафиксирован состав локальных BIA и планов", { count: composition.length });
  return { id: saved.id };
}

export async function saveSequence(sql: Sql, actor: Actor, id: number, rawSteps: unknown, rawConflicts: unknown) {
  const [row] = await sql<{ status: string }>`select status from continuity_consolidations where id = ${id} for update`;
  if (!row) throw exchangeError(404, "Сначала зафиксируйте состав");
  if (row.status === "approved") throw exchangeError(409, "Утверждённый снимок не переписывается. Зафиксируйте новый состав.");
  const sequence = parseRecoverySteps(rawSteps);
  const conflicts = Array.isArray(rawConflicts) ? rawConflicts.map((item) => String(item).trim().slice(0, 300)).filter(Boolean).slice(0, 20) : [];
  const sequenceJson = JSON.stringify(sequence);
  const conflictsJson = JSON.stringify(conflicts);
  const [changed] = await sql`
    update continuity_consolidations set sequence = ${sequenceJson}::jsonb, conflicts = ${conflictsJson}::jsonb
    where id = ${id} and (sequence is distinct from ${sequenceJson}::jsonb or conflicts is distinct from ${conflictsJson}::jsonb)
    returning id
  `;
  if (!changed) return { id };
  await markRouteMaterial(sql, actor, "common", String(id), "Изменились последовательность восстановления или конфликты. Требуется повторное согласование.");
  await logDecision(sql, actor, "continuity", String(id), "continuity-sequence", "Записана последовательность восстановления. Общий срок локальных ЦВВ не вычислялся.");
  return { id };
}

export async function approveRollup(sql: Sql, actor: Actor, id: number) {
  const [row] = await sql<{ id: number; status: string; composition: unknown; sequence: unknown }>`
    select id, status, composition, sequence from continuity_consolidations where id = ${id} for update
  `;
  if (!row) throw exchangeError(404, "Сначала зафиксируйте состав");
  if (row.status === "approved") throw exchangeError(409, "Этот общий план уже утверждён. Новый снимок — отдельная фиксация.");
  if (!await latestRouteApproved(sql, "common", id)) throw exchangeError(409, "Сначала согласуйте текущий маршрут общего плана.");
  const snapshot = { composition: row.composition, sequence: row.sequence, frozenAt: new Date().toISOString() };
  await sql`
    update continuity_consolidations set status = 'approved', snapshot = ${JSON.stringify(snapshot)}::jsonb, approved_at = now()
    where id = ${id}
  `;
  await logDecision(sql, actor, "continuity", String(id), "continuity-approve", "Снимок версий и связей зафиксирован. Локальные ЦВВ в общий срок не сводились.");
  return { id };
}
