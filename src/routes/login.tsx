import { useState, type FormEvent } from "react";
import { createFileRoute, Navigate } from "@tanstack/react-router";
import { Button, Field, TextInput } from "@/components/ui";
import { listTrainingLogins } from "@/lib/registry/api";
import { signInWithPassword, signUpWithPassword } from "@/lib/registry/local-auth";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/login")({
  loader: () => import.meta.env.DEV && import.meta.env.VITE_TRAINING_MODE === "true"
    && import.meta.env.VITE_AUTH_ENABLED === "false" ? listTrainingLogins() : [],
  component: LoginPage,
});

function LoginPage() {
  const trainingLogins = Route.useLoaderData() ?? [];
  const { user, isPending } = useCurrentUserState();
  const [mode, setMode] = useState<"in" | "up">("in");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (isPending) {
    return (
      <main className="grid min-h-screen place-items-center px-6 text-center">
        <div>
          <p className="font-display text-3xl leading-tight">База рисков и контролей</p>
          <p className="mt-2 text-sm text-muted">Открываем реестр</p>
        </div>
      </main>
    );
  }
  if (user) return <Navigate to="/" />;

  async function enter(nextEmail: string, nextPassword: string) {
    setBusy(true);
    setError("");
    try {
      await signInWithPassword(nextEmail, nextPassword);
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось войти");
      setBusy(false);
    }
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (mode === "in") {
      await enter(email, password);
      return;
    }
    if (name.trim().length < 2) {
      setError("Укажите имя");
      return;
    }
    if (password.length < 8) {
      setError("Пароль должен быть не короче 8 символов");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await signUpWithPassword(name, email, password);
      window.location.assign("/");
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось создать учётную запись");
      setBusy(false);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-6 py-16">
      <div className="w-full max-w-md">
        <p className="text-sm font-medium text-muted">Общий реестр</p>
        <h1 className="mt-2 text-3xl leading-tight">База рисков и контролей</h1>
        <p className="mt-3 text-sm text-muted">
          Войдите в учётную запись или зарегистрируйтесь. Доступные действия определяются вашей ролью.
        </p>

        {trainingLogins.length ? (
          <div className="mt-8 grid gap-3 sm:grid-cols-2">
            {trainingLogins.map((account) => (
              <TestCard
                key={account.email}
                title={account.name}
                detail={account.role}
                email={account.email}
                password={account.password}
                disabled={busy}
                onClick={() => enter(account.email, account.password)}
              />
            ))}
          </div>
        ) : null}

        <form onSubmit={submit} className="mt-8 grid gap-4">
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode("in")}
              className={mode === "in" ? "h-11 rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg" : "h-11 rounded-sm bg-surface px-4 text-sm text-muted"}
            >
              Войти
            </button>
            <button
              type="button"
              onClick={() => setMode("up")}
              className={mode === "up" ? "h-11 rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg" : "h-11 rounded-sm bg-surface px-4 text-sm text-muted"}
            >
              Создать учётную запись
            </button>
          </div>
          {mode === "up" ? (
            <Field label="Имя">
              <TextInput value={name} autoComplete="name" onChange={(event) => setName(event.target.value)} required />
            </Field>
          ) : null}
          <Field label="Почта">
            <TextInput
              type="email"
              value={email}
              autoComplete="username"
              onChange={(event) => setEmail(event.target.value)}
              required
            />
          </Field>
          <Field label="Пароль" hint={mode === "up" ? "Не короче 8 символов" : undefined}>
            <TextInput
              type="password"
              value={password}
              autoComplete={mode === "up" ? "new-password" : "current-password"}
              onChange={(event) => setPassword(event.target.value)}
              required
              minLength={8}
            />
          </Field>
          {error ? <p className="text-sm text-danger">{error}</p> : null}
          <Button type="submit" disabled={busy}>
            {busy ? "Подождите…" : mode === "up" ? "Создать и войти" : "Войти"}
          </Button>
        </form>

        <p className="mt-8 text-sm text-muted">
          Корпоративный вход пока не подключён. Используйте почту и пароль.
        </p>
      </div>
    </main>
  );
}

function TestCard({
  title,
  detail,
  email,
  password,
  disabled,
  onClick,
}: {
  title: string;
  detail: string;
  email: string;
  password: string;
  disabled: boolean;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="rounded-xl border border-line bg-surface p-4 text-left transition-colors duration-150 hover:bg-accent-soft disabled:opacity-50"
    >
      <span className="block text-sm font-medium">{title}</span>
      <span className="mt-1 block text-xs text-muted">{detail}</span>
      <span className="mt-3 block font-mono text-xs">{email}</span>
      <span className="mt-1 block font-mono text-xs text-muted">{password}</span>
    </button>
  );
}

