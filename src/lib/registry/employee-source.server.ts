import { Client } from "ldapts";
import { adGuid, keycloakPerson, MAX_EMPLOYEE_SNAPSHOT, pyrusPerson, record, stringAttribute, validateEmployeeSnapshot, type EmployeeSourcePerson } from "./employee-source";

type Env = NodeJS.ProcessEnv;
export type EmployeeSource = "pyrus" | "keycloak" | "ad" | "ad-agent";
const sourceKeys = {
  pyrus: ["EMPLOYEE_PYRUS_LOGIN", "EMPLOYEE_PYRUS_KEY"],
  keycloak: ["EMPLOYEE_KEYCLOAK_URL", "EMPLOYEE_KEYCLOAK_REALM", "EMPLOYEE_KEYCLOAK_CLIENT_ID", "EMPLOYEE_KEYCLOAK_SECRET"],
  ad: ["EMPLOYEE_AD_URL", "EMPLOYEE_AD_BASE_DN", "EMPLOYEE_AD_BIND_DN", "EMPLOYEE_AD_PASSWORD", "EMPLOYEE_AD_FILTER"],
  "ad-agent": ["EMPLOYEE_AD_AGENT_TOKEN"],
} as const;

export function employeeSourceConfig(env: Env = process.env) {
  const requested = env.EMPLOYEE_SOURCE ?? "";
  const provider = Object.hasOwn(sourceKeys, requested) ? requested as EmployeeSource : undefined;
  const connectionId = env.EMPLOYEE_SOURCE_ID?.trim() ?? "";
  const mode = provider ? env.EMPLOYEE_DIRECTORY_MODE === "centralized" ? "centralized" : "mixed" : "local";
  const maxDisabled = Number(env.EMPLOYEE_SYNC_MAX_DISABLED ?? 10);
  const minRatio = Number(env.EMPLOYEE_SYNC_MIN_RATIO ?? 0.8);
  const missing: string[] = provider ? sourceKeys[provider].filter(key => !env[key]?.trim()) : [];
  if (requested && !provider) missing.push("EMPLOYEE_SOURCE");
  if (provider && !/^[A-Za-z0-9_.-]{1,80}$/.test(connectionId)) missing.push("EMPLOYEE_SOURCE_ID");
  if (provider && (!Number.isInteger(maxDisabled) || maxDisabled < 0 || maxDisabled > MAX_EMPLOYEE_SNAPSHOT)) missing.push("EMPLOYEE_SYNC_MAX_DISABLED");
  if (provider && (!Number.isFinite(minRatio) || minRatio <= 0 || minRatio > 1)) missing.push("EMPLOYEE_SYNC_MIN_RATIO");
  return { provider, connectionId, mode, maxDisabled, minRatio, missing, intervalMinutes: Math.max(1, Number(env.EMPLOYEE_SYNC_INTERVAL_MINUTES) || 60) };
}

function secureUrl(value: string, protocol: "https:" | "ldaps:") {
  const url = new URL(value);
  if (url.protocol !== protocol || url.username || url.password || url.search || url.hash) throw new Error("Проверьте защищённый адрес источника");
  return url;
}

async function requestJson(url: string, options: RequestInit, signal: AbortSignal, fetchRequest: typeof fetch) {
  let response: Response | undefined;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    response = await fetchRequest(url, { ...options, redirect: "error", signal });
    if (response.ok) break;
    await response.body?.cancel();
    if (![429, 502, 503, 504].includes(response.status)) break;
  }
  if (!response?.ok || !response.body) throw new Error("Источник отклонил запрос чтения");
  const reader = response.body.getReader();
  const limit = 10_000_000;
  const decoder = new TextDecoder();
  let received = 0;
  let text = "";
  try {
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      received += chunk.value.length;
      if (received > limit) throw new Error("Ответ источника превышает допустимый размер");
      text += decoder.decode(chunk.value, { stream: true });
    }
    return JSON.parse(text + decoder.decode()) as unknown;
  } finally {
    await reader.cancel();
  }
}

