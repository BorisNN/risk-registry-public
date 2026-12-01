/**
 * Контракт связанных карточек. Модуль без алиасов `@/` — его грузят тесты напрямую.
 * Временный ключ черновика никогда не является серверным идентификатором.
 */

export type CardMode = "page" | "modal";

export type SavePlan =
  | { mode: "save-and-link"; touchesSource: false }
  | { mode: "local-draft"; touchesSource: false };

export type StepRef = { kind: string; id?: string; draftKey?: string };

export type PlaceDecision = "unify" | "keep";

export type Place = {
  id: string;
  file: string;
  from: string;
  to: string;
  relation: string;
  decision: PlaceDecision;
  reason: string;
};

export function anchorPayload(anchor: {
  kind: string;
  controlId?: string;
  riskId?: string;
  processId?: string;
  subprocessId?: string;
  itId?: string;
  assetId?: string;
  kriId?: string;
  assetKind?: string;
}) {
  return {
    kind: anchor.kind,
    controlId: anchor.controlId ?? "",
    riskId: anchor.riskId ?? "",
    processId: anchor.processId ?? "",
    subprocessId: anchor.subprocessId ?? "",
    itId: anchor.itId ?? "",
    assetId: anchor.assetId ?? "",
    kriId: anchor.kriId ?? "",
    assetKind: anchor.assetKind ?? "",
  };
}

/** Сохранённый источник создаёт объект и связь атомарно и сам не перезаписывается. */
export function planRelatedSave(sourcePersisted: boolean): SavePlan {
  if (sourcePersisted) return { mode: "save-and-link", touchesSource: false };
  return { mode: "local-draft", touchesSource: false };
}

export function nameHints(query: string, rows: { id: string; name: string }[]) {
  const needle = query.trim().toLowerCase();
  if (needle.length < 2) return [];
  return rows
    .filter((row) => {
      const name = row.name.trim().toLowerCase();
      return name === needle || name.includes(needle) || row.id.toLowerCase().includes(needle);
    })
    .slice(0, 5);
}

/** Совпадение названия не объединяет записи. */
export function shouldMergeByName() {
  return false;
}

/** Пока правка не сохранена, версия остаётся той, с которой пользователь начал. */
export function keepStamp(loaded: string, server: string, dirty: boolean) {
  if (dirty) return loaded;
  return server || loaded;
}

export function identityAfterSave(previousId: string, savedId: string) {
  if (!savedId) throw new Error("Сервер не вернул идентификатор");
  if (previousId && previousId !== savedId) {
    throw new Error("Повторное сохранение не должно создавать другую запись");
  }
  return savedId;
}

export function isDraftKey(value: string) {
  return value.startsWith("draft-");
}

export function isServerId(value: string) {
  return /^[A-Z]{2,6}-\d+$/.test(value);
}

