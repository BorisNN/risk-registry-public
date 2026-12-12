import { createMiddleware, createStart } from "@tanstack/react-start";

const requestContext = createMiddleware().server(async ({ request, next }) => {
  const { withRequest } = await import("./lib/request-context.server");
  return withRequest(request, next);
});

export const startInstance = createStart(() => ({ requestMiddleware: [requestContext] }));
