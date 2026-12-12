/**
 * RR-156: защитные HTTP-заголовки для всех ответов приложения.
 *
 * CSP допускает встроенные скрипты и стили: их выводит SSR TanStack Start
 * (данные гидратации) и страница всплывающего входа. Внешние источники — только
 * шрифты Google, которые подключает корневой маршрут, и скрипт платформы
 * extensions.js, пока он не выключен VITE_GROK_EXTENSIONS=0 (см. grok-pwa-shared.mjs).
 * Проверка zod `Function("")` блокируется намеренно: zod сам переходит на путь без eval.
 *
 * frame-ancestors: вне платформы 'none' — страницу нельзя встроить в чужой сайт.
 * На платформе (GROK_PROJECT_ID задан) или в превью рабочей области разрешены
 * только сам сайт и окна grok.com, которые показывают приложение во фрейме.
 */
type Env = Record<string, string | undefined>;

const GROK_EXTENSIONS_SCRIPT = "https://grok.com/grok-app-builder/extensions.js";

function scriptSources(env: Env): string {
  const extensions = String(env.VITE_GROK_EXTENSIONS ?? "").trim() !== "0";
  return ["'self'", "'unsafe-inline'", ...(extensions ? [GROK_EXTENSIONS_SCRIPT] : [])].join(" ");
}

const PLATFORM_ANCESTORS = ["'self'", "https://grok.com", "https://*.grok.com"];

export function frameAncestors(env: Env = process.env): string {
  const onPlatform = Boolean(env.GROK_PROJECT_ID?.trim());
  const workspacePreview = !env.GROK_PROJECT_ID?.trim() && !env.VERCEL && env.NODE_ENV !== "production";
  return onPlatform || workspacePreview ? PLATFORM_ANCESTORS.join(" ") : "'none'";
}

export function contentSecurityPolicy(env: Env = process.env): string {
  return [
    "default-src 'self'",
    `script-src ${scriptSources(env)}`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "connect-src 'self'",
    "worker-src 'self' blob:",
    "manifest-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    `frame-ancestors ${frameAncestors(env)}`,
  ].join("; ");
}

export function securityHeaders(env: Env = process.env): Record<string, string> {
  return {
    "content-security-policy": contentSecurityPolicy(env),
    "strict-transport-security": "max-age=31536000; includeSubDomains",
    "x-content-type-options": "nosniff",
    "referrer-policy": "strict-origin-when-cross-origin",
    ...(frameAncestors(env) === "'none'" ? { "x-frame-options": "DENY" } : {}),
  };
}

/** Добавляет заголовки, не перезаписывая те, что маршрут задал сам. */
export function applySecurityHeaders(headers: Headers, env: Env = process.env): Headers {
  for (const [key, value] of Object.entries(securityHeaders(env))) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return headers;
}

export function withSecurityHeaders(response: Response, env: Env = process.env): Response {
  try {
    applySecurityHeaders(response.headers, env);
    return response;
  } catch {
    // Неизменяемые заголовки (например, ответ fetch) — копируем ответ.
    const headers = applySecurityHeaders(new Headers(response.headers), env);
    return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
  }
}
