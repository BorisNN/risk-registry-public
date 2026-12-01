export function limitComparison(limitKnown: boolean, breach: boolean | null, expert: boolean): string {
  if (!limitKnown || breach === null) return "Сравнение не выполнено";
  const base = breach ? "Лимит нарушен" : "В пределах лимита";
  return expert ? `${base}. Экспертная оценка, не расчёт модели.` : base;
}
