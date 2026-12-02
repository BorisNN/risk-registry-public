import { createFileRoute } from "@tanstack/react-router";
import { auth } from "@/lib/auth/server";
import { registryDemoEnabled } from "@/lib/env.server";

function handleAuth(request: Request): Promise<Response> | Response {
  if (registryDemoEnabled()) {
    const path = new URL(request.url).pathname;
    const allowed =
      (request.method === "GET" && path === "/api/auth/get-session") ||
      (request.method === "POST" &&
        (path === "/api/auth/sign-in/email" || path === "/api/auth/sign-out"));
    if (!allowed) return new Response(null, { status: 404 });
  }
  return auth.handler(request);
}

export const Route = createFileRoute("/api/auth/$")({
  server: {
    handlers: {
      GET: ({ request }) => handleAuth(request),
      POST: ({ request }) => handleAuth(request),
    },
  },
});
