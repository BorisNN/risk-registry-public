export const TREATMENTS = [
  {
    id: "avoid",
    title: "Избежание",
    text: "Отказ от деятельности, создающей риск. Укажите её в комментарии.",
  },
  {
    id: "reduce",
    title: "Снижение",
    text: "Применение контролей для снижения вероятности или последствий риска.",
  },
  {
    id: "accept",
    title: "Принятие",
    text: "Сохранение риска на согласованном уровне. Заполните форму принятия риска.",
  },
  {
    id: "transfer",
    title: "Передача",
    text: "Передача части риска контрагенту. Укажите договор и условия передачи.",
  },
] as const;

export type TreatmentId = (typeof TREATMENTS)[number]["id"];

export function parseTreatments(value: string): TreatmentId[] {
  const allowed = new Set<string>(TREATMENTS.map((item) => item.id));
  const legacy: Record<string, TreatmentId> = {
    снижение: "reduce",
    передача: "transfer",
    принятие: "accept",
    уклонение: "avoid",
    избежание: "avoid",
    отказ: "avoid",
  };
  const ids: TreatmentId[] = [];
  for (const part of value.split(/[,;\s]+/)) {
    const raw = part.trim().toLowerCase();
    const id = allowed.has(raw) ? (raw as TreatmentId) : legacy[raw];
    if (!id || ids.includes(id)) continue;
    ids.push(id);
  }
  return ids;
}

export function treatmentTitle(id: string): string {
  const many = parseTreatments(id);
  if (many.length) return many.map((item) => TREATMENTS.find((row) => row.id === item)?.title ?? "").filter(Boolean).join(", ");
  return TREATMENTS.find((item) => item.id === id)?.title ?? "";
}

export const PROBABILITY = [
  { n: 1, label: "Очень низкая" },
  { n: 2, label: "Низкая" },
  { n: 3, label: "Средняя" },
  { n: 4, label: "Высокая" },
  { n: 5, label: "Очень высокая" },
] as const;

export const IMPACT = [
  { n: 1, label: "Незначительный" },
  { n: 2, label: "Низкий" },
  { n: 3, label: "Умеренный" },
  { n: 4, label: "Существенный" },
  { n: 5, label: "Критический" },
] as const;

export function riskScore(probability: number, impact: number): number {
  if (probability < 1 || impact < 1) return 0;
  return probability * impact;
}

export function scoreLevel(score: number): string {
  if (score <= 0) return "";
  if (score <= 4) return "Низкий";
  if (score <= 9) return "Средний";
  if (score <= 16) return "Высокий";
  return "Критический";
}

export const TRANSFER_KINDS = ["Страхование", "Аутсорсинг", "Хеджирование", "Иное"] as const;

export const SIGN_ROLES = [
  { role: "prepared", action: "подготовил", label: "Подготовил", hint: "Должность и имя" },
  { role: "owner", action: "утверждаю", label: "Владелец риска", hint: "Утверждаю" },
  { role: "sur", action: "ознакомлен", label: "Руководитель СУРиВК", hint: "Ознакомлен" },
  { role: "ceo", action: "утверждаю", label: "ЕИО", hint: "Утверждаю" },
] as const;

