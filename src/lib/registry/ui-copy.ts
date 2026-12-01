/** Подписи и ссылки отчётов: тип и идентификатор задаются рядом со строкой, а не вычитываются из текста. */

export type ReportKind = "process" | "risk" | "control" | "kri";
export type ReportLink = { kind: ReportKind; id: string; focus?: string } | null;

const ORPHAN_KIND: Record<string, ReportKind | undefined> = {
  "Риск без процесса": "risk",
  "Контроль без риска": "control",
  "Индикатор без риска": "kri",
  "Процесс без подразделения": "process",
};

const QUALITY_LABELS: Record<string, string> = {
  owner: "Владелец",
  executor: "Исполнитель",
  frequency: "Периодичность",
  unit: "Подразделение",
  scope: "Периметр",
  review: "Следующий пересмотр",
  processes: "Процессы",
  risks: "Риски",
  controls: "Контроли",
};

export function qualityLabel(value: string): string {
  if (QUALITY_LABELS[value]) return QUALITY_LABELS[value];
  if (/^[a-z0-9_]+$/.test(value)) return "Реквизит";
  return value;
}

function idOf(value: string | undefined): string {
  const text = (value ?? "").trim();
  if (!text || text === "—") return "";
  return text;
}

function link(kind: ReportKind, id: string, focus = ""): ReportLink {
  if (!id) return null;
  return focus ? { kind, id, focus } : { kind, id };
}

export function reportLinks(tableId: string, rows: string[][]): ReportLink[][] {
  return rows.map((row) => {
    const blank = row.map(() => null as ReportLink);
    if (tableId === "map") {
      const processId = idOf(row[0]);
      const subId = idOf(row[3]);
      blank[0] = link("process", processId);
      blank[1] = link("process", processId);
      if (processId && subId) {
        blank[3] = link("process", processId, subId);
        blank[4] = link("process", processId, subId);
      }
      return blank;
    }
    if (tableId === "matrix") {
      const id = idOf(row[0]);
      blank[0] = link("risk", id);
      blank[1] = link("risk", id);
      return blank;
    }
    if (tableId === "controls") {
      const id = idOf(row[0]);
      blank[0] = link("control", id);
      blank[1] = link("control", id);
      return blank;
    }
    if (tableId === "kpi") {
      const id = idOf(row[0]);
      blank[0] = link("kri", id);
      blank[1] = link("kri", id);
      return blank;
    }
    if (tableId === "special" && row[0] === "Процесс") {
      const id = idOf(row[1]);
      blank[1] = link("process", id);
      blank[2] = link("process", id);
      return blank;
    }
    if (tableId === "orphans") {
      const kind = ORPHAN_KIND[row[0] ?? ""];
      const id = idOf(row[1]);
      if (kind && id) {
        blank[1] = link(kind, id);
        blank[2] = link(kind, id);
      }
      return blank;
    }
    return blank;
  });
}
