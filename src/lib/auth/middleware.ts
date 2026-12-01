import { createMiddleware } from "@tanstack/react-start";

function registryAuthMiddleware(requireAssignment: boolean) {
  return createMiddleware({ type: "function" }).server(async ({ next }) => {
    const { assertSameSiteRequest } = await import("./isolation.server");
    const { requireUserId } = await import("./verify.server");
    assertSameSiteRequest();
    const userId = await requireUserId(undefined, requireAssignment);
    return next({ context: { userId } });
  });
}

export const authMiddleware = registryAuthMiddleware(true);
export const accessStatusMiddleware = registryAuthMiddleware(false);
