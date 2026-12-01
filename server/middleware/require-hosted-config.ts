function hostedConfigurationReady(): boolean {
  if (process.env.VITE_AUTH_ENABLED !== "true") return false;
  if ((process.env.BETTER_AUTH_SECRET?.trim().length ?? 0) < 32) return false;
  try {
    const database = new URL(process.env.DATABASE_URL?.trim() ?? "");
    const origin = new URL(process.env.BETTER_AUTH_URL?.trim() ?? "");
    return (
      ["postgres:", "postgresql:"].includes(database.protocol) &&
      origin.protocol === "https:" &&
      origin.href === origin.origin + "/"
    );
  } catch {
    return false;
  }
}

export default function requireHostedConfig(_event: unknown, next: () => unknown): unknown {
  if (process.env.VERCEL !== "1" || hostedConfigurationReady()) return next();
  return new Response("Система управления рисками не настроена.", {
    status: 503,
    headers: { "content-type": "text/plain; charset=utf-8", "cache-control": "no-store" },
  });
}
