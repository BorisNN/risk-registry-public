import { getSql, type Sql } from "@/lib/db";
import { listContinuity, lockPlan } from "./continuity/plan-data.ts";
import { consolidationAccess, continuityAccess, onAccess, resilienceAccess } from "./access.ts";
import { routeFinished, stageOpen, stageOutcome, type StageRule } from "./route.ts";

type Actor = { id: string; label: string };

async function nextId(sql: Sql, prefix: string) {
  const row = (await sql<{ n: number }>`
    insert into id_seq (prefix, n) values (${prefix}, 1)
    on conflict (prefix) do update set n = id_seq.n + 1
    returning n
  `)[0];
  return `${prefix}-${row?.n ?? 1}`;
}

async function actorOf(sql: Sql, userId: string): Promise<Actor & { email: string }> {
  const rows = await sql<{ name: string; email: string }>`select name, email from "user" where id = ${userId} limit 1`;
  return { id: userId, label: rows[0]?.name || rows[0]?.email || "Коллега", email: rows[0]?.email || "" };
}

async function accessOf(userId: string) {
  const { fetchEffectiveAccess } = await import("./store.ts");
  return fetchEffectiveAccess(userId);
}

async function sessionEmployee(sql: Sql, userId: string) {
  const rows = await sql<{ id: string; name: string; active: boolean; email: string }>`
    select e.id, e.name, e.active, e.email from employees e
    join "user" u on lower(e.email) = lower(u.email)
    where u.id = ${userId} and u."emailVerified" and e.email <> '' and e.active
    order by e.id limit 2
  `;
  return rows.length === 1 ? rows[0] : null;
}

function validNumericId(id: string) {
  return /^[1-9][0-9]{0,9}$/.test(id) && Number(id) <= 2147483647;
}

async function activeContinuityRouteSubject(sql: Sql, id: string) {
  return validNumericId(id) && Boolean((await sql`
    select id from continuity_plans where id = ${Number(id)} and status <> 'archived'
  `)[0]);
}

function isResilienceRoute(kind: string): kind is "bia" | "stress" | "stress_run" {
  return kind === "bia" || kind === "stress" || kind === "stress_run";
}

async function resilienceRouteSubject(sql: Sql, kind: "bia" | "stress" | "stress_run", id: string): Promise<{ reporter?: string; author?: string } | undefined> {
  if (!validNumericId(id)) return undefined;
  const numeric = Number(id);
  if (kind === "bia") {
    return (await sql<{ reporter: string; author: string }>`
      select coalesce(p.on_event_owner_id, p.created_by) as reporter, b.author_owner_id as author
      from bia_assessments b join processes p on p.id = b.process_id
      where b.id = ${numeric} and p.archived_at is null
    `)[0];
  }
  const [scenario] = kind === "stress_run"
    ? await sql`select s.id from stress_runs r join stress_scenarios s on s.id = r.scenario_id
        where r.id = ${numeric} and s.archived_at is null`
    : await sql`select id from stress_scenarios where id = ${numeric} and archived_at is null`;
  return scenario ? {} : undefined;
}

async function canReadAsParticipant(sql: Sql, userId: string, caseId: string) {
  const employee = await sessionEmployee(sql, userId);
  if (!employee) return false;
  const [seat] = await sql`
    select 1 from route_participants where case_id = ${caseId}
      and employee_id = ${employee.id} and status <> 'skipped' limit 1
  `;
  return Boolean(seat);
}

