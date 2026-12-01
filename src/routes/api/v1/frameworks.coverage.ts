import { createFileRoute } from "@tanstack/react-router";

async function handle({ request }: { request: Request }) {
  return (await import("@/lib/registry/framework/coverage-http.server")).coverageHttp(request);
}

export const Route = createFileRoute("/api/v1/frameworks/coverage")({
  server: { handlers: { GET: handle, POST: handle, PATCH: handle, DELETE: handle } },
});
