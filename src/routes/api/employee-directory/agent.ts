import { createFileRoute } from "@tanstack/react-router";

export const Route = createFileRoute("/api/employee-directory/agent")({
  server: {
    handlers: {
      POST: async ({ request }) => (await import("@/lib/registry/employee-sync.server")).receiveEmployeeAgentSnapshot(request),
    },
  },
});
