export const TASK_TYPES = { bia: "BIA", bcp: "Непрерывность", recommendation: "Рекомендация", report: "Сборник 0420721", attestation: "Аттестация контроля", level: "Факты для оценки уровня ЗИ" } as const;
export type TaskKind = keyof typeof TASK_TYPES;
export type OwnerTask = { key: string; kind: TaskKind; target: string; title: string; detail: string; due: string | null; overdue: boolean };
export type OwnerRecommendation = { id: string; title: string; body: string; owner: string; dueOn: string; status: string; riskLevel: string; process: string; history: {
  id: number; status: string; note: string; author: string; createdAt: string;
}[] };
export type RemediationInput = { id: string; status: "В работе" | "Выполнена"; note: string };
