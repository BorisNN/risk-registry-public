/**
 * RR-156: защитные заголовки (CSP с frame-ancestors, HSTS, nosniff, Referrer-Policy)
 * на всех ответах собранного приложения: страницы, /api/*, ошибки.
 * Nitro регистрирует файл автоматически (serverDir: "./server").
 */
import { applySecurityHeaders, withSecurityHeaders } from "../../src/lib/security-headers";

interface SecurityHeadersEvent {
  res?: { headers: Headers };
}

export default async function securityHeadersMiddleware(
  event: SecurityHeadersEvent,
  next: () => unknown | Promise<unknown>,
): Promise<unknown> {
  // Для ответов, которые h3 соберёт сам, — заголовки подготовленного ответа.
  if (event.res?.headers) applySecurityHeaders(event.res.headers);
  const result = await next();
  return result instanceof Response ? withSecurityHeaders(result) : result;
}
