import { getRequest } from "@tanstack/react-start/server";
import { registryDemoEnabled, registryDemoUserId } from "../env.server";
import { auth, authConfigured } from "./server";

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

/** Resolve a verified session cookie or a caller-supplied API bearer token. */
export async function getSessionUser(
  bearerToken?: string,
  requireAssignment = true,
): Promise<VerifiedUser | null> {
  if (!authConfigured) return null;
  const request = getRequest();
  if (!request) return null;
  let headers = request.headers;
  if (bearerToken) {
    headers = new Headers(request.headers);
    headers.set("Authorization", `Bearer ${bearerToken}`);
  }
  const session = await auth.api.getSession({ headers });
  if (!session?.user) return null;
  if (registryDemoEnabled() && session.user.id !== registryDemoUserId) return null;
  if (requireAssignment && !await hasRegistryAssignment(session.user.id)) return null;
  return { id: session.user.id, email: session.user.email ?? null };
}

/** Require a verified user and, by default, an active registry assignment. */
export async function requireUserId(bearerToken?: string, requireAssignment = true): Promise<string> {
  if (!authConfigured) {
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

async function hasRegistryAssignment(userId: string): Promise<boolean> {
  const { fetchEffectiveAccess } = await import("@/lib/registry/store");
  return (await fetchEffectiveAccess(userId)).assigned;
}
