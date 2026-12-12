/**
 * Режимы запуска без серверных зависимостей: модуль читают и сервер, и автотесты.
 *
 * Учебный режим (RR-151) включается только явным флагом `VITE_TRAINING_MODE=true`
 * и действует, только если вход выключен (`VITE_AUTH_ENABLED=false`), боевой базы нет
 * и это не рабочая сборка. Без флага общий пользователь dev-user не получает прав,
 * подмена через `rr-training-user` отклоняется, учебные учётные записи не создаются.
 */
type Env = Record<string, string | undefined>;

export const TRAINING_MODE_FLAG = "VITE_TRAINING_MODE";

function value(env: Env, key: string): string {
  return env[key]?.trim() ?? "";
}

export function trainingFlagSet(env: Env = process.env): boolean {
  return value(env, TRAINING_MODE_FLAG) === "true";
}

/** Учебный режим действует: флаг, вход выключен, базы нет, сборка не рабочая. */
export function trainingModeActive(env: Env = process.env): boolean {
  return trainingFlagSet(env)
    && value(env, "VITE_AUTH_ENABLED") === "false"
    && !value(env, "DATABASE_URL")
    && value(env, "NODE_ENV") !== "production";
}

/** Причины, по которым рабочая сборка не должна запускаться. Пустой список — можно. */
export function productionStartupProblems(env: Env = process.env): string[] {
  if (value(env, "NODE_ENV") !== "production") return [];
  const problems: string[] = [];
  if (!value(env, "DATABASE_URL")) {
    problems.push("DATABASE_URL пуста: рабочая сборка не запускается на встроенной базе в памяти");
  }
  if (value(env, "VITE_AUTH_ENABLED") === "false") {
    problems.push("VITE_AUTH_ENABLED=false: рабочая сборка не запускается с выключенным входом");
  }
  return problems;
}

export class UnsafeProductionStartError extends Error {
  readonly problems: string[];
  constructor(problems: string[]) {
    super(`[startup] Запуск остановлен: ${problems.join("; ")}`);
    this.name = "UnsafeProductionStartError";
    this.problems = problems;
  }
}

/** Пишет причину в журнал и бросает ошибку, если рабочая сборка настроена небезопасно. */
export function assertSafeProductionStart(env: Env = process.env, log: (message: string) => void = console.error): void {
  const problems = productionStartupProblems(env);
  if (!problems.length) return;
  const error = new UnsafeProductionStartError(problems);
  log(error.message);
  throw error;
}
