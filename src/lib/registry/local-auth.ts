import { authClient, rememberPreviewSession } from "@/lib/auth/client";

function fail(error: { message?: string; code?: string } | null | undefined, fallback: string): Error {
  const code = error?.code ?? "";
  if (code === "INVALID_EMAIL_OR_PASSWORD") return new Error("Почта или пароль не подходят");
  if (code === "USER_ALREADY_EXISTS" || code === "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL") {
    return new Error("Такая почта уже есть. Войдите или укажите другую.");
  }
  if (code === "PASSWORD_TOO_SHORT" || code === "PASSWORD_TOO_LONG") {
    return new Error("Пароль должен быть от 8 до 128 символов");
  }
  if (code === "INVALID_EMAIL") return new Error("Укажите почту в обычном виде");
  return new Error(error?.message || fallback);
}

export async function signInWithPassword(email: string, password: string): Promise<void> {
  const { data, error } = await authClient.signIn.email({ email: email.trim(), password });
  if (error || !data?.token) throw fail(error, "Не удалось войти");
  rememberPreviewSession(data.token);
  await authClient.getSession();
}

export async function signUpWithPassword(name: string, email: string, password: string): Promise<void> {
  const { data, error } = await authClient.signUp.email({
    name: name.trim(),
    email: email.trim(),
    password,
  });
  if (error || !data?.token) throw fail(error, "Не удалось создать учётную запись");
  rememberPreviewSession(data.token);
  await authClient.getSession();
}
