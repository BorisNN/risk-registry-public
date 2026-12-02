import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";
import { tanstackStartCookies } from "better-auth/tanstack-start";
import { randomBytes } from "node:crypto";
import { Pool } from "pg";
import { ensureDbReady, getPglite } from "../db";
import { assertDemoDatabase, env, registryDemoEnabled, registrySignupEnabled } from "../env.server";
import { pgliteDialect } from "./pglite-dialect";

void ensureDbReady();

const databaseUrl = env("DATABASE_URL");
if (registryDemoEnabled()) {
  assertDemoDatabase(databaseUrl);
  if (env("VITE_AUTH_ENABLED") === "false") throw new Error("Демо-режим требует включённого входа");
}
const origin = env("BETTER_AUTH_URL") ?? "http://127.0.0.1:8080";
const development = globalThis as typeof globalThis & { registryDevelopmentSecret?: string };

function secret(): string {
  const configured = env("BETTER_AUTH_SECRET");
  if (configured) return configured;
  development.registryDevelopmentSecret ??= randomBytes(32).toString("hex");
  return development.registryDevelopmentSecret;
}

export const authConfigured = env("VITE_AUTH_ENABLED") !== "false";

export const auth = betterAuth({
  appName: "Risk Registry",
  baseURL: origin,
  secret: secret(),
  database: databaseUrl
    ? new Pool({ connectionString: databaseUrl })
    : { dialect: pgliteDialect(() => getPglite()), type: "postgres" as const },
  trustedOrigins: [origin],
  emailAndPassword: { enabled: true, disableSignUp: !registrySignupEnabled() },
  session: {
    ...(registryDemoEnabled() ? { expiresIn: 2 * 60 * 60, disableSessionRefresh: true } : {}),
    cookieCache: { enabled: true, maxAge: 300 },
  },
  advanced: {
    useSecureCookies: false,
    defaultCookieAttributes: { secure: true, sameSite: "lax", path: "/" },
    cookies: {
      session_token: { name: "__Host-risk-registry.session_token" },
      session_data: { name: "__Host-risk-registry.session_data" },
      account_data: { name: "__Host-risk-registry.account_data" },
      dont_remember: { name: "__Host-risk-registry.dont_remember" },
    },
  },
  plugins: [bearer(), tanstackStartCookies()],
});
