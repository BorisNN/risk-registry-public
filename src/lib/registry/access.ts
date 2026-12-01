import { effectiveAfter } from "./effect.ts";

export const APP_ROLES = [
  {
    id: "owner",
    title: "Владелец риска",
    text: "Ведёт процессы и риски, проводит самооценку. Может перемещать записи в архив.",
  },
  {
    id: "sur",
    title: "Сотрудник СУРиВК",
    text: "Готовит планы и результаты проверок, ведёт рекомендации и переоценку риска. Передаёт результаты руководителю СУРиВК на согласование.",
  },
  {
    id: "sur_head",
    title: "Руководитель СУРиВК",
    text: "Утверждает годовой план проверок и его корректировки, планы тестирования, итоги проверок и закрытие рекомендаций. Может подать и утвердить годовой план самостоятельно. Возвращает материалы на доработку с замечаниями.",
  },
  {
    id: "auditor",
    title: "Аудитор",
    text: "Проводит независимую оценку контролей. Оценка аудита хранится отдельно от результатов проверок СУРиВК.",
  },
  {
    id: "eio",
    title: "ЕИО",
    text: "Просматривает реестр, оценивает контроли и согласует принятие рисков. Видит планы и итоги проверок.",
  },
] as const;

export type AppRole = (typeof APP_ROLES)[number]["id"];

export const GRANT_KEYS = [
  { key: "view.home", group: "Разделы", label: "Рабочее место" },
  { key: "view.assess", group: "Разделы", label: "Самооценка" },
  { key: "view.processes", group: "Разделы", label: "Процессы" },
  { key: "view.risks", group: "Разделы", label: "Риски" },
  { key: "view.controls", group: "Разделы", label: "Контроли" },
  { key: "view.transfers", group: "Разделы", label: "Передача" },
  { key: "view.incidents", group: "Разделы", label: "Инциденты" },
  { key: "view.kri", group: "Разделы", label: "Индикаторы" },
  { key: "view.assets", group: "Разделы", label: "Ресурсы" },
  { key: "view.universe", group: "Разделы", label: "Мониторинг процессов и контролей" },
  { key: "view.reports", group: "Разделы", label: "Аналитика и выгрузки" },
  { key: "view.quality", group: "Разделы", label: "Качество" },
  { key: "view.exchange", group: "Разделы", label: "Шаблон" },
  { key: "act.report_confirm_rows", group: "Доступ по процессам", label: "Подтверждать свои строки 0420721" },
  { key: "act.recommendation_remediate", group: "Доступ по процессам", label: "Отмечать исполнение своих рекомендаций" },
  { key: "act.report_pack.final", group: "ОН и стандарты", label: "Утверждать сборник 0420721" },
  { key: "view.bcp", group: "ОН и стандарты", label: "Просматривать планы непрерывности" },
  { key: "act.bcp", group: "ОН и стандарты", label: "Вести планы непрерывности" },
  { key: "act.bcp.approve", group: "ОН и стандарты", label: "Утверждать планы непрерывности" },
  { key: "view.appetite", group: "ОН и стандарты", label: "Просматривать риск-аппетит и сигналы" },
  { key: "act.appetite", group: "ОН и стандарты", label: "Готовить риск-аппетит и закрывать сигналы" },
  { key: "act.appetite.approve", group: "ОН и стандарты", label: "Утверждать риск-аппетит" },
  { key: "act.kri_fact", group: "Доступ по процессам", label: "Регистрировать фактические значения КИР" },
  { key: "view.bia", group: "ОН и стандарты", label: "Просматривать оценки влияния на бизнес" },
  { key: "act.bia", group: "ОН и стандарты", label: "Готовить или проверять BIA в пределах роли" },
  { key: "act.bia.approve", group: "ОН и стандарты", label: "Утверждать BIA высокой критичности" },
  { key: "act.on_thresholds.approve", group: "ОН и стандарты", label: "Утверждать пороги операционной надёжности" },
  { key: "view.on_report", group: "ОН и стандарты", label: "Просматривать данные операционной надёжности" },
  { key: "act.on_report", group: "ОН и стандарты", label: "Вести данные операционной надёжности" },
  { key: "act.framework", group: "ОН и стандарты", label: "Вести покрытие мер стандартов" },
  { key: "view.framework", group: "ОН и стандарты", label: "Просматривать меры стандартов" },
  { key: "view.refs", group: "Разделы", label: "Справочники" },
  { key: "view.roles", group: "Разделы", label: "Роли и архив" },
  { key: "act.edit", group: "Действия", label: "Изменять записи" },
  { key: "act.archive", group: "Действия", label: "Убирать в архив" },
  { key: "act.assess", group: "Действия", label: "Проводить самооценку" },
  { key: "act.accept", group: "Действия", label: "Фиксировать акцепт" },
  { key: "act.reassess", group: "Действия", label: "Переоценка СУР" },
  { key: "act.mark", group: "Действия", label: "Оценка контролей: СУР и аудит" },
  { key: "act.incident_downtime", group: "Доступ по процессам", label: "Регистрировать простои и деградацию своих процессов" },
  { key: "act.incident", group: "Действия", label: "Вести инциденты" },
  { key: "act.control_attest", group: "Доступ по процессам", label: "Аттестовать свои контроли" },
  { key: "view.audit_results_own", group: "Доступ по процессам", label: "Просматривать итоги проверок по назначенным процессам" },
  { key: "view.plan", group: "План СУРиВК", label: "Просматривать планы и тематические проверки" },
  { key: "act.review", group: "План СУРиВК", label: "Утверждать планы, итоги проверок и закрытие рекомендаций" },
  { key: "act.plan", group: "План СУРиВК", label: "Собирать план проверок" },
] as const;

