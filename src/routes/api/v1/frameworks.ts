import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/v1/frameworks")({
  server: {
    handlers: {
      GET: async ({ request }) => (await import("@/lib/registry/framework/http.server")).frameworkHttp(request),
    },
  },
});
