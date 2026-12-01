import { createFileRoute } from "@tanstack/react-router";

async function handle(request: Request): Promise<Response> {
  const { registryHttp } = await import("@/lib/registry/http-api.server");
  return registryHttp(request);
}

export const Route = createFileRoute("/api/v1/registry")({
  server: {
    handlers: {
      GET: ({ request }) => handle(request),
      PUT: ({ request }) => handle(request),
      OPTIONS: ({ request }) => handle(request),
    },
  },
});