export type GrantKey = (typeof GRANT_KEYS)[number]["key"];

const OWNER: GrantKey[] = [
  "act.report_confirm_rows", "act.recommendation_remediate",
  "view.bcp", "act.bcp",
  "view.bia", "act.bia", "act.kri_fact",
  "view.home", "view.framework", "view.assess", "view.processes", "view.risks", "view.controls", "view.transfers",
  "view.incidents", "view.kri", "view.assets", "view.reports", "view.quality",
  "act.edit", "act.archive", "act.assess", "act.accept", "act.incident", "act.incident_downtime", "act.control_attest",
];

const SUR: GrantKey[] = [
  "view.bcp", "act.bcp",
  "view.appetite", "act.appetite", "act.kri_fact",
  "view.bia", "act.bia",
  "view.home", "view.on_report", "act.on_report", "view.framework", "act.framework", "view.assess", "view.processes", "view.risks", "view.controls", "view.transfers",
  "view.incidents", "view.kri", "view.assets", "view.universe", "view.reports", "view.quality", "view.exchange", "view.refs",
  "act.edit", "act.archive", "act.assess", "act.accept", "act.reassess", "act.incident", "act.plan", "view.plan",
];

const AUDITOR: GrantKey[] = [
  "view.bcp",
  "view.appetite",
  "view.bia",
  "view.home", "view.on_report", "view.framework", "view.processes", "view.risks", "view.controls", "view.transfers",
  "view.incidents", "view.kri", "view.assets", "view.reports",
  "act.mark", "view.plan",
];

const EIO: GrantKey[] = [
  "act.report_pack.final",
  "view.bcp", "act.bcp.approve",
  "view.appetite", "act.appetite.approve",
  "view.bia", "act.bia.approve", "act.on_thresholds.approve",
  "view.home", "view.on_report", "view.framework", "view.assess", "view.processes", "view.risks", "view.controls", "view.transfers",
  "view.incidents", "view.kri", "view.assets", "view.universe", "view.reports", "view.quality",
  "view.exchange", "view.refs", "view.roles",
  "act.accept", "act.mark", "view.plan",
];

export const DEFAULT_GRANTS: Record<AppRole, GrantKey[]> = {
  owner: OWNER,
  sur: SUR,
  sur_head: [...SUR, "view.roles", "act.review", "act.bcp.approve"],
  auditor: AUDITOR,
  eio: EIO,
};

export function isAppRole(value: string): value is AppRole {
  return APP_ROLES.some((item) => item.id === value);
}

export function roleTitle(role: string): string {
  return APP_ROLES.find((item) => item.id === role)?.title ?? "Владелец риска";
}

export type AuditPlanAbility = "view.plan" | "act.plan" | "act.review";

export function isAuditPlanAbility(key: string): key is AuditPlanAbility {
  return key === "view.plan" || key === "act.plan" || key === "act.review";
}

