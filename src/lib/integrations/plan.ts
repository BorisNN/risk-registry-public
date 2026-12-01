import { OR_INCIDENT_FIELDS } from "../registry/template-catalog.ts";

export type EnvLike = Record<string, string | undefined>;

export type ReadyItem = { label: string; ok: boolean };

export type KeycloakPlan = {
  ready: boolean;
  items: ReadyItem[];
  redirectPath: string;
  issuer: string;
  note: string;
};

export type PyrusPlan = {
  ready: boolean;
  configured: boolean;
  items: ReadyItem[];
  note: string;
};

const clean = (value: string | undefined) => value?.trim() ?? "";

function httpsUrl(value: string | undefined): string {
  try {
    const url = new URL(clean(value));
    if (url.username || url.password) return "";
    if (url.protocol !== "https:" && url.protocol !== "http:") return "";
    return `${url.origin}${url.pathname.replace(/\/$/, "")}`;
  } catch {
    return "";
  }
}

/**
 * Вход через Keycloak готов только когда ИТ передало realm, клиента и секрет,
 * а публичный адрес реестра уже задан. Секреты наружу не возвращаются.
 */
export function keycloakPlan(env: EnvLike): KeycloakPlan {
  const issuer = httpsUrl(env.KEYCLOAK_ISSUER);
  const items = [
    { label: "Адрес realm Keycloak", ok: Boolean(issuer) },
    { label: "Идентификатор клиента", ok: Boolean(clean(env.KEYCLOAK_CLIENT_ID)) },
    { label: "Секрет клиента", ok: Boolean(clean(env.KEYCLOAK_CLIENT_SECRET)) },
    { label: "Публичный адрес реестра", ok: Boolean(httpsUrl(env.BETTER_AUTH_URL)) },
  ];
  const ready = items.every((item) => item.ok);
  return {
    ready,
    items,
    redirectPath: "/api/auth/oauth2/callback/keycloak",
    issuer,
    note: ready
      ? "Параметры Keycloak указаны. Корпоративный вход ещё не включён; требуется завершить настройку интеграции."
      : "Корпоративный вход не подключён. Заполните параметры Keycloak; до подключения используйте почту и пароль.",
  };
}

/** Configuration is not proof of an operational end-to-end integration. */
export function pyrusPlan(env: EnvLike): PyrusPlan {
  const items = [
    { label: "Учётная запись API Pyrus", ok: Boolean(clean(env.PYRUS_LOGIN)) },
    { label: "Ключ безопасности Pyrus", ok: Boolean(clean(env.PYRUS_SECURITY_KEY)) },
    { label: "Форма операционного инцидента", ok: Boolean(clean(env.PYRUS_FORM_INCIDENT)) },
    { label: "Форма задач", ok: Boolean(clean(env.PYRUS_FORM_TASK)) },
    { label: "Форма договоров", ok: Boolean(clean(env.PYRUS_FORM_CONTRACT)) },
  ];
  const configured = items.every((item) => item.ok);
  return {
    ready: false,
    configured,
    items,
    note: configured
      ? "Параметры Pyrus указаны. Обмен рекомендациями настраивается отдельно; остальные процессы пока не подключены."
      : "Обмен с Pyrus требует настройки. Номера существующих задач можно указывать вручную.",
  };
}

export type DueSource = {
  entity: string;
  id: string;
  title: string;
  dueOn: string;
  purpose: string;
  hrefId?: string;
};

export type DueAlert = DueSource & { due: string; overdue: boolean };

export function parseDue(value: string): string | null {
  const text = value.trim();
  const iso = /^(\d{4})-(\d{2})-(\d{2})/.exec(text);
  if (iso) return `${iso[1]}-${iso[2]}-${iso[3]}`;
  const ru = /^(\d{2})\.(\d{2})\.(\d{4})/.exec(text);
  if (ru) {
    const day = Number(ru[1]);
    const month = Number(ru[2]);
    const year = Number(ru[3]);
    if (month < 1 || month > 12 || day < 1 || day > 31) return null;
    return `${ru[3]}-${ru[2]}-${ru[1]}`;
  }
  return null;
}

function addDays(iso: string, days: number): string {
  const [year, month, day] = iso.split("-").map(Number);
  const date = new Date(Date.UTC(year, month - 1, day));
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** Просроченное и то, что наступит в ближайшие дни. Без обращения к Pyrus. */
export function collectAlerts(rows: DueSource[], today: string, horizonDays = 14): DueAlert[] {
  const end = addDays(today, horizonDays);
  const alerts: DueAlert[] = [];
  for (const row of rows) {
    const due = parseDue(row.dueOn);
    if (!due || due > end) continue;
    alerts.push({ ...row, due, overdue: due < today });
  }
  alerts.sort((a, b) => a.due.localeCompare(b.due) || a.title.localeCompare(b.title, "ru"));
  return alerts.slice(0, 50);
}

export type PyrusLinkDraft = {
  entity: string;
  entityId: string;
  purpose: "incident" | "task" | "contract" | "alert";
  title: string;
  dueOn: string;
  fields: { label: string; value: string }[];
  status: "pending";
};

/** Заготовка исходящей записи. В таблицу её не кладём, пока нет ключа Pyrus. */
export function planPyrusLink(input: Omit<PyrusLinkDraft, "status" | "title"> & { title: string }): PyrusLinkDraft {
  return {
    entity: input.entity,
    entityId: input.entityId,
    purpose: input.purpose,
    title: input.title.trim().slice(0, 300),
    dueOn: input.dueOn.trim().slice(0, 40),
    fields: input.fields
      .map((field) => ({ label: field.label.trim(), value: field.value.trim() }))
      .filter((field) => field.label && field.value)
      .slice(0, 80),
    status: "pending",
  };
}

export function incidentPyrusFields(card: Record<string, string>): { label: string; value: string }[] {
  return OR_INCIDENT_FIELDS.map((field) => ({ label: field.label, value: card[field.key] ?? "" }));
}