async function requireRouteManagement(sql: Sql, userId: string, kind: string, id: string) {
  if (kind === "continuity") {
    const rights = continuityAccess(await accessOf(userId));
    if (!rights.edit || !validNumericId(id)) throw new Error("План непрерывности недоступен");
    const plan = await lockPlan(sql, { id: userId }, rights.owner, Number(id));
    if (plan.status === "archived") throw new Error("План непрерывности недоступен");
    return;
  }
  if (kind === "common") {
    if (!consolidationAccess(await accessOf(userId)).manage) throw new Error("Для вашей роли управление маршрутом общего плана закрыто");
    if (!validNumericId(id) || !(await sql`select id from continuity_consolidations where id = ${Number(id)}`)[0]) {
      throw new Error("Карточка не найдена");
    }
    return;
  }
  if (isResilienceRoute(kind)) {
    const access = await accessOf(userId);
    const rights = resilienceAccess(access);
    const subject = await resilienceRouteSubject(sql, kind, id);
    const canManage = kind === "bia"
      ? rights.challenge || (rights.author && subject?.reporter === userId && subject?.author === userId)
      : onAccess(access).write;
    if (!subject || !canManage) throw new Error("Маршрут не найден или недоступен");
    return;
  }
  if (kind !== "acceptance") throw new Error("Этот вид объекта маршрут не ведёт");
  const { acceptanceScope, requireAcceptanceDocument } = await import("./store.ts");
  const scope = await acceptanceScope(sql, userId);
  if (!scope.access.isAdmin && !scope.access.allows["act.accept"]) throw new Error("Для вашей роли маршрут принятия закрыт");
  await requireAcceptanceDocument(sql, userId, scope, id);
}

async function requireAcceptanceRouteRead(sql: Sql, userId: string, documentId: string, caseId: string) {
  const { acceptanceScope } = await import("./store.ts");
  const { wide, access, employeeIds } = await acceptanceScope(sql, userId);
  const [allowed] = await sql`
    select 1 from acceptance_documents d
    where d.id = ${documentId} and (
      (${access.assigned} and (
        ${wide} or d.created_by = ${userId}
        or d.owner_employee_id = any(${employeeIds}::text[])
        or d.reviewer_employee_id = any(${employeeIds}::text[])
        or exists (
          select 1 from acceptance_document_risks l join risks r on r.id = l.risk_id
          where l.document_id = d.id and r.archived_at is null
            and (r.created_by = ${userId} or r.owner_employee_id = any(${employeeIds}::text[]))
        )
      ))
      or exists (
        select 1 from route_participants p
        where ${access.assigned} and p.case_id = ${caseId} and p.status <> 'skipped'
          and p.employee_id = any(${employeeIds}::text[])
      )
    )
  `;
  if (!allowed) throw new Error("Маршрут не найден или недоступен");
}

function outcomesOf(participants: { position: number; seat: string; status: string; mandatory: boolean; mode: string; quorum: number; employeeActive: boolean; parallelGroup: string }[]) {
  const rules: StageRule[] = [];
  const byPosition = new Map<number, string[]>();
  const seen = new Set<number>();
  for (const row of participants) {
    if (!row.position || row.seat === "observer" || row.seat === "owner" || row.seat === "executor") continue;
    const outcome = stageOutcome(
      [{ seat: row.seat, status: row.status, active: row.employeeActive && row.status !== "skipped" }],
      row.mandatory,
      row.mode,
      row.quorum,
    );
    const bucket = byPosition.get(row.position) ?? [];
    bucket.push(outcome);
    byPosition.set(row.position, bucket);
    if (!seen.has(row.position)) {
      seen.add(row.position);
      rules.push({ position: row.position, parallelGroup: row.parallelGroup, mandatory: row.mandatory, mode: row.mode, quorum: row.quorum });
    } else if (row.mandatory) {
      const rule = rules.find((item) => item.position === row.position);
      if (rule) rule.mandatory = true;
    }
  }
  const positionOutcome = new Map<number, string>();
  for (const [position, parts] of byPosition) {
    const value = parts.includes("rejected") ? "rejected"
      : parts.includes("returned") ? "returned"
        : parts.includes("empty") ? "empty"
          : parts.includes("pending") ? "pending"
            : "approved";
    positionOutcome.set(position, value);
  }
  return { rules, positionOutcome };
}

export { queueAcceptanceSignal, signalRegisteredDocument } from "./acceptance-signal.ts";

export { markRouteMaterial } from "./route-case-data.ts";

