/** Pyrus cloud transport. Secrets and remote response bodies never enter errors. */
export type PyrusConfig = {
  login: string; key: string; formId: number;
  fields: Record<'title' | 'body' | 'external' | 'owner' | 'due' | 'risk' | 'status' | 'result', number>;
  owners: Record<string, number>;
};
const positive = (value: unknown): value is number => Number.isSafeInteger(value) && Number(value) > 0;
export function pyrusConfig(env: Record<string, string | undefined>): PyrusConfig {
  if (env.PYRUS_ENABLED !== 'true') throw new Error('Обмен с Pyrus выключен');
  try {
    const fields = JSON.parse(env.PYRUS_RECOMMENDATION_FIELDS ?? '{}');
    const owners = JSON.parse(env.PYRUS_OWNER_MAP ?? '{}');
    const keys = ['title', 'body', 'external', 'owner', 'due', 'risk', 'status', 'result'];
    const formId = Number(env.PYRUS_FORM_TASK);
    if (!env.PYRUS_LOGIN?.trim() || !env.PYRUS_SECURITY_KEY?.trim() || !positive(formId)
      || !fields || !owners || Array.isArray(owners) || typeof owners !== 'object'
      || keys.some(k => !positive(fields[k])) || new Set(keys.map(k => fields[k])).size !== keys.length
      || !Object.keys(owners).length || Object.values(owners).some(v => !positive(v))) throw new Error();
    return { login: env.PYRUS_LOGIN.trim(), key: env.PYRUS_SECURITY_KEY.trim(), formId, fields, owners };
  } catch { throw new Error('Проверьте форму рекомендаций, поля и соответствия ответственных в настройках Pyrus'); }
}

export class PyrusError extends Error {
  constructor(message: string, public uncertain = false) { super(message); }
}
export type PyrusTask = { id: number; form_id: number; fields: { id: number; value?: unknown }[] };
export class PyrusClient {
  private token = '';
  constructor(private config: Pick<PyrusConfig, "login" | "key" | "formId"> & { fields: Partial<PyrusConfig["fields"]> }, private transport: typeof fetch = fetch) {}
  private async request(url: string, body?: unknown, token = '', create = false): Promise<any> {
    let response: Response;
    try {
      response = await this.transport(url, {
        method: body === undefined ? 'GET' : 'POST', redirect: 'error',
        headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
        body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(15000),
      });
    } catch { throw new PyrusError('Pyrus не ответил. Проверьте состояние обмена перед повторной отправкой', create); }
    if (!response.ok) throw new PyrusError(`Pyrus: HTTP ${response.status}`, create && response.status >= 500);
    try { return await response.json(); }
    catch { throw new PyrusError('Pyrus вернул некорректный ответ', create); }
  }
  async authorize() {
    const data = await this.request('https://accounts.pyrus.com/api/v4/auth', { login: this.config.login, security_key: this.config.key });
    if (typeof data.access_token !== 'string' || !data.access_token) throw new PyrusError('Pyrus не выдал токен');
    // Cloud-only: never forward credentials to a host supplied by a task or webhook.
    if (data.api_url && data.api_url.replace(/\/$/, '') !== 'https://api.pyrus.com/v4') throw new PyrusError('Этот адрес Pyrus не поддерживается облачным подключением');
    this.token = data.access_token;
  }
  async call(path: string, body?: unknown, create = false) {
    if (!this.token) await this.authorize();
    try { return await this.request(`https://api.pyrus.com/v4${path}`, body, this.token, create); }
    catch (error) {
      if (error instanceof PyrusError && error.message === 'Pyrus: HTTP 401') {
        await this.authorize();
        return this.request(`https://api.pyrus.com/v4${path}`, body, this.token, create);
      }
      throw error;
    }
  }
  async validateForm() {
    const data = await this.call(`/forms/${this.config.formId}`);
    const fields = data.fields ?? data.form?.fields;
    if (!Array.isArray(fields)) throw new PyrusError('Не удалось проверить поля формы Pyrus');
    for (const [name, id] of Object.entries(this.config.fields)) {
      const field = fields.find((f: any) => f.id === id);
      const type = name === 'owner' ? 'person' : name === 'due' ? 'date' : 'text';
      if (!field || field.type !== type) throw new PyrusError(`Проверьте поле ${name} в форме Pyrus (тип ${type})`);
    }
  }
  async getTask(id: string): Promise<PyrusTask> {
    if (!/^[1-9]\d{0,14}$/.test(id)) throw new PyrusError('Укажите числовой номер задачи Pyrus');
    const data = await this.call(`/tasks/${id}`);
    if (!data.task || String(data.task.id) !== id || !Array.isArray(data.task.fields)) throw new PyrusError('Некорректная карточка задачи Pyrus');
    return data.task;
  }
}

export type RecommendationSnapshot = { id: string; title: string; body: string; owner: string; due_on: string; risk_level: string };
export function recommendationPayload(config: PyrusConfig, row: RecommendationSnapshot) {
  const person = Object.hasOwn(config.owners, row.owner) ? config.owners[row.owner] : undefined;
  if (!positive(person)) throw new Error('Для ответственного не настроено соответствие пользователю Pyrus');
  const date = new Date(`${row.due_on}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(row.due_on) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== row.due_on
    || !row.title.trim() || !['Высокий', 'Средний', 'Низкий'].includes(row.risk_level)) throw new Error('Укажите название, корректный срок и уровень риска рекомендации');
  const values = { title: row.title, body: row.body, external: `risk-registry:recommendation:${row.id}`, owner: { id: person }, due: row.due_on, risk: row.risk_level };
  // Result and status belong to Pyrus; outbound updates must never erase them.
  return { form_id: config.formId, fields: Object.entries(values).map(([key, value]) => ({ id: config.fields[key as keyof typeof config.fields], value })) };
}
export function recommendationResult(config: PyrusConfig, id: string, task: PyrusTask) {
  const value = (key: keyof PyrusConfig['fields']) => task.fields.find(f => f.id === config.fields[key])?.value;
  if (task.form_id !== config.formId || value('external') !== `risk-registry:recommendation:${id}`) throw new PyrusError('Задача Pyrus не соответствует этой рекомендации');
  const status = value('status');
  if (status !== 'В работе' && status !== 'Выполнена') throw new PyrusError('В Pyrus укажите статус «В работе» или «Выполнена»');
  const result = value('result');
  if (status === 'Выполнена' && (typeof result !== 'string' || !result.trim())) throw new PyrusError('Для выполненной задачи заполните результат в Pyrus');
  return { status, result: typeof result === 'string' ? result.slice(0, 10000) : '' };
}

/**
 * Статус исполнения в Pyrus → статус рекомендации в реестре. Закрытые в реестре рекомендации
 * («Подтверждена», «Отклонена») из Pyrus не меняются: подтверждение — решение руководителя СУРиВК после постконтроля.
 * Возвращает новый статус или null, если менять нечего.
 */
export const PYRUS_STATUS_MAP: Record<string, string> = { 'В работе': 'В работе', 'Выполнена': 'Выполнена' };
export function mappedRecommendationStatus(remote: string, local: string): string | null {
  if (local === 'Подтверждена' || local === 'Отклонена') return null;
  const target = Object.hasOwn(PYRUS_STATUS_MAP, remote) ? PYRUS_STATUS_MAP[remote] : undefined;
  return target && target !== local ? target : null;
}
