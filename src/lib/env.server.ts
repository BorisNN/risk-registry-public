export function env(key: string): string | undefined {
  const v = process.env[key]?.trim();
  return v || undefined;
}

export const registryDemoEnabled = () => env("REGISTRY_DEMO_MODE") === "true";
export const registryDemoUserId = "demo-nfo";

export function assertDemoDatabase(url: string | undefined): void {
  const database = new URL(url ?? "file:///");
  if (
    !["postgres:", "postgresql:"].includes(database.protocol) ||
    database.pathname !== "/risk_registry_demo" ||
    database.username !== "risk_registry_demo_app" ||
    database.searchParams.has("user") ||
    database.searchParams.has("dbname")
  ) {
    throw new Error("Демо-режим требует отдельную базу и роль приложения risk_registry_demo_app");
  }
}

export function registrySignupEnabled(): boolean {
  if (registryDemoEnabled()) return false;
  return !env("DATABASE_URL") || env("REGISTRY_ALLOW_SIGNUP") === "true";
}
