import { createAuthClient } from "better-auth/react";

export const authClient = createAuthClient();
export const authEnabled = import.meta.env.VITE_AUTH_ENABLED !== "false";

export async function signOut(redirectTo = "/login"): Promise<void> {
  const { error } = await authClient.signOut();
  if (error) throw new Error(error.message ?? "Не удалось выйти");
  window.location.assign(redirectTo);
}
