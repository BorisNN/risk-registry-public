export function env(key: string): string | undefined {
  const v = process.env[key]?.trim();
  return v || undefined;
}

export function registrySignupEnabled(): boolean {
  return !env("DATABASE_URL") || env("REGISTRY_ALLOW_SIGNUP") === "true";
}