async function fromPyrus(env: Env, signal: AbortSignal, fetchRequest: typeof fetch) {
  const auth = record(await requestJson("https://accounts.pyrus.com/api/v4/auth", {
    method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ login: env.EMPLOYEE_PYRUS_LOGIN, security_key: env.EMPLOYEE_PYRUS_KEY }),
  }, signal, fetchRequest));
  if (auth.api_url && String(auth.api_url).replace(/\/$/, "") !== "https://api.pyrus.com/v4") throw new Error("Поддерживается облачный Pyrus");
  const token = stringAttribute(auth.access_token, 8192);
  if (!token) throw new Error("Pyrus не вернул токен чтения");
  const options = { headers: { Authorization: `Bearer ${token}` } };
  const payload = record(await requestJson("https://api.pyrus.com/v4/members", options, signal, fetchRequest));
  if (!Array.isArray(payload.members) || payload.members.length > MAX_EMPLOYEE_SNAPSHOT) throw new Error("Pyrus не вернул полный список участников");
  const types = new Set((env.EMPLOYEE_PYRUS_MEMBER_TYPES || "user").split(",").map(item => item.trim()));
  const members = payload.members.map(record).filter(item => types.has(String(item.type)));
  const people: EmployeeSourcePerson[] = [];
  for (let start = 0; start < members.length; start += 5) {
    const batch = await Promise.all(members.slice(start, start + 5).map(async item => {
      if (env.EMPLOYEE_PYRUS_READ_DETAILS === "true") {
        const id = pyrusPerson(item, false).externalId;
        if (!id) throw new Error("Pyrus вернул запись без ID");
        const detail = record(await requestJson(`https://api.pyrus.com/v4/members/${id}`, options, signal, fetchRequest));
        if (detail.id !== item.id) throw new Error("Карточка Pyrus вернула другой ID");
        return pyrusPerson({ ...item, ...detail }, env.EMPLOYEE_PYRUS_BANNED_BLOCKS === "true");
      }
      return pyrusPerson(item, env.EMPLOYEE_PYRUS_BANNED_BLOCKS === "true");
    }));
    people.push(...batch);
  }
  return people;
}

async function fromKeycloak(env: Env, signal: AbortSignal, fetchRequest: typeof fetch) {
  const base = secureUrl(env.EMPLOYEE_KEYCLOAK_URL!, "https:").href.replace(/\/$/, "");
  const realm = encodeURIComponent(env.EMPLOYEE_KEYCLOAK_REALM!);
  const payload = record(await requestJson(`${base}/realms/${realm}/protocol/openid-connect/token`, {
    method: "POST",
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: env.EMPLOYEE_KEYCLOAK_CLIENT_ID!, client_secret: env.EMPLOYEE_KEYCLOAK_SECRET! }),
  }, signal, fetchRequest));
  const token = stringAttribute(payload.access_token, 32_000);
  if (!token) throw new Error("Keycloak не вернул токен чтения");
  const options = { headers: { Authorization: `Bearer ${token}` } };
  const users = `${base}/admin/realms/${realm}/users`;
  const scope = new URLSearchParams();
  if (env.EMPLOYEE_KEYCLOAK_SEARCH) scope.set("search", env.EMPLOYEE_KEYCLOAK_SEARCH);
  const readCount = () => requestJson(`${users}/count?${scope}`, options, signal, fetchRequest);
  const total = await readCount();
  if (typeof total !== "number" || !Number.isInteger(total) || total < 0 || total > MAX_EMPLOYEE_SNAPSHOT) throw new Error("Keycloak вернул недопустимый размер выборки");
  const people: EmployeeSourcePerson[] = [];
  while (people.length < total) {
    const params = new URLSearchParams(scope);
    params.set("first", String(people.length));
    params.set("max", "100");
    params.set("briefRepresentation", "false");
    const page = await requestJson(`${users}?${params}`, options, signal, fetchRequest);
    if (!Array.isArray(page) || !page.length || page.length > 100) throw new Error("Keycloak вернул неполную страницу");
    people.push(...page.map(item => keycloakPerson(item, env.EMPLOYEE_KEYCLOAK_TITLE_ATTRIBUTE ?? "", env.EMPLOYEE_KEYCLOAK_NAME_ATTRIBUTE ?? "")));
  }
  if (people.length !== total || await readCount() !== total) throw new Error("Состав выборки Keycloak изменился во время чтения");
  return people;
}

