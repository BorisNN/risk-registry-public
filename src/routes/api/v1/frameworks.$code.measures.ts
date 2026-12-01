import { createFileRoute } from "@tanstack/react-router";

async function handle(request: Request, code: string) {
  return (await import("@/lib/registry/framework/http.server")).frameworkHttp(request, code);
}

export const Route = createFileRoute("/api/v1/frameworks/$code/measures")({
  server: {
    handlers: {
      GET: ({ request, params }) => handle(request, params.code),
      PUT: ({ request, params }) => handle(request, params.code),
    },
  },
});
