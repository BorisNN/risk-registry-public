import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/owner/inbox")({
  server: { handlers: { GET: async ({ request }) =>
    (await import("@/lib/registry/on/http.server")).onHttp(request, "owner-inbox"),
  } },
});
