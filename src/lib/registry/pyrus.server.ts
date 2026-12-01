import { randomUUID } from 'node:crypto';
import { getSql, type Sql } from '../db';
import { PyrusClient, PyrusError, mappedRecommendationStatus, pyrusConfig, recommendationPayload, recommendationResult, type RecommendationSnapshot } from '../integrations/pyrus';

type SyncRow = { recommendation_id: string; task_id: string; state: string; operation: string; attempt_id: string; remote_status: string; remote_result: string; last_error: string; synced_at: string | null; updated_at: string; applied_status?: string; status_checked_at?: string | null };
async function access(userId: string) {
  const { fetchAccess } = await import('./store');
  const info = await fetchAccess(userId);
  if (!info.isAdmin && !info.allows['act.plan']) throw new Error('Обмен рекомендациями доступен сотруднику СУРиВК');
}
async function log(sql: Sql, id: string, userId: string, operation: string, outcome: string, detail = '') {
  await sql`insert into pyrus_sync_events (recommendation_id, actor_id, operation, outcome, detail)
    values (${id}, ${userId}, ${operation}, ${outcome}, ${detail})`;
}
export async function pyrusRecommendations(userId: string) {
  await access(userId);
  let configured = false;
  let note = '';
  try { pyrusConfig(process.env); configured = true; }
  catch (error) { note = (error as Error).message; }
  const sql = await getSql();
  const rows = await sql<SyncRow>`select * from pyrus_recommendation_sync`;
  return { configured, note, rows: rows.map(row => ({ id: row.recommendation_id, taskId: row.task_id,
    state: row.state, operation: row.operation, remoteStatus: row.remote_status, remoteResult: row.remote_result,
    error: row.last_error, syncedAt: row.synced_at, appliedStatus: row.applied_status ?? '', statusCheckedAt: row.status_checked_at ?? null })) };
}

