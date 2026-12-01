import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/employee-directory/schedule")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/lib/registry/employee-sync.server")).runScheduledEmployeeSync(request),
    },
  },
});
