import { getRequest } from "@tanstack/react-start/server";
import { gateIdentityEnabled } from "./gate-identity.server";
import { auth, authConfigured } from "./server";
import { TEST_ACCOUNTS } from "@/lib/registry/test-accounts";
import { assertSafeProductionStart, trainingModeActive } from "@/lib/runtime-mode";

/**
 * Server-side session resolution (server-only).
 *
 * Because this app runs its OWN Better Auth at same-origin `/api/auth/*`, the
 * session cookie is sent with every request to this app — server functions AND
 * SSR loaders included. So we resolve the user straight from the request cookies
 * via `auth.api.getSession` (no client-minted JWT needed). Never trust a
 * client-supplied user id — only the result of this verification.
 */

/** True when a real database is configured server-side. */
const databaseConfigured = Boolean(process.env.DATABASE_URL?.trim());

/** Re-export so callers can branch on it without importing `server.ts`. */
export { authConfigured };

if (databaseConfigured && !authConfigured) {
  console.error(
    "[auth] DATABASE_URL is set but auth is disabled (VITE_AUTH_ENABLED=false) " +
      "— requireUserId() will reject every request (fail closed) rather than " +
      "share one dev user on a real database.",
  );
}

/** Dev fallback user id, used only when auth is disabled (VITE_AUTH_ENABLED=false). */
export const DEV_USER_ID = "dev-user";

/**
 * Thrown by `requireUserId` when the caller has no valid session. Carries
 * `status: 401`; the message is a stable contract — match
 * `err.message === "Unauthorized"` client-side to send the visitor to sign-in.
 */
export class UnauthorizedError extends Error {
  readonly status = 401;
  constructor() {
    super("Unauthorized");
    this.name = "UnauthorizedError";
  }
}

export type VerifiedUser = { id: string; email: string | null };

/**
 * Resolve the signed-in user from the current request, or `null` when auth isn't
 * configured / nobody is signed in. Safe to call from server functions and SSR
 * loaders.
 *
 * `bearerToken` is for the LIVE PREVIEW: the app runs in a partitioned iframe
 * whose cookies don't reach the server, so `authMiddleware` forwards the session
 * as a bearer token, which we present as `Authorization: Bearer …` (the `bearer`
 * plugin resolves it). When deployed no token is passed and the cookie is used.
 */
export async function getSessionUser(
  bearerToken?: string,
  requireAssignment = true,
): Promise<VerifiedUser | null> {
  if (!authConfigured && !gateIdentityEnabled()) return null;
  const request = getRequest();
  if (!request) return null;
  let headers = request.headers;
  if (bearerToken) {
    headers = new Headers(request.headers);
    headers.set("Authorization", `Bearer ${bearerToken}`);
  }
  const session = await auth.api.getSession({ headers });
  if (!session?.user) return null;
  if (requireAssignment && !await hasRegistryAssignment(session.user.id)) return null;
  return { id: session.user.id, email: session.user.email ?? null };
}

/**
 * Resolve the current user id for a server function, or throw when unauthorized.
 * Prefer `authMiddleware` (`./middleware`), which calls this for you.
 * - Auth enabled -> the verified session user id; throws
 *   `UnauthorizedError` when signed out. Works in the sandbox preview too (real
 *   sign-in via the baked preview client).
 * - Auth disabled (`VITE_AUTH_ENABLED=false`) + `DATABASE_URL` set -> throw (fail
 *   closed): one shared dev user on a real database would let every visitor
 *   read/write everyone's rows.
 * - Auth disabled + no database -> the shared dev user id. Без флага учебного
 *   режима (VITE_TRAINING_MODE=true) у него нет ни ролей, ни прав администратора
 *   (RR-151): `loadAccess` отвечает «нет доступа».
 */
export async function requireUserId(bearerToken?: string, requireAssignment = true): Promise<string> {
  // RR-151: рабочая сборка с опасной настройкой не обслуживает запросы, даже если
  // защитный модуль запуска не сработал (например, при запуске в обход Nitro).
  assertSafeProductionStart();
  if (!authConfigured && !gateIdentityEnabled()) {
    if (databaseConfigured) {
      throw new Error(
        "Auth is disabled (VITE_AUTH_ENABLED=false) but DATABASE_URL is set — " +
          "refusing to fall back to the shared dev user against a real database.",
      );
    }
    return DEV_USER_ID;
  }
  const user = await getSessionUser(bearerToken, false);
  if (!user) throw new UnauthorizedError();
  if (requireAssignment && !await hasRegistryAssignment(user.id)) throw new Error("Доступ к реестру ещё не назначен");
  return user.id;
}

const TRAINING_IDS = new Set<string>(Object.values(TEST_ACCOUNTS).map((account) => account.id));

/**
 * Учебный вход только в учебном режиме (флаг VITE_TRAINING_MODE=true, вход выключен,
 * базы нет). Без флага подмена через `rr-training-user` отклоняется (RR-151).
 */
export function trainingOverride(asked: unknown): string | null {
  if (authConfigured || databaseConfigured || !trainingModeActive()) return null;
  if (typeof asked !== "string" || !TRAINING_IDS.has(asked)) return null;
  return asked;
}

async function hasRegistryAssignment(userId: string): Promise<boolean> {
  const { fetchEffectiveAccess } = await import("@/lib/registry/store");
  return (await fetchEffectiveAccess(userId)).assigned;
}