export function isRoleGrantConfigurable(role: AppRole, key: string): boolean {
  if (key === "act.report_confirm_rows" || key === "act.recommendation_remediate") return role === "owner";
  if (key === "act.report_pack.final") return role === "eio";
  if (key === "act.bcp.approve") return role === "eio" || role === "sur_head";
  if (key === "act.bcp") return role === "owner" || role === "sur" || role === "sur_head";
  if (key === "act.appetite.approve") return role === "eio";
  if (key === "view.appetite") return role !== "owner";
  if (key === "act.appetite") return role === "sur" || role === "sur_head";
  if (key === "act.kri_fact") return role === "owner" || role === "sur" || role === "sur_head";
  if (key === "act.bia.approve" || key === "act.on_thresholds.approve") return role === "eio";
  if (key === "act.bia") return role === "owner" || role === "sur" || role === "sur_head";
  if (key === "view.on_report") return role !== "owner";
  if (key === "act.framework" || key === "act.on_report") return role === "sur" || role === "sur_head";
  if (key === "view.audit_results_own" || key === "act.control_attest" || key === "act.incident_downtime") return role === "owner";
  return role !== "owner" || !isAuditPlanAbility(key);
}

export function canAccessAuditPlan(
  access: { isAdmin: boolean; role: AppRole; allows: Record<string, boolean> } | undefined,
  ability: AuditPlanAbility,
): boolean {
  if (!access) return false;
  if (access.isAdmin) return true;
  if (access.role === "owner" || !access.allows["view.plan"]) return false;
  if (ability === "view.plan") return true;
  if (ability === "act.review" && access.role !== "sur_head") return false;
  return (access.role === "sur" || access.role === "sur_head") && Boolean(access.allows[ability]);
}

export function canReadRecommendations(access: Parameters<typeof canAccessAuditPlan>[0]) {
  return canAccessAuditPlan(access, "view.plan") || Boolean(access?.allows["view.universe"]);
}

export function canReadOnJournal(access: Parameters<typeof canAccessAuditPlan>[0]) {
  return Boolean(access?.isAdmin || (access?.allows["view.on_report"] && ["sur", "sur_head", "eio"].includes(access.role)));
}

export function canAccessLevels(access: Parameters<typeof canAccessAuditPlan>[0]) {
  return Boolean(access?.isAdmin || (access && (access.role === "owner" ? access.allows["view.processes"] : access.allows["view.on_report"])));
}

export function onAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const read = Boolean(access?.isAdmin || (access && access.role !== "owner" && access.allows["view.on_report"]));
  const write = Boolean(access?.isAdmin || (read && access && (access.role === "sur" || access.role === "sur_head") && access.allows["act.on_report"]));
  return { read, write, catalog: Boolean(access?.isAdmin) };
}

export function controlAttestationScope(
  access: Parameters<typeof canAccessAuditPlan>[0],
): "owner" | "oversight" | null {
  if (!access) return null;
  if (access.isAdmin) return "oversight";
  if (!access.allows["view.controls"] || !access.allows["view.processes"]) return null;
  if (access.role === "owner" && access.allows["act.control_attest"]) return "owner";
  return access.role === "sur" || access.role === "sur_head" || access.role === "auditor" ? "oversight" : null;
}

export function canAccessAssignedAuditResults(
  access: Parameters<typeof canAccessAuditPlan>[0],
): boolean {
  return access?.role === "owner" && Boolean(access.allows["view.audit_results_own"]);
}

export function defaultGrantRows(): { role: AppRole; key: GrantKey; allowed: boolean }[] {
  const rows: { role: AppRole; key: GrantKey; allowed: boolean }[] = [];
  for (const role of APP_ROLES) {
    const allowed = new Set<string>(DEFAULT_GRANTS[role.id]);
    for (const item of GRANT_KEYS) {
      rows.push({ role: role.id, key: item.key, allowed: allowed.has(item.key) });
    }
  }
  return rows;
}

export function levelRank(level: string): number {
  const value = level.toLowerCase();
  if (value.includes("крит")) return 4;
  if (value.includes("выс")) return 3;
  if (value.includes("сред")) return 2;
  if (value.includes("низ")) return 1;
  return 0;
}

export const EFFECTIVENESS = ["Результативный", "Частично результативный", "Нерезультативный"] as const;

export function suggestResidual(before: string, after: string, results: string[]): string {
  return effectiveAfter(before, after, results).level;
}

