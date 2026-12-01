import { createFileRoute } from "@tanstack/react-router";

async function handle({ request, params }: { request: Request; params: { resource: string } }) {
  return (await import("@/lib/registry/on/http.server")).onHttp(request, params.resource);
}

export const Route = createFileRoute("/api/on/$resource")({
  server: { handlers: { GET: handle, PUT: handle } },
});