export async function readRoute(userId: string, subjectKind: string, subjectId: string) {
  const sql = await getSql();
  const kind = String(subjectKind || "");
  const id = String(subjectId || "").slice(0, 80);
  const caseRow = (await sql<{
    id: string; subjectKind: string; subjectId: string; templateVersion: number; status: string; versionKey: string;
  }>`
    select id, subject_kind as "subjectKind", subject_id as "subjectId", template_version as "templateVersion",
           status, version_key as "versionKey"
    from route_cases where subject_kind = ${kind} and subject_id = ${id}
    order by created_at desc, id desc limit 1
  `)[0] ?? null;
  if (kind === "common" || kind === "continuity") {
    if (kind === "continuity" && !await activeContinuityRouteSubject(sql, id)) {
      throw new Error("Маршрут не найден или недоступен");
    }
    const access = await accessOf(userId);
    const rights = continuityAccess(access);
    const canReadPlan = kind === "common" ? consolidationAccess(access).view
      : rights.view && (!rights.owner || (validNumericId(id) && (await listContinuity(sql, userId, Number(id))).length > 0));
    if (!canReadPlan && !(access.assigned && caseRow && await canReadAsParticipant(sql, userId, caseRow.id))) {
      throw new Error("Маршрут не найден или недоступен");
    }
  }
  if (isResilienceRoute(kind)) {
    const access = await accessOf(userId);
    const rights = resilienceAccess(access);
    const subject = await resilienceRouteSubject(sql, kind, id);
    const canRead = kind === "bia"
      ? rights.view && (!rights.owner || subject?.reporter === userId)
      : onAccess(access).read;
    if (!subject || (!canRead && !(access.assigned && caseRow && await canReadAsParticipant(sql, userId, caseRow.id)))) {
      throw new Error("Маршрут не найден или недоступен");
    }
  }
  if (!caseRow) return { case: null, participants: [], events: [] };
  if (kind === "acceptance") await requireAcceptanceRouteRead(sql, userId, id, caseRow.id);
  const [participants, events] = await Promise.all([
    sql<{
      id: string; position: number; title: string; seat: string; mode: string; quorum: number; mandatory: boolean;
      parallelGroup: string; profile: string; employeeId: string; label: string; status: string; decision: string;
      comment: string; dueOn: string; addedAfterStart: boolean; employeeActive: boolean;
    }>`
      select p.id, p.position, p.title, p.seat, p.mode, p.quorum, p.mandatory, p.parallel_group as "parallelGroup",
             p.profile, p.employee_id as "employeeId", p.label, p.status, p.decision, p.comment, p.due_on as "dueOn",
             p.added_after_start as "addedAfterStart", coalesce(e.active, false) as "employeeActive"
      from route_participants p
      left join employees e on e.id = p.employee_id
      where p.case_id = ${caseRow.id}
      order by p.position, p.id
    `,
    sql<{ id: number; action: string; detail: string; actorLabel: string; createdAt: string }>`
      select id, action, detail, actor_label as "actorLabel", created_at::text as "createdAt"
      from route_events where case_id = ${caseRow.id} order by id desc limit 30
    `,
  ]);
  return { case: caseRow, participants, events };
}