export const ACCEPTANCE_RULES = [
  { title: "Принятие риска", text: "Подтверждения участников сохраняются в журнале и не изменяются при редактировании формы." },
  { title: "Передача риска", text: "Нужны контрагент, договор и описание. Запись попадает в журнал решений." },
  { title: "Переоценка СУР", text: "Нерезультативный контроль не снижает остаточный уровень. Частично результативный снижает не больше чем на одну ступень. Результативный принимает заявленное снижение. Нужно обоснование." },
  { title: "Закрытие инцидента", text: "Закрыть инцидент может роль с правом акцепта. Открытие — роль, которая ведёт инциденты." },
  { title: "План проверок", text: "Сотрудник СУРиВК готовит годовой план, корректировки, планы тестирования и результаты. Руководитель СУРиВК утверждает их или возвращает с замечаниями. Руководитель может сам подать и утвердить годовой план. Каждое изменение плана записывается в журнал." },
  { title: "Рекомендации", text: "Срок и уровень риска обязательны. Руководитель СУРиВК подтверждает исполнение после постконтроля или отклоняет рекомендацию с указанием причины." },
  { title: "Архив", text: "Удалить запись навсегда может только администратор. Остальные убирают её в архив." },
];



export function incidentEventAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const on = onAccess(access);
  const view = Boolean(access?.isAdmin || access?.allows["view.incidents"]);
  return {
    view: view && on.read,
    manage: view && on.write,
    own: view && Boolean(access?.role === "owner" && access.allows["act.incident_downtime"]),
  };
}

export function resilienceAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const role = access?.role;
  const owner = role === "owner" && !access?.isAdmin;
  const on = onAccess(access);
  const view = Boolean(access?.isAdmin || access?.allows["view.bia"]);
  return { owner, view, author: view && owner && Boolean(access?.allows["act.bia"]),
    challenge: view && (Boolean(access?.isAdmin) || ((role === "sur" || role === "sur_head") && Boolean(access?.allows["act.bia"]))),
    draftThreshold: view && on.write,
    approveBia: view && role === "eio" && Boolean(access?.allows["act.bia.approve"]),
    approveThreshold: view && on.read && role === "eio" && Boolean(access?.allows["act.on_thresholds.approve"]),
    metrics: view && on.read };
}

export function appetiteAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const role = access?.role;
  const admin = Boolean(access?.isAdmin);
  const sur = role === "sur" || role === "sur_head";
  const view = admin || (role !== "owner" && Boolean(access?.allows["view.appetite"]));
  const edit = view && (admin || (sur && Boolean(access?.allows["act.appetite"])));
  const fact = admin || ((role === "owner" || sur) && Boolean(access?.allows["view.kri"] && access.allows["act.kri_fact"]));
  return { view, edit, review: edit && role === "sur_head",
    approve: view && role === "eio" && Boolean(access?.allows["act.appetite.approve"] && access.allows["act.accept"]),
    fact, factAll: fact && (admin || sur), close: edit || (view && role === "eio" && Boolean(access?.allows["act.accept"])) };
}

export function continuityAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const role = access?.role;
  const admin = Boolean(access?.isAdmin);
  const owner = !admin && role === "owner";
  const view = admin || Boolean(access?.allows["view.bcp"]);
  const edit = view && (admin || ((owner || role === "sur" || role === "sur_head") && Boolean(access?.allows["act.bcp"])));
  const approve = view && (role === "eio" || role === "sur_head") && Boolean(access?.allows["act.bcp.approve"]);
  return { owner, view, edit, manage: edit && !owner, approve, calendar: view && canAccessAuditPlan(access, "view.plan"),
    exercise: view && canAccessAuditPlan(access, "act.plan") };
}

export function consolidationAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const continuity = continuityAccess(access);
  const sources = Boolean(access?.isAdmin || (resilienceAccess(access).view
    && access?.allows["view.processes"] && access.allows["view.assets"]));
  const view = continuity.view && !continuity.owner && sources;
  return { view, manage: view && continuity.manage };
}

export function ownerWorkAccess(access: Parameters<typeof canAccessAuditPlan>[0]) {
  const owner = Boolean(access && !access.isAdmin && access.role === "owner");
  return { owner, confirm: owner && Boolean(access?.allows["act.report_confirm_rows"]),
    remediate: owner && Boolean(access?.allows["act.recommendation_remediate"]) };
}
