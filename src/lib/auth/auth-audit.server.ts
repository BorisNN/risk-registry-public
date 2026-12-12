import { journal } from "../request-context.server";
/**
 * RR-152: вход, выход и неудачная попытка входа пишутся в audit_events хуками Better Auth.
 *
 * Пароль и токены в журнал не попадают: только почта, способ входа, адрес и браузер.
 * Ошибка записи журнала входа не ломает сам вход, но пишется в журнал сервера.
 */
import { createAuthMiddleware, getSessionFromCtx, isAPIError } from "better-auth/api";
import { getSql } from "../db";
import { writeAccessAudit } from "@/lib/registry/access-audit.server";

type HookContext = Parameters<Parameters<typeof createAuthMiddleware>[0]>[0];

function sourceOf(ctx: HookContext) {
  const headers = ctx.request?.headers ?? ctx.headers;
  const forwarded = headers?.get("x-forwarded-for")?.split(",")[0]?.trim();
  return {
    ip: (forwarded || headers?.get("x-real-ip") || "").slice(0, 80),
    userAgent: (headers?.get("user-agent") || "").slice(0, 200),
  };
}

function methodOf(path: string): string {
  if (path.startsWith("/sign-in/email")) return "password";
  if (path.startsWith("/sign-up")) return "sign-up";
  if (path.includes("callback")) return "oauth";
  return path.replace(/^\//, "").slice(0, 60);
}

async function record(event: Parameters<typeof writeAccessAudit>[2], actor: { id: string; label: string }) {
  journal("info", event.action === "sign_in_failed" ? 401 : 200, event.action);
  try {
    const sql = await getSql();
    await writeAccessAudit(sql, actor, event);
  } catch (error) {
    journal("error", 500, "auth_audit_error", error instanceof Error ? error.message : String(error));
  }
}

export const authAuditBefore = createAuthMiddleware(async (ctx) => {
  if (ctx.path !== "/sign-out") return;
  let session: Awaited<ReturnType<typeof getSessionFromCtx>> | null = null;
  try {
    session = await getSessionFromCtx(ctx);
  } catch {
    session = null;
  }
  if (!session?.user) return;
  const label = session.user.name || session.user.email || session.user.id;
  await record({
    entity: "auth", entityId: session.user.id, action: "sign_out",
    summary: `Выход: ${label}`,
    before: { sessionId: session.session.id },
    after: { ...sourceOf(ctx) },
  }, { id: session.user.id, label });
});

export const authAuditAfter = createAuthMiddleware(async (ctx) => {
  const path = ctx.path ?? "";
  const signInPath = path.startsWith("/sign-in") || path.startsWith("/sign-up") || path.includes("callback");
  if (!signInPath) return;
  const created = ctx.context.newSession;
  if (created?.user) {
    const label = created.user.name || created.user.email || created.user.id;
    await record({
      entity: "auth", entityId: created.user.id, action: path.startsWith("/sign-up") ? "sign_up" : "sign_in",
      summary: `Вход: ${label}`,
      before: null,
      after: { method: methodOf(path), email: created.user.email ?? "", sessionId: created.session.id, ...sourceOf(ctx) },
    }, { id: created.user.id, label });
    return;
  }
  const returned = ctx.context.returned;
  if (!path.startsWith("/sign-in") || !isAPIError(returned)) return;
  const body = (ctx.body ?? {}) as { email?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase().slice(0, 200) : "";
  await record({
    entity: "auth", entityId: email || "unknown", action: "sign_in_failed",
    summary: `Неудачная попытка входа: ${email || "почта не указана"}`,
    before: null,
    after: { method: methodOf(path), email, status: returned.statusCode ?? returned.status, ...sourceOf(ctx) },
  }, { id: "anonymous", label: email || "неизвестный" });
});
