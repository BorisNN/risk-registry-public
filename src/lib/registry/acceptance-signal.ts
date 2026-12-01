import type { Actor, Sql } from "./audit/programs.ts";

async function nextId(sql: Sql, prefix: string) {
  const row = (await sql<{ n: number }>`
    insert into id_seq (prefix, n) values (${prefix}, 1)
    on conflict (prefix) do update set n = id_seq.n + 1
    returning n
  `)[0];
  return `${prefix}-${row?.n ?? 1}`;
}

export async function queueAcceptanceSignal(sql: Sql, actor: Actor, input: { reason: string; sourceKey: string; riskIds: string[] }) {
  const ids = [...new Set((input.riskIds ?? []).map((id) => String(id || "").trim()).filter(Boolean))].slice(0, 40);
  const sourceKey = String(input.sourceKey || "").trim().slice(0, 200);
  const reason = String(input.reason || "").trim().slice(0, 40);
  if (!ids.length || !sourceKey || !reason) return [] as string[];
  const docs = await sql<{ id: string; reviewOn: string; reviewerId: string }>`
    select distinct d.id, coalesce(d.review_on, '') as "reviewOn", coalesce(d.reviewer_employee_id, '') as "reviewerId"
    from acceptance_documents d
    join acceptance_document_risks l on l.document_id = d.id
    where l.risk_id = any(${ids}::text[])
      and d.registration_status = 'registered'
      and coalesce(d.external_state, '') not in ('cancelled', 'superseded')
  `;
  const created: string[] = [];
  for (const doc of docs) {
    const signalId = await nextId(sql, "AS");
    const inserted = await sql<{ id: string }>`
      insert into acceptance_review_signals (id, document_id, reason, source_key)
      values (${signalId}, ${doc.id}, ${reason}, ${sourceKey})
      on conflict (document_id, reason, source_key) do nothing
      returning id
    `;
    if (!inserted[0]) continue;
    const open = await sql<{ id: string }>`select id from acceptance_review_tasks where document_id = ${doc.id} and status = 'open'`;
    if (!open[0]) {
      const taskId = await nextId(sql, "AR");
      await sql`
        insert into acceptance_review_tasks (
          id, document_id, due_on, status, author_label, created_by, updated_by, assignee_employee_id, reason, source_key
        ) values (
          ${taskId}, ${doc.id}, ${doc.reviewOn}, 'open', ${actor.label}, ${actor.id}, ${actor.id}, ${doc.reviewerId}, ${reason}, ${sourceKey}
        )
      `;
    }
    await sql`
      insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
      values (${doc.id}, 'signal', ${"Сигнал пересмотра записан. Повтор того же события задачу не дублирует и срок принятия не продлевает."}, ${actor.id}, ${actor.label})
    `;
    created.push(doc.id);
  }
  return created;
}

export async function signalRegisteredDocument(sql: Sql, actor: Actor, input: { documentId: string; reason: string; sourceKey: string }) {
  const sourceKey = String(input.sourceKey || "").trim().slice(0, 200);
  const reason = String(input.reason || "").trim().slice(0, 40);
  const documentId = String(input.documentId || "").trim();
  if (!documentId || !sourceKey || !reason) return { opened: false };
  const doc = (await sql<{ id: string; reviewOn: string; reviewerId: string; status: string; external: string }>`
    select id, coalesce(review_on, '') as "reviewOn", coalesce(reviewer_employee_id, '') as "reviewerId",
      registration_status as status, coalesce(external_state, '') as external
    from acceptance_documents where id = ${documentId}
  `)[0];
  if (!doc || doc.status !== "registered" || doc.external === "cancelled" || doc.external === "superseded") return { opened: false };
  const signalId = await nextId(sql, "AS");
  const inserted = await sql<{ id: string }>`
    insert into acceptance_review_signals (id, document_id, reason, source_key)
    values (${signalId}, ${doc.id}, ${reason}, ${sourceKey})
    on conflict (document_id, reason, source_key) do nothing
    returning id
  `;
  if (!inserted[0]) return { opened: false };
  const open = await sql<{ id: string }>`select id from acceptance_review_tasks where document_id = ${doc.id} and status = 'open'`;
  if (!open[0]) {
    const taskId = await nextId(sql, "AR");
    await sql`
      insert into acceptance_review_tasks (
        id, document_id, due_on, status, author_label, created_by, updated_by, assignee_employee_id, reason, source_key
      ) values (
        ${taskId}, ${doc.id}, ${doc.reviewOn}, 'open', ${actor.label}, ${actor.id}, ${actor.id}, ${doc.reviewerId}, ${reason}, ${sourceKey}
      )
    `;
  }
  await sql`
    insert into acceptance_document_events (document_id, action, detail, actor_id, actor_label)
    values (${doc.id}, 'signal', ${"Сигнал пересмотра по недостатку стресс-теста. Срок принятия не продлён."}, ${actor.id}, ${actor.label})
  `;
  return { opened: true };
}