export async function startRoute(userId: string, subjectKind: string, subjectId: string, versionKey = "") {
  const { withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const actor = await actorOf(sql, userId);
    const kind = String(subjectKind || "");
    const id = String(subjectId || "").slice(0, 80);
    await requireRouteManagement(sql, userId, kind, id);
    if (kind === "common") {
      await sql`select id from continuity_consolidations where id = ${Number(id)} for update`;
    } else if (kind === "stress_run") {
      const [run] = await sql`
        select r.id from stress_runs r join stress_scenarios s on s.id = r.scenario_id
        where r.id = ${Number(id)} and s.archived_at is null for update of r for share of s
      `;
      if (!run) throw new Error("Маршрут не найден или недоступен");
    }
    const open = (await sql<{ id: string }>`
      select id from route_cases where subject_kind = ${kind} and subject_id = ${id} and status in ('running', 'returned')
    `)[0];
    if (open) return { id: open.id };
    const template = (await sql<{ id: string; version: number }>`
      select id, version from route_templates where subject_kind = ${kind} and status = 'active' order by version desc limit 1
    `)[0];
    if (!template) throw new Error("Для этого вида нет шаблона маршрута");
    const stages = await sql<{
      position: number; title: string; seat: string; mode: string; quorum: number; mandatory: boolean; parallelGroup: string; profile: string;
    }>`
      select position, title, seat, mode, quorum, mandatory, parallel_group as "parallelGroup", profile
      from route_template_stages where template_id = ${template.id} order by position, id
    `;
    let itMandatory = false;
    if (kind === "acceptance") {
      itMandatory = Boolean((await sql`select 1 as ok from acceptance_document_links where document_id = ${id} and kind = 'it' limit 1`)[0]);
    }
    const idCase = await nextId(sql, "RC");
    await sql`
      insert into route_cases (id, subject_kind, subject_id, template_id, template_version, status, version_key, author_label, created_by, updated_by)
      values (${idCase}, ${kind}, ${id}, ${template.id}, ${template.version}, 'running', ${versionKey.slice(0, 80)}, ${actor.label}, ${actor.id}, ${actor.id})
    `;
    for (const stage of stages) {
      const mandatory = stage.profile === "it" && kind === "acceptance" ? itMandatory : stage.mandatory;
      const participantId = await nextId(sql, "RP");
      await sql`
        insert into route_participants (
          id, case_id, position, title, seat, mode, quorum, mandatory, parallel_group, profile, status
        ) values (
          ${participantId}, ${idCase}, ${stage.position}, ${stage.title}, ${stage.seat}, ${stage.mode}, ${stage.quorum},
          ${mandatory}, ${stage.parallelGroup}, ${stage.profile}, 'waiting'
        )
      `;
    }
    await sql`
      insert into route_events (case_id, action, detail, actor_id, actor_label)
      values (${idCase}, 'start', ${"Маршрут открыт. Пустое место не считается согласованием. Статус предметной карточки этой командой не меняется."}, ${actor.id}, ${actor.label})
    `;
    return { id: idCase };
  });
}

async function loadParticipant(sql: Sql, participantId: string) {
  const row = (await sql<{
    id: string; caseId: string; position: number; seat: string; mode: string; quorum: number; mandatory: boolean;
    parallelGroup: string; profile: string; employeeId: string; status: string; subjectKind: string; subjectId: string; caseStatus: string;
    addedAfterStart: boolean;
  }>`
    select p.id, p.case_id as "caseId", p.position, p.seat, p.mode, p.quorum, p.mandatory, p.parallel_group as "parallelGroup",
           p.profile, p.employee_id as "employeeId", p.status, p.added_after_start as "addedAfterStart",
           c.subject_kind as "subjectKind", c.subject_id as "subjectId", c.status as "caseStatus"
    from route_participants p join route_cases c on c.id = p.case_id
    where p.id = ${participantId}
  `)[0];
  if (!row) throw new Error("Участник маршрута не найден");
  return row;
}

async function assertExpert(sql: Sql, employeeId: string, profile: string) {
  const person = (await sql<{ id: string; name: string; active: boolean; email: string }>`
    select id, name, active, email from employees where id = ${employeeId}
  `)[0];
  if (!person) throw new Error("Выберите сотрудника из каталога");
  if (!person.active) throw new Error("Неактивный сотрудник не назначается согласующим");
  if (profile === "it" || profile === "is") {
    if (!person.email) throw new Error("Для профильного заключения нужна рабочая почта сотрудника");
    const held = await sql`
      select 1 as ok from expert_profiles p
      join "user" u on u.id = p.user_id
      where p.kind = ${profile} and u."emailVerified" and lower(u.email) = lower(${person.email})
    `;
    if (!held[0]) throw new Error(profile === "it" ? "Заключение ИТ даёт сотрудник с профилем ИТ" : "Заключение ИБ даёт сотрудник с профилем ИБ");
  }
  return person;
}

