/** Доступность BIA в текущем контексте. Чужой процесс без кода этот контекст не блокирует. */

export type BiaProcessRef = { id: string; name: string; code: string };
export type BiaRowRef = { id: number; processId: string; status: string };

export type BiaBanner = {
  code: "unknown-process" | "no-code" | "open-draft" | "no-author" | "no-coded-process";
  title: string;
  body: string;
  processId?: string;
  processName?: string;
  draftId?: number;
};

export function biaGate(input: {
  canAuthor: boolean;
  selectedId?: string;
  processes: BiaProcessRef[];
  rows: BiaRowRef[];
}): { banner: BiaBanner | null; foreignMissing: BiaProcessRef[] } {
  const selected = input.selectedId ? input.processes.find((item) => item.id === input.selectedId) : undefined;
  const foreignMissing = input.processes.filter((item) => !item.code && item.id !== input.selectedId);
  if (input.selectedId && !selected) {
    return {
      banner: {
        code: "unknown-process",
        title: "Процесс недоступен",
        body: "В вашем доступе нет процесса, на который ведёт ссылка. Это не скрывает остальные оценки.",
        processId: input.selectedId,
      },
      foreignMissing,
    };
  }
  if (selected && !selected.code) {
    return {
      banner: {
        code: "no-code",
        title: "У этого процесса нет кода технологического процесса",
        body: `Оценку влияния нельзя создать для «${selected.name}», пока процессу не назначен код. Процессы с кодом эта причина не закрывает.`,
        processId: selected.id,
        processName: selected.name,
      },
      foreignMissing,
    };
  }
  const open = selected
    ? input.rows.find((row) => row.processId === selected.id && row.status !== "approved")
    : undefined;
  if (selected && open) {
    return {
      banner: {
        code: "open-draft",
        title: "Есть незавершённая оценка",
        body: `Для «${selected.name}» уже есть оценка, которая ещё не утверждена. Её можно открыть. Новая поверх неё не создаётся.`,
        processId: selected.id,
        processName: selected.name,
        draftId: open.id,
      },
      foreignMissing,
    };
  }
  if (!input.selectedId && !input.canAuthor) {
    return {
      banner: {
        code: "no-author",
        title: "Создать оценку нельзя",
        body: "У роли нет права автора BIA. Существующие оценки остаются доступны для чтения, если они есть в списке.",
      },
      foreignMissing,
    };
  }
  if (!input.selectedId && input.canAuthor && input.processes.length > 0 && input.processes.every((item) => !item.code)) {
    return {
      banner: {
        code: "no-coded-process",
        title: "Нет процесса с кодом технологического процесса",
        body: "Оценку можно создать после назначения кода нужному процессу. Уже сохранённые оценки при этом не блокируются.",
      },
      foreignMissing,
    };
  }
  return { banner: null, foreignMissing };
}
