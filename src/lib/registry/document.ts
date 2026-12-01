import { exchangeError } from "./exchange-error.ts";

/** Сколько строк одного списка принимается за один вызов. */
export const REGISTRY_ROW_LIMIT = 2000;

export type RegistryDocument = {
  version: 1;
  exportedAt: string;
  processes: Record<string, unknown>[];
  subprocesses: Record<string, unknown>[];
  risks: Record<string, unknown>[];
  controls: Record<string, unknown>[];
  kris: Record<string, unknown>[];
  assets: Record<string, unknown>[];
  ai: Record<string, unknown>[];
  transfers: Record<string, unknown>[];
  incidents: Record<string, unknown>[];
  acceptances: Record<string, unknown>[];
  acceptanceActs: Record<string, unknown>[];
  links: {
    riskProcesses: Record<string, unknown>[];
    controlRisks: Record<string, unknown>[];
    kriRisks: Record<string, unknown>[];
    controlSystems: Record<string, unknown>[];
    assetProcesses: Record<string, unknown>[];
  };
  dictionaries: { kind: string; value: string }[];
  org: { employee: string; unit: string }[];
};

export function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

export function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function rows(value: unknown, name: string): Record<string, unknown>[] {
  if (value == null) return [];
  if (!Array.isArray(value)) throw exchangeError(400, `${name}: ожидался список`);
  if (value.length > REGISTRY_ROW_LIMIT) {
    throw exchangeError(400, `${name}: не больше ${REGISTRY_ROW_LIMIT} строк за один вызов`);
  }
  return value.map((row, index) => {
    if (!row || typeof row !== "object" || Array.isArray(row)) {
      throw exchangeError(400, `${name}: строка ${index + 1} не объект`);
    }
    return row as Record<string, unknown>;
  });
}

/** Код записи. Пустая строка значит «искать по названию или создать». */
export function code(value: unknown): string {
  const id = text(value).trim().slice(0, 40);
  if (id && !/^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/.test(id)) {
    throw exchangeError(400, `Недопустимый код «${id}»`);
  }
  return id;
}

function checkCodes(list: Record<string, unknown>[], ...keys: string[]) {
  for (const row of list) {
    for (const key of keys) {
      if (row[key] !== undefined && row[key] !== null) code(row[key]);
    }
  }
}

/**
 * Разбор документа версии 1.
 * Лишние поля не мешают. Журнал подписей на входе отбрасывается.
 * Отсутствующий список равен пустому: такие строки не удаляют реестр.
 * Недопустимый код отклоняет весь документ до записи в базу.
 */
export function parseRegistryDocument(body: unknown): RegistryDocument {
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw exchangeError(400, "Тело запроса должно быть объектом JSON");
  }
  const doc = body as Record<string, unknown>;
  if (doc.version !== 1) throw exchangeError(400, "Поддерживается только version: 1");
  const links =
    doc.links && typeof doc.links === "object" && !Array.isArray(doc.links) ? (doc.links as Record<string, unknown>) : {};
  const parsed: RegistryDocument = {
    version: 1,
    exportedAt: text(doc.exportedAt),
    processes: rows(doc.processes, "processes"),
    subprocesses: rows(doc.subprocesses, "subprocesses"),
    risks: rows(doc.risks, "risks"),
    controls: rows(doc.controls, "controls"),
    kris: rows(doc.kris, "kris"),
    assets: rows(doc.assets, "assets"),
    ai: rows(doc.ai, "ai"),
    transfers: rows(doc.transfers, "transfers"),
    incidents: rows(doc.incidents, "incidents"),
    acceptances: rows(doc.acceptances, "acceptances"),
    acceptanceActs: [],
    links: {
      riskProcesses: rows(links.riskProcesses, "links.riskProcesses"),
      controlRisks: rows(links.controlRisks, "links.controlRisks"),
      kriRisks: rows(links.kriRisks, "links.kriRisks"),
      controlSystems: rows(links.controlSystems, "links.controlSystems"),
      assetProcesses: rows(links.assetProcesses, "links.assetProcesses"),
    },
    dictionaries: rows(doc.dictionaries, "dictionaries").map((row) => ({
      kind: text(row.kind).slice(0, 40),
      value: text(row.value).slice(0, 300),
    })),
    org: rows(doc.org, "org").map((row) => ({
      employee: text(row.employee).slice(0, 200),
      unit: text(row.unit).slice(0, 200),
    })),
  };
  checkCodes(parsed.processes, "id");
  checkCodes(parsed.subprocesses, "id", "parentId", "parentSubId");
  checkCodes(parsed.risks, "id");
  checkCodes(parsed.controls, "id");
  checkCodes(parsed.kris, "id");
  checkCodes(parsed.assets, "id");
  checkCodes(parsed.ai, "id", "processId");
  checkCodes(parsed.transfers, "id", "riskId");
  checkCodes(parsed.incidents, "id", "riskId");
  checkCodes(parsed.acceptances, "riskId");
  checkCodes(parsed.links.riskProcesses, "riskId", "processId", "subprocessId");
  checkCodes(parsed.links.controlRisks, "controlId", "riskId");
  checkCodes(parsed.links.kriRisks, "kriId", "riskId");
  checkCodes(parsed.links.controlSystems, "controlId", "itId");
  checkCodes(parsed.links.assetProcesses, "assetId", "processId", "subprocessId");
  return parsed;
}