export async function assignRoute(userId: string, participantId: string, employeeId: string) {
  const { withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const actor = await actorOf(sql, userId);
    const row = await loadParticipant(sql, participantId.slice(0, 40));
    await requireRouteManagement(sql, userId, row.subjectKind, row.subjectId);
    if (row.seat === "observer") throw new Error("Наблюдателя добавляют отдельной командой");
    if (!["waiting", "pending", "needs_review"].includes(row.status)) throw new Error("По этому месту решение уже записано");
    const person = await assertExpert(sql, employeeId.slice(0, 40), row.profile);
    await sql`
      update route_participants set employee_id = ${person.id}, label = ${person.name}, status = 'pending'
      where id = ${row.id}
    `;
    await sql`
      insert into route_events (case_id, action, detail, actor_id, actor_label)
      values (${row.caseId}, 'assign', ${`${row.seat}: ${person.name}. Назначение не даёт обзор всего реестра.`}, ${actor.id}, ${actor.label})
    `;
    return { id: row.id };
  });
}

export async function decideRoute(userId: string, participantId: string, decision: string, comment: string) {
  const { withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction((sql) => recordRouteDecision(sql, userId, participantId.slice(0, 40), decision, comment));
}

async function recordRouteDecision(sql: Sql, userId: string, participantId: string, decision: string, comment: string) {
  if (!(await accessOf(userId)).assigned) throw new Error("Решение по этапу принимает назначенный сотрудник");
  const actor = await actorOf(sql, userId);
  const me = await sessionEmployee(sql, userId);
  if (!me) throw new Error("Решение по этапу принимает назначенный сотрудник");
  const [locked] = await sql`
    select c.id from route_cases c join route_participants p on p.case_id = c.id
    where p.id = ${participantId} and p.employee_id = ${me.id} for update of c
  `;
  if (!locked) throw new Error("Решение по этапу принимает назначенный сотрудник");
  const row = await loadParticipant(sql, participantId);
  if (me.id !== row.employeeId) throw new Error("Назначение изменилось. Обновите маршрут");
  if (isResilienceRoute(row.subjectKind) && !await resilienceRouteSubject(sql, row.subjectKind, row.subjectId)) {
    throw new Error("Маршрут не найден или недоступен");
  }
  if (row.subjectKind === "continuity" && (!validNumericId(row.subjectId) || !(await sql`
    select id from continuity_plans where id = ${Number(row.subjectId)} and status <> 'archived' for share
  `)[0])) {
    throw new Error("Маршрут не найден или недоступен");
  }
  if (!["pending", "needs_review"].includes(row.status)) throw new Error("По этому месту решение уже записано");
  if (!["expert", "approver", "final"].includes(row.seat)) throw new Error("Наблюдатель не голосует и не блокирует завершение");
  if (!["running", "returned"].includes(row.caseStatus)) throw new Error("Маршрут сейчас не принимает решение");
  const vote = decision === "approved" || decision === "returned" || decision === "rejected" ? decision : "";
  if (!vote) throw new Error("Укажите решение: согласовано, замечания или отклонено");
  const note = comment.trim().slice(0, 2000);
  if (vote !== "approved" && note.length < 10) throw new Error("Для замечания или отклонения нужен комментарий");
  const fellows = await sql<{
    id: string; position: number; seat: string; status: string; mandatory: boolean; mode: string; quorum: number; parallelGroup: string; employeeId: string;
  }>`
    select id, position, seat, status, mandatory, mode, quorum, parallel_group as "parallelGroup", employee_id as "employeeId"
    from route_participants where case_id = ${row.caseId}
  `;
  const activeIds = new Set((await sql<{ id: string }>`
    select id from employees where active and id in (select employee_id from route_participants where case_id = ${row.caseId} and employee_id <> '')
  `).map((item) => item.id));
  const view = fellows.map((item) => ({
    ...item,
    employeeActive: item.employeeId === me.id ? true : activeIds.has(item.employeeId),
    status: item.id === row.id ? vote : item.status,
  }));
  const { rules, positionOutcome } = outcomesOf(view.map((item) => ({ ...item, employeeActive: item.employeeActive })));
  if (!stageOpen(rules, row.position, row.parallelGroup, positionOutcome)) {
    throw new Error("Сначала нужно решение предыдущего обязательного этапа");
  }
  const [saved] = await sql`
    update route_participants set status = ${vote}, decision = ${vote}, comment = ${note}, decided_at = now()
    where id = ${row.id} and employee_id = ${me.id} and status in ('pending', 'needs_review')
    returning id
  `;
  if (!saved) throw new Error("Назначение изменилось. Обновите маршрут");
  const finished = routeFinished([...positionOutcome.entries()].map(([position, outcome]) => ({
    mandatory: rules.find((rule) => rule.position === position)?.mandatory ?? false,
    outcome,
  })));
  const nextStatus = vote === "rejected" ? "rejected" : vote === "returned" ? "returned" : finished ? "approved" : "running";
  await sql`update route_cases set status = ${nextStatus}, updated_by = ${actor.id}, updated_at = now() where id = ${row.caseId}`;
  await sql`
    insert into route_events (case_id, action, detail, actor_id, actor_label)
    values (${row.caseId}, 'decide', ${`${row.seat}: ${vote}. Это не акцепт внешней подписи и не продление принятия.`}, ${actor.id}, ${actor.label})
  `;
  return { id: row.id, status: nextStatus };
}

export async function addRouteObserver(userId: string, caseId: string, employeeId: string) {
  const { withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const actor = await actorOf(sql, userId);
    const routeCase = (await sql<{ id: string; subjectKind: string; subjectId: string }>`
      select id, subject_kind as "subjectKind", subject_id as "subjectId"
      from route_cases where id = ${caseId.slice(0, 40)}
    `)[0];
    if (!routeCase) throw new Error("Маршрут не найден");
    await requireRouteManagement(sql, userId, routeCase.subjectKind, routeCase.subjectId);
    const person = await assertExpert(sql, employeeId.slice(0, 40), "");
    const id = await nextId(sql, "RP");
    await sql`
      insert into route_participants (id, case_id, position, title, seat, mandatory, employee_id, label, status, added_after_start)
      values (${id}, ${routeCase.id}, 0, 'Наблюдатель', 'observer', false, ${person.id}, ${person.name}, 'pending', true)
    `;
    await sql`
      insert into route_events (case_id, action, detail, actor_id, actor_label)
      values (${routeCase.id}, 'add-observer', ${`${person.name}. Смена наблюдателя не перезапускает маршрут.`}, ${actor.id}, ${actor.label})
    `;
    return { id };
  });
}

