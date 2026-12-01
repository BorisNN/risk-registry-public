function requireValue(name) {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Set ${name} before starting Risk Registry`);
  return value;
}

function requireUrl(name) {
  const value = requireValue(name);
  try {
    return new URL(value);
  } catch {
    throw new Error(`Set ${name} to a valid URL`);
  }
}

const database = requireUrl("DATABASE_URL");
if (!["postgres:", "postgresql:"].includes(database.protocol)) {
  throw new Error("DATABASE_URL must point to PostgreSQL");
}
if (requireValue("BETTER_AUTH_SECRET").length < 32) {
  throw new Error("BETTER_AUTH_SECRET must be at least 32 characters long");
}
const origin = requireUrl("BETTER_AUTH_URL");
const loopback = ["localhost", "127.0.0.1", "[::1]"].includes(origin.hostname);
if (origin.protocol !== "https:" && !(origin.protocol === "http:" && loopback)) {
  throw new Error("BETTER_AUTH_URL must use HTTPS outside loopback");
}
if (origin.username || origin.password || origin.pathname !== "/" || origin.search || origin.hash) {
  throw new Error("BETTER_AUTH_URL must contain only the application origin");
}
if (process.env.VITE_AUTH_ENABLED !== "true") {
  throw new Error("Set VITE_AUTH_ENABLED=true for the PostgreSQL installation");
}

process.env.NODE_ENV = "production";
process.env.NITRO_HOST ??= "127.0.0.1";
process.env.NITRO_PORT ??= "3000";
await import("../.output/server/index.mjs");