/** Each explicit request claims a durable lease before any remote mutation. No network in a DB transaction. */
export async function exchangeRecommendation(userId: string, input: { id: string; operation: 'send' | 'pull' | 'bind'; taskId?: string }) {
  await access(userId);
  if (!input || typeof input.id !== 'string' || !input.id || input.id.length > 100 || !['send', 'pull', 'bind'].includes(input.operation)) throw new Error('Некорректная операция обмена');
  const config = pyrusConfig(process.env);
  const sql = await getSql();
  const attempt = randomUUID();
  const claim = await sql.transaction(async tx => {
    const [row] = await tx<RecommendationSnapshot & { status: string; pyrus_ref: string }>`select * from recommendations where id = ${input.id} and archived_at is null for update`;
    if (!row) throw new Error('Рекомендация не найдена');
    if (input.operation === 'send' && ['Подтверждена', 'Отклонена'].includes(row.status)) throw new Error('Завершённая рекомендация не отправляется на исполнение');
    await tx`insert into pyrus_recommendation_sync (recommendation_id) values (${row.id}) on conflict do nothing`;
    // A crashed sender might have created a task. Only binding an existing task can resolve that state.
    await tx`update pyrus_recommendation_sync set state = case when unresolved_create then 'uncertain' else 'error' end,
      last_error = 'Обмен прерван. Проверьте задачу Pyrus', updated_at = now()
      where recommendation_id = ${row.id} and state = 'sending' and started_at < now() - interval '2 minutes'`;
    const [sync] = await tx<SyncRow>`select * from pyrus_recommendation_sync where recommendation_id = ${row.id} for update`;
    if (sync.state === 'sending') throw new Error('Обмен уже выполняется');
    if (sync.state === 'uncertain' && input.operation !== 'bind') throw new Error('Результат создания неизвестен. Найдите задачу в Pyrus по коду рекомендации и привяжите её номер');
    if (input.operation === 'pull' && !sync.task_id) throw new Error('Сначала создайте или привяжите задачу Pyrus');
    if (input.operation === 'bind' && sync.task_id) throw new Error('Задача уже привязана');
    if (input.operation === 'bind' && (typeof input.taskId !== 'string' || !/^[1-9]\d{0,14}$/.test(input.taskId))) throw new Error('Укажите числовой номер задачи Pyrus');
    if (input.operation === 'send' && !sync.task_id && row.pyrus_ref.trim()) throw new Error('В рекомендации уже указан Pyrus. Привяжите существующую задачу по её номеру');
    const operation = input.operation === 'send' ? (sync.task_id ? 'update' : 'create') : input.operation;
    const payload = input.operation === 'send' ? recommendationPayload(config, row) : null;
    await tx`update pyrus_recommendation_sync set state = 'sending', operation = ${operation}, attempt_id = ${attempt},
      unresolved_create = unresolved_create or ${operation === 'create'}, snapshot = ${JSON.stringify(payload ?? {})}::jsonb, started_at = now(), last_error = '', updated_at = now() where recommendation_id = ${row.id}`;
    await log(tx, row.id, userId, operation, 'started');
    return { operation, taskId: sync.task_id || input.taskId || '', payload, priorState: sync.state };
  });
  let remoteMutationStarted = false;
  let taskId = claim.taskId;
  try {
    const client = new PyrusClient(config);
    let result: { status: string; result: string } | null = null;
    if (claim.operation === 'create' || claim.operation === 'update') {
      await client.validateForm();
      if (claim.operation === 'update') {
        const task = await client.getTask(taskId);
        const external = task.fields.find(f => f.id === config.fields.external)?.value;
        if (task.form_id !== config.formId || external !== `risk-registry:recommendation:${input.id}`) throw new PyrusError('Связь с задачей Pyrus не прошла проверку');
      }
      remoteMutationStarted = true;
      if (claim.operation === 'create') {
        const data = await client.call('/tasks', claim.payload, true);
        if (!Number.isSafeInteger(data.task?.id) || data.task.id <= 0) throw new PyrusError('Pyrus не вернул номер созданной задачи', true);
        taskId = String(data.task.id);
      } else {
        await client.call(`/tasks/${taskId}/comments`, { field_updates: claim.payload!.fields, skip_auto_reopen: true });
      }
    } else {
      const task = await client.getTask(taskId);
      if (claim.operation === 'bind') {
        if (task.form_id !== config.formId || task.fields.find(f => f.id === config.fields.external)?.value !== `risk-registry:recommendation:${input.id}`) throw new PyrusError('Задача Pyrus не соответствует этой рекомендации');
      } else result = recommendationResult(config, input.id, task);
    }
    const appliedStatus = await sql.transaction(async tx => {
      const updated = await tx`update pyrus_recommendation_sync set task_id = ${taskId}, state = 'synced', unresolved_create = false, last_error = '',
        remote_status = case when ${result !== null} then ${result?.status ?? ''} else remote_status end,
        remote_result = case when ${result !== null} then ${result?.result ?? ''} else remote_result end,
        synced_at = now(), updated_at = now() where recommendation_id = ${input.id} and attempt_id = ${attempt} and state = 'sending' returning recommendation_id`;
      if (!updated.length) throw new PyrusError('Операция обмена была заменена; требуется сверка', claim.operation === 'create');
      // Remote execution is shown separately. Local verification and approval stay under act.review.
      await tx`update recommendations set pyrus_ref = ${taskId} where id = ${input.id}`;
      let applied: string | null = null;
      if (result !== null) {
        // Итоговый статус исполнения из Pyrus переносится в рекомендацию и пишется в её историю.
        const [local] = await tx<{ status: string; title: string }>`select status, title from recommendations where id = ${input.id} for update`;
        applied = local ? mappedRecommendationStatus(result.status, local.status) : null;
        const [who] = await tx<{ label: string }>`select coalesce(nullif(name, ''), nullif(email, ''), 'Коллега') as label from "user" where id = ${userId}`;
        const label = who?.label ?? 'Коллега';
        if (applied && local) {
          await tx`update recommendations set status = ${applied}, updated_at = now() where id = ${input.id}`;
          const note = `Статус исполнения из Pyrus, задача №${taskId}${result.result ? `. Результат исполнителя: ${result.result.slice(0, 500)}` : ''}`;
          await tx`insert into recommendation_events (recommendation_id, kind, from_status, to_status, from_due, to_due, note, actor_id, actor_label)
            values (${input.id}, 'pyrus', ${local.status}, ${applied}, '', '', ${note}, ${userId}, ${label})`;
          await tx`insert into decision_log (entity, entity_id, kind, summary, actor_id, actor_label)
            values ('recommendation', ${input.id}, 'pyrus-status', ${`Рекомендация «${local.title}»: статус из Pyrus (задача №${taskId}) ${local.status} → ${applied}`}, ${userId}, ${label})`;
        }
        await tx`update pyrus_recommendation_sync set status_checked_at = now(),
          applied_status = case when ${applied !== null} then ${applied ?? ''} else applied_status end
          where recommendation_id = ${input.id}`;
      }
      if (claim.operation === 'create' || claim.operation === 'bind') {
        await tx`insert into decision_log (entity, entity_id, kind, summary, actor_id, actor_label)
          select 'recommendation', ${input.id}, 'pyrus', ${`Рекомендация связана с задачей Pyrus ${taskId}`}, ${userId}, coalesce(nullif(name, ''), nullif(email, ''), 'Коллега')
          from "user" where id = ${userId}`;
      }
      await log(tx, input.id, userId, claim.operation, 'synced', applied ? `${taskId}: статус ${applied}` : taskId);
      return applied;
    });
    return { taskId, remoteStatus: result?.status ?? '', applied: appliedStatus };
  } catch (error) {
    const uncertain = claim.priorState === 'uncertain' || (claim.operation === 'create' && remoteMutationStarted && (!(error instanceof PyrusError) || error.uncertain));
    const message = error instanceof PyrusError ? error.message : 'Обмен не завершён. Проверьте журнал интеграции';
    await sql.transaction(async tx => {
      await tx`update pyrus_recommendation_sync set state = ${uncertain ? 'uncertain' : 'error'}, unresolved_create = ${uncertain}, last_error = ${message}, updated_at = now()
        where recommendation_id = ${input.id} and attempt_id = ${attempt} and state = 'sending'`;
      await log(tx, input.id, userId, claim.operation, uncertain ? 'uncertain' : 'error', message);
    });
    throw new Error(message);
  }
}

/**
 * «Обновить статусы из Pyrus»: забирает статус исполнения по всем рекомендациям со связанной задачей,
 * кроме закрытых в реестре. Каждая задача обрабатывается отдельно: ошибка одной не останавливает остальные.
 */
export async function refreshPyrusStatuses(userId: string) {
  await access(userId);
  pyrusConfig(process.env);
  const sql = await getSql();
  const rows = await sql<{ id: string; title: string }>`
    select r.id, r.title from pyrus_recommendation_sync s join recommendations r on r.id = s.recommendation_id
    where s.task_id <> '' and s.state in ('synced', 'error') and r.archived_at is null and r.status not in ('Подтверждена', 'Отклонена')
    order by r.id`;
  const updated: { id: string; title: string; status: string }[] = [];
  const errors: { id: string; title: string; error: string }[] = [];
  for (const row of rows) {
    try {
      const done = await exchangeRecommendation(userId, { id: row.id, operation: 'pull' });
      if (done.applied) updated.push({ id: row.id, title: row.title, status: done.applied });
    } catch (error) {
      errors.push({ id: row.id, title: row.title, error: (error as Error).message });
    }
  }
  return { checked: rows.length, updated, errors };
}