export async function reassignRoute(userId: string, participantId: string, employeeId: string, reason: string) {
  const { withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const actor = await actorOf(sql, userId);
    const note = reason.trim();
    if (note.length < 10) throw new Error("Укажите основание переназначения");
    const row = await loadParticipant(sql, participantId.slice(0, 40));
    await requireRouteManagement(sql, userId, row.subjectKind, row.subjectId);
    if (row.seat === "observer") throw new Error("Наблюдателя заменяют отзывом и новым назначением");
    const person = await assertExpert(sql, employeeId.slice(0, 40), row.profile);
    await sql`
      update route_participants set employee_id = ${person.id}, label = ${person.name}, status = 'pending', decision = '', comment = ''
      where id = ${row.id}
    `;
    await sql`
      insert into route_events (case_id, action, detail, actor_id, actor_label)
      values (${row.caseId}, 'reassign', ${`Назначен ${person.name}. ${note.slice(0, 300)}`}, ${actor.id}, ${actor.label})
    `;
    return { id: row.id };
  });
}

export async function revokeRoute(userId: string, participantId: string, reason: string) {
  const { withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const actor = await actorOf(sql, userId);
    const note = reason.trim();
    if (note.length < 10) throw new Error("Укажите основание отзыва");
    const row = await loadParticipant(sql, participantId.slice(0, 40));
    await requireRouteManagement(sql, userId, row.subjectKind, row.subjectId);
    if (row.mandatory || !row.addedAfterStart) throw new Error("Обязательный этап маршрута снять нельзя");
    await sql`update route_participants set status = 'skipped', comment = ${note.slice(0, 500)} where id = ${row.id}`;
    await sql`
      insert into route_events (case_id, action, detail, actor_id, actor_label)
      values (${row.caseId}, 'revoke', ${note.slice(0, 300)}, ${actor.id}, ${actor.label})
    `;
    return { id: row.id };
  });
}