export function makeRequestKey() {
  const raw = `anch${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return raw.replace(/[^A-Za-z0-9_-]/g, "").slice(0, 80);
}

export function makeDraftKey() {
  return `draft-${makeRequestKey()}`;
}

export function existingStep(steps: StepRef[], target: StepRef) {
  return steps.findIndex((step) => {
    if (target.draftKey && step.draftKey && step.draftKey === target.draftKey) return true;
    if (!target.draftKey && !step.draftKey && target.id && step.kind === target.kind && step.id === target.id) return true;
    return false;
  });
}

export function dependentWarning(count: number) {
  if (count < 1) return null;
  if (count === 1) return "Есть черновик связанного объекта. После отмены он не будет создан.";
  return `Есть черновики связанных объектов (${count}). После отмены они не будут созданы.`;
}

/** Область связи риска не читает скрытый выбор блока ресурсов. */
export function riskLinkScope(riskSubprocessId: string, resourceSubprocessId: string) {
  return { subprocessId: riskSubprocessId, ignoresResourceScope: riskSubprocessId !== resourceSubprocessId || true };
}

export function canMutate(allows: Record<string, boolean> | undefined, isAdmin: boolean, action: "view" | "edit" | "archive" | "mark") {
  if (isAdmin) return true;
  const key = action === "view" ? "view" : action === "edit" ? "act.edit" : action === "archive" ? "act.archive" : "act.mark";
  if (action === "view") return Boolean(allows && Object.keys(allows).some((item) => item.startsWith("view.") && allows[item]));
  return Boolean(allows?.[key]);
}

export const PLACES: Place[] = [
  { id: "processes-registry-risk", file: "src/routes/processes.index.tsx", from: "process", to: "risk", relation: "risk_links", decision: "unify", reason: "Раскрытие реестра: открыть, привязать и создать риск без входа в редактор." },
  { id: "processes-registry-it", file: "src/routes/processes.index.tsx", from: "process", to: "it", relation: "it_links", decision: "unify", reason: "Имя системы открывает карточку ресурса." },
  { id: "processes-registry-os", file: "src/routes/processes.index.tsx", from: "process", to: "os", relation: "os_links", decision: "unify", reason: "Имя внешнего исполнителя открывает карточку ресурса." },
  { id: "processes-registry-sub", file: "src/routes/processes.index.tsx", from: "process", to: "subprocess", relation: "hierarchy", decision: "unify", reason: "Подпроцесс открывает процесс с выделением этого элемента." },
  { id: "process-editor-risk", file: "src/components/process-editor.tsx", from: "process", to: "risk", relation: "risk_links", decision: "unify", reason: "Полная карточка риска и отдельный выбор всего процесса или подпроцесса." },
  { id: "process-editor-it", file: "src/components/process-editor.tsx", from: "process", to: "it", relation: "it_links", decision: "unify", reason: "Создание системы — полная карточка, не только название." },
  { id: "process-editor-os", file: "src/components/process-editor.tsx", from: "process", to: "os", relation: "os_links", decision: "unify", reason: "Создание внешнего исполнителя — полная карточка." },
  { id: "process-editor-unit", file: "src/components/process-editor.tsx", from: "process", to: "dictionary", relation: "unit", decision: "keep", reason: "Подразделение — справочное значение, не сущность с карточкой." },
  { id: "process-dependencies", file: "src/components/process-dependencies.tsx", from: "process", to: "process", relation: "depends_on", decision: "unify", reason: "Открываются обе карточки. Обратная зависимость сама не создаётся." },
  { id: "risk-editor-process", file: "src/components/risk-editor.tsx", from: "risk", to: "process", relation: "risk_links", decision: "unify", reason: "Открытие и создание процесса — полная карточка." },
  { id: "risk-editor-control", file: "src/components/risk-editor.tsx", from: "risk", to: "control", relation: "control_links", decision: "unify", reason: "Создание контроля использует ту же форму, что самостоятельная карточка." },
  { id: "risk-editor-kri", file: "src/components/risk-editor.tsx", from: "risk", to: "kri", relation: "kri_links", decision: "unify", reason: "Индикатор открывается и создаётся полной карточкой." },
  { id: "risk-editor-incident", file: "src/components/risk-editor.tsx", from: "risk", to: "incident", relation: "shown on card", decision: "keep", reason: "Инцидент на карточке риска только открывается. Новую связь инцидента из риска модель не добавляет." },
  { id: "controls-registry", file: "src/routes/controls.index.tsx", from: "registry", to: "control", relation: "self", decision: "unify", reason: "Собственная карточка на /controls/$id. Прежний ?card= перенаправляется." },
  { id: "control-editor-risk", file: "src/components/control-editor.tsx", from: "control", to: "risk", relation: "control_links", decision: "unify", reason: "Открыть, привязать, создать полную карточку и отвязать." },
  { id: "control-editor-it", file: "src/components/control-editor.tsx", from: "control", to: "it", relation: "control_it_links", decision: "unify", reason: "Система открывается, привязывается и создаётся полной карточкой." },
  { id: "control-editor-process", file: "src/components/control-editor.tsx", from: "control", to: "process", relation: "indirect via risk", decision: "keep", reason: "Процесс показывается как косвенный через риск и не становится прямой связью." },
  { id: "kri-risk", file: "src/routes/kri.tsx", from: "kri", to: "risk", relation: "kri_links", decision: "unify", reason: "Имя риска открывается. Новый риск — полная карточка, не заготовка по названию." },
  { id: "asset-process", file: "src/routes/assets.tsx", from: "asset", to: "process", relation: "it_links/os_links", decision: "unify", reason: "Процесс открывается и создаётся полной карточкой." },
  { id: "asset-control", file: "src/routes/assets.tsx", from: "it", to: "control", relation: "control_it_links", decision: "unify", reason: "Контроль открывается и создаётся полной карточкой." },
  { id: "incidents-risk", file: "src/routes/incidents.tsx", from: "incident", to: "risk", relation: "incident.risk_id", decision: "keep", reason: "Связь уже открывает риск. Создание риска из инцидента остаётся сценарием карточки инцидента, без новой бизнес-связи." },
  { id: "bia-process", file: "src/routes/bia.tsx", from: "bia", to: "process", relation: "bia.process_id", decision: "keep", reason: "Ссылка уже ведёт на точный процесс. Версия BIA открывается параметром id." },
  { id: "bcp-process", file: "src/routes/bcp.tsx", from: "bcp", to: "process", relation: "plan processes", decision: "keep", reason: "Процессы плана уже открываются по идентификатору." },
  { id: "stress-process", file: "src/routes/stress.tsx", from: "stress", to: "process", relation: "scenario processes", decision: "keep", reason: "Процессы сценария уже открываются. Прогон открывается параметром run." },
  { id: "acceptance", file: "src/routes/acceptances.tsx", from: "acceptance", to: "risk", relation: "document risks", decision: "keep", reason: "Документ открывается параметром card. Новых связей не добавляем." },
  { id: "recommendations", file: "src/routes/recommendations.tsx", from: "recommendation", to: "process/audit/line", relation: "recommendation links", decision: "keep", reason: "Переходы уже помечены как связанные и ведут на точные карточки." },
  { id: "plan-signals", file: "src/routes/plan.tsx", from: "signal", to: "process/audit/line", relation: "audit signals", decision: "keep", reason: "Сигналы уже открывают точные объекты. Инциденты в сигнале остаются списком кодов без отдельной карточки в этой строке." },
  { id: "audits", file: "src/routes/audits.$id.tsx", from: "audit", to: "process/recommendation", relation: "audit scope", decision: "keep", reason: "Проверка уже открывает процесс и рекомендацию по идентификатору." },
  { id: "universe", file: "src/routes/universe.tsx", from: "universe", to: "process/audit", relation: "scores", decision: "keep", reason: "Строка вселенной уже открывает процесс и проверку." },
  { id: "transfers", file: "src/routes/transfers.tsx", from: "transfer", to: "risk", relation: "transfer.risk_id", decision: "keep", reason: "Передача открывает риск. Это не связь процесса." },
  { id: "expertise", file: "src/routes/expertise.tsx", from: "expert request", to: "risk/process", relation: "subject", decision: "keep", reason: "Предмет заявки уже открывается связанной карточкой." },
  { id: "assess-wizard", file: "src/components/assess-wizard.tsx", from: "assessment", to: "risk/control/process", relation: "wizard draft", decision: "keep", reason: "Мастер самооценки — отдельная бизнес-процедура с собственным черновиком, не реестр карточек." },
  { id: "import-merge", file: "src/lib/registry/store.ts", from: "workbook", to: "named rows", relation: "import", decision: "keep", reason: "Импорт по-прежнему узнаёт строки книги. Ручное создание в интерфейсе по названию не сливает записи." },
];

export const REGISTRIES = [
  { id: "processes", open: "route /processes/$id", create: "route /processes/new", related: "modal", note: "Фильтры и раскрытие восстанавливаются при возврате." },
  { id: "risks", open: "route /risks/$id", create: "route /risks/new", related: "modal", note: "Уже было маршрутом. Модальный режим больше не уводит на маршрут." },
  { id: "controls", open: "route /controls/$id", create: "route /controls/new", related: "modal", note: "/controls?card=ID перенаправляется на /controls/$id." },
  { id: "kri", open: "address /kri?card=ID", create: "same screen", related: "modal", note: "Отдельный сегмент маршрута не вводился: идентификатор уже устойчив в query. Форма та же, что в модальном окне." },
  { id: "assets", open: "address /assets?card=kind:ID", create: "same screen", related: "modal", note: "Идентификатор несёт вид ресурса. Отдельный путь сломал бы вид it|os, поэтому адресом остаётся query." },
] as const;