async function fromAD(env: Env) {
  const url = secureUrl(env.EMPLOYEE_AD_URL!, "ldaps:");
  const client = new Client({
    url: url.href, connectTimeout: 5000, timeout: 15000,
    tlsOptions: { rejectUnauthorized: true, servername: url.hostname, ...(env.EMPLOYEE_AD_CA_PEM ? { ca: env.EMPLOYEE_AD_CA_PEM } : {}) },
  });
  const dn = env.EMPLOYEE_AD_BASE_DN!;
  const filter = env.EMPLOYEE_AD_FILTER!;
  const name = env.EMPLOYEE_AD_NAME_ATTR || "displayName";
  const email = env.EMPLOYEE_AD_EMAIL_ATTR || "mail";
  const title = env.EMPLOYEE_AD_TITLE_ATTR || "title";
  try {
    await client.bind(env.EMPLOYEE_AD_BIND_DN!, env.EMPLOYEE_AD_PASSWORD!);
    const result = await client.search(dn, {
      scope: "sub", filter, paged: { pageSize: 250 }, sizeLimit: MAX_EMPLOYEE_SNAPSHOT + 1,
      explicitBufferAttributes: ["objectGUID"],
      attributes: ["objectGUID", "userAccountControl", name, email, title],
    });
    if (result.searchReferences.length) throw new Error("Область AD вернула неподдерживаемые ссылки LDAP");
    return result.searchEntries.map(entry => {
      const fields = new Map(Object.entries(entry).map(([key, value]) => [key.toLowerCase(), Array.isArray(value) ? value[0] : value]));
      const get = (key: string) => fields.get(key.toLowerCase());
      const guid = get("objectGUID");
      const flags = get("userAccountControl");
      if (!Buffer.isBuffer(guid) || typeof flags !== "string" || !/^\d+$/.test(flags)) throw new Error("Не получен objectGUID или userAccountControl");
      const active = (Number(flags) & 2) === 0;
      return { externalId: adGuid(guid), name: stringAttribute(get(name)), email: stringAttribute(get(email)), title: stringAttribute(get(title)), active, state: active ? "enabled" : "disabled" };
    });
  } finally {
    await client.unbind().catch(() => undefined);
  }
}

export async function readEmployeeSource(env: Env = process.env, fetchRequest = fetch) {
  const config = employeeSourceConfig(env);
  if (!config.provider || config.missing.length || config.provider === "ad-agent") throw new Error("Параметры прямого чтения источника не заданы");
  const signal = AbortSignal.timeout(45_000);
  const people = config.provider === "pyrus" ? await fromPyrus(env, signal, fetchRequest)
    : config.provider === "keycloak" ? await fromKeycloak(env, signal, fetchRequest)
    : await fromAD(env);
  return validateEmployeeSnapshot(people);
}

export function parseAgentSnapshot(input: unknown) {
  const data = record(input);
  if (data.complete !== true || !Array.isArray(data.people)) throw new Error("Нужен полный снимок AD");
  return validateEmployeeSnapshot(data.people.map(raw => {
    const item = record(raw);
    const externalId = stringAttribute(item.externalId).toLowerCase();
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(externalId) || typeof item.active !== "boolean") {
      throw new Error("Для сотрудника AD обязательны objectGUID и состояние учётной записи");
    }
    return { externalId, name: stringAttribute(item.name), email: stringAttribute(item.email), title: stringAttribute(item.title), active: item.active, state: item.active ? "enabled" : "disabled" };
  }));
}