export async function listMyRouteTasks(userId: string) {
  const sql = await getSql();
  if (!(await accessOf(userId)).assigned) return [];
  const me = await sessionEmployee(sql, userId);
  if (!me?.active) return [];
  const tasks = await sql<{
    participantId: string; caseId: string; subjectKind: string; subjectId: string; subjectTitle: string;
    title: string; dueOn: string; position: number; parallelGroup: string;
  }>`
    select p.id as "participantId", c.id as "caseId", c.subject_kind as "subjectKind", c.subject_id as "subjectId",
           coalesce(d.title, bp.name, cp.title, cc.title, ss.title, sr.title, '') as "subjectTitle",
           p.title, p.due_on as "dueOn", p.position, p.parallel_group as "parallelGroup"
    from route_participants p
    join route_cases c on c.id = p.case_id
    left join acceptance_documents d on c.subject_kind = 'acceptance' and d.id = c.subject_id
    left join bia_assessments b on c.subject_kind = 'bia' and b.id::text = c.subject_id
    left join processes bp on bp.id = b.process_id and bp.archived_at is null
    left join continuity_plans cp on c.subject_kind = 'continuity' and cp.id::text = c.subject_id and cp.status <> 'archived'
    left join continuity_consolidations cc on c.subject_kind = 'common' and cc.id::text = c.subject_id
    left join stress_scenarios ss on c.subject_kind = 'stress' and ss.id::text = c.subject_id and ss.archived_at is null
    left join stress_runs r on c.subject_kind = 'stress_run' and r.id::text = c.subject_id
    left join stress_scenarios sr on sr.id = r.scenario_id and sr.archived_at is null
    where p.employee_id = ${me.id} and p.status in ('pending', 'needs_review')
      and p.seat in ('expert', 'approver', 'final') and c.status in ('running', 'returned')
      and coalesce(d.id, bp.id, cp.id::text, cc.id::text, ss.id::text, sr.id::text) is not null
    order by p.position, p.id
  `;
  if (!tasks.length) return [];

  type Fellow = Parameters<typeof outcomesOf>[0][number] & { caseId: string };
  const caseIds = [...new Set(tasks.map((task) => task.caseId))];
  const participants = await sql<Fellow>`
    select p.case_id as "caseId", p.position, p.seat, p.status, p.mandatory, p.mode, p.quorum,
           p.parallel_group as "parallelGroup", coalesce(e.active, false) as "employeeActive"
    from route_participants p left join employees e on e.id = p.employee_id
    where p.case_id = any(${caseIds}::text[])
  `;
  const grouped = new Map<string, Fellow[]>();
  for (const participant of participants) {
    const rows = grouped.get(participant.caseId) ?? [];
    rows.push(participant);
    grouped.set(participant.caseId, rows);
  }
  const stages = new Map([...grouped].map(([id, rows]) => [id, outcomesOf(rows)]));
  return tasks.filter((task) => {
    const stage = stages.get(task.caseId);
    return stage && stageOpen(stage.rules, task.position, task.parallelGroup, stage.positionOutcome);
  });
}

export async function recordLinkCheck(userId: string, documentId: string, result: string, note: string) {
  const { acceptanceScope, requireAcceptanceDocument, withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const access = await accessOf(userId);
    if (!access.isAdmin && !access.allows["act.accept"]) throw new Error("Проверку ссылки фиксирует сотрудник с правом принятия");
    const actor = await actorOf(sql, userId);
    const id = documentId.slice(0, 40);
    const verdict = result === "verified" || result === "unavailable" ? result : "";
    const text = note.trim();
    if (!verdict || text.length < 10) throw new Error("Нужен итог проверки и чем он подтверждён. Наличие адреса само по себе доступ не доказывает.");
    const scope = await acceptanceScope(sql, userId);
    await requireAcceptanceDocument(sql, userId, scope, id, true);
    await sql`update acceptance_documents set link_check = ${verdict}, link_check_note = ${text.slice(0, 500)}, updated_by = ${actor.id}, updated_at = now() where id = ${id}`;
    await sql`
      insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
      values (${id}, 'link-check', ${"Проверена доступность ссылки. Подпись файла не проверялась и не скачивалась."}, ${actor.id}, ${actor.label})
    `;
    return { id };
  });
}

export async function adoptAcceptanceForm(userId: string, formId: string) {
  const { acceptanceScope, requireAcceptanceRisks, withRegistryImportTransaction } = await import("./store.ts");
  return withRegistryImportTransaction(async (sql) => {
    const access = await accessOf(userId);
    if (!access.isAdmin && !access.allows["act.accept"]) throw new Error("Перенос формы доступен сотруднику с правом принятия");
    const actor = await actorOf(sql, userId);
    const id = formId.slice(0, 40);
    const form = (await sql<{ riskId: string; reviewOn: string; owner: string; justification: string }>`
      select risk_id as "riskId", review_on as "reviewOn", owner, justification from acceptances where id = ${id}
    `)[0];
    if (!form) throw new Error("Форма на карточке не найдена");
    const scope = await acceptanceScope(sql, userId);
    await requireAcceptanceRisks(sql, userId, scope, [form.riskId]);
    const existing = (await sql<{ id: string }>`select id from acceptance_documents where source_form_id = ${id}`)[0];
    if (existing) return { id: existing.id };
    const template = (await sql<{ id: string; version: number }>`
      select id, version from acceptance_templates where status = 'active' order by version desc limit 1
    `)[0];
    const docId = await nextId(sql, "AD");
    await sql`
      insert into acceptance_documents (
        id, title, origin, template_id, template_version_frozen, review_on, reviewer, justification,
        registration_status, source_form_id, author_label, created_by, updated_by
      ) values (
        ${docId}, ${"Перенос формы " + form.riskId}, 'system', ${template?.id ?? null}, ${template?.version ?? 1},
        ${form.reviewOn}, ${form.owner}, ${form.justification}, 'draft', ${id}, ${actor.label}, ${actor.id}, ${actor.id}
      )
    `;
    await sql`insert into acceptance_document_risks (document_id, risk_id, conditions) values (${docId}, ${form.riskId}, '')`;
    await sql`
      insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
      values (${docId}, 'adopt', ${"Форма карточки перенесена черновиком. Прежние подписи не стали акцептом и не созданы заново."}, ${actor.id}, ${actor.label})
    `;
    return { id: docId };
  });
}

export async function saveTemplateVersion(userId: string, title: string, purpose: string) {
  const sql = await getSql();
  const access = await accessOf(userId);
  if (!access.isAdmin) throw new Error("Новую версию шаблона записывает администратор");
  const actor = await actorOf(sql, userId);
  const name = title.trim().slice(0, 200);
  if (!name) throw new Error("Укажите название шаблона");
  const current = (await sql<{ version: number }>`select version from acceptance_templates order by version desc limit 1`)[0];
  const version = (current?.version ?? 0) + 1;
  const id = `TPL-ACCEPT-${version}`;
  await sql`update acceptance_templates set status = 'archived' where status = 'active'`;
  await sql`
    insert into acceptance_templates (id, title, version, purpose, introduced_on, status, owner_label)
    values (${id}, ${name}, ${version}, ${purpose.trim().slice(0, 500)}, ${new Date().toISOString().slice(0, 10)}, 'active', ${actor.label})
  `;
  return { id, version };
}
