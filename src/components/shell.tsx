import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import type { ReactNode } from "react";
import { useEffect, useRef, useState } from "react";
import { Link, useRouterState } from "@tanstack/react-router";
import {
  CalendarRange,
  Gauge,
  Activity,
  ArrowLeftRight,
  ClipboardList,
  ClipboardPen,
  Files,
  Handshake,
  ScrollText,
  KeyRound,
  LayoutDashboard,
  Library,
  ListChecks,
  Map,
  Network,
  NotebookPen,
  Server,
  ShieldAlert,
  ShieldCheck,
  Siren,
} from "lucide-react";
import { RedirectToSignIn, UserButton } from "@/lib/auth/gates";
import { trainingModeEnabled } from "@/lib/auth/client";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { canAccessLevels, canReadOnJournal } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import type { AccessInfo } from "@/lib/registry/types";
import { TEST_ACCOUNTS } from "@/lib/registry/test-accounts";
import { useAuthedQuery } from "@/lib/registry/use-data";
import { cn } from "@/lib/cn";
import { BusyBar } from "@/components/busy-bar";
import { Toaster } from "sonner";
import { Modal, Panel } from "@/components/ui";
import { OpenRelated, canLeaveCards, cardRegistry, clickedInternalLink, linkedCard, type CardTarget } from "@/components/card-navigation";

const NAV = [
  { to: "/", label: "Рабочее место", icon: LayoutDashboard, exact: true, view: "view.home", group: "Рабочее место" },
  { to: "/expertise", label: "Экспертиза ИТ и ИБ", icon: ShieldCheck, exact: true, view: "view.expertise", group: "Рабочее место" },
  { to: "/me/tasks", label: "Задачи и сроки", icon: ClipboardList, exact: true, view: "view.home", group: "Рабочее место" },
  { to: "/processes", label: "Процессы", icon: Network, exact: false, view: "view.processes", group: "Риски и процессы" },
  { to: "/risks", label: "Риски", icon: ShieldAlert, exact: false, view: "view.risks", group: "Риски и процессы" },
  { to: "/controls", label: "Контроли", icon: ShieldCheck, exact: false, view: "view.controls", group: "Риски и процессы" },
  { to: "/assess", label: "Самооценка", icon: ClipboardPen, exact: true, view: "view.assess", group: "Риски и процессы" },
  { to: "/kri", label: "Индикаторы риска", icon: Activity, exact: false, view: "view.kri", group: "Риски и процессы" },
  { to: "/assets", label: "Ресурсы", icon: Server, exact: true, view: "view.assets", group: "Риски и процессы" },
  { to: "/transfers", label: "Передача рисков", icon: Handshake, exact: true, view: "view.transfers", group: "Риски и процессы" },
  { to: "/acceptances", label: "Принятие риска", icon: ScrollText, exact: true, view: "view.risks", group: "Риски и процессы" },
  { to: "/incidents", label: "События", icon: Siren, exact: true, view: "view.incidents", group: "События и мероприятия" },
  { to: "/recommendations", label: "Рекомендации", icon: NotebookPen, exact: false, view: "view.universe", group: "События и мероприятия" },
  { to: "/sur", label: "Обзор работы СУР", icon: Gauge, exact: true, view: "view.plan", group: "Работа СУР", hideFromOwner: true },
  { to: "/universe", label: "Мониторинг процессов и контролей", icon: Map, exact: true, view: "view.universe", hash: "", group: "Работа СУР", hideFromOwner: true },
  { to: "/plan", label: "Годовой план", icon: CalendarRange, exact: false, view: "view.plan", group: "Работа СУР", hideFromOwner: true },
  { to: "/audits/new", label: "Тематические проверки", icon: ClipboardList, exact: true, activePrefix: "/audits", view: "view.plan", group: "Работа СУР", hideFromOwner: true },
  { to: "/on/tech-processes", label: "Технологические процессы", icon: Network, exact: true, view: "view.on_report", group: "Операционная надёжность" },
  { to: "/bia", label: "BIA", icon: Network, exact: true, view: "view.bia", group: "Операционная надёжность" },
  { to: "/bcp", label: "Планы непрерывности", icon: ShieldCheck, exact: true, view: "view.bcp", group: "Операционная надёжность" },
  { to: "/on/thresholds", label: "Пороги ОН", icon: Gauge, exact: true, view: "view.bia", group: "Операционная надёжность" },
  { to: "/on/metrics", label: "Показатели ОН", icon: Activity, exact: true, view: "view.on_report", group: "Операционная надёжность" },
  { to: "/on/contacts", label: "Контакты", icon: Network, exact: true, view: "view.on_report", group: "Операционная надёжность" },
  { to: "/on/clouds", label: "Облачные решения", icon: Network, exact: true, view: "view.on_report", group: "Операционная надёжность" },
  { to: "/appetite", label: "Риск-аппетит", icon: Gauge, exact: true, view: "view.appetite", group: "Методология и отчётность" },
  { to: "/stress", label: "Стресс-сценарии", icon: Gauge, exact: true, view: "view.on_report", group: "Методология и отчётность" },
  { to: "/frameworks", label: "Требования стандартов", icon: Library, exact: false, view: "view.framework", group: "Методология и отчётность" },
  { to: "/compliance/level-determination", label: "Уровень ЗИ", icon: ShieldCheck, exact: true, view: "view.on_report", group: "Методология и отчётность" },
  { to: "/reports", label: "Аналитика и выгрузки", icon: Files, exact: true, view: "view.reports", group: "Методология и отчётность" },
  ...(REPORT_FORMS_VISIBLE ? [
    { to: "/reports/0420721", label: "0420721", icon: Files, exact: true, view: "view.on_report", group: "Методология и отчётность" },
    { to: "/reports/0420722", label: "0420722 · подготовка", icon: Files, exact: true, view: "view.on_report", group: "Методология и отчётность" },
  ] as const : []),
  { to: "/refs", label: "Справочники", icon: Library, exact: true, view: "view.refs", group: "Администрирование" },
  { to: "/roles", label: "Роли и права", icon: KeyRound, exact: true, view: "view.roles", group: "Администрирование" },
  { to: "/exchange", label: "Импорт и экспорт", icon: ArrowLeftRight, exact: true, view: "view.exchange", group: "Администрирование" },
  { to: "/quality", label: "Качество данных", icon: ListChecks, exact: true, view: "view.quality", group: "Администрирование" },
  { to: "/on/journal", label: "Журналы", icon: NotebookPen, exact: true, view: "view.on_report", group: "Администрирование" },
] as const;

const WORKPLACE_ROUTES = ["/assess", "/acceptances", "/incidents", "/me/tasks", "/processes", "/risks"] as const;

export function WorkplaceNavigation({ access }: { access: AccessInfo | undefined }) {
  const sections = WORKPLACE_ROUTES.flatMap((to) => {
    const item = NAV.find((entry) => entry.to === to);
    return item && (access?.isAdmin || access?.allows[item.view]) ? [{ to, label: item.label, Icon: item.icon }] : [];
  });
  return (
    <Panel className="grid gap-3">
      <h2 id="workplace-sections" className="text-xl">Основные разделы</h2>
      <nav aria-labelledby="workplace-sections" className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
        {sections.map(({ to, label, Icon }) => (
          <Link key={to} to={to} className="flex min-h-11 items-center gap-2 rounded-md border border-line px-3 py-2 text-sm font-medium hover:bg-accent-soft">
            <Icon aria-hidden="true" className="size-4 shrink-0 text-accent" />
            {label}
          </Link>
        ))}
      </nav>
      {access && sections.every(({ to }) => to === "/me/tasks") ? (
        <p className="text-sm text-muted">Другие разделы доступны по правам вашей роли.</p>
      ) : null}
    </Panel>
  );
}

const TRAINING_OPTIONS = [
  { id: "", label: "Администратор" },
  { id: TEST_ACCOUNTS.orlova.id, label: "Орлова · Казначейство" },
  { id: TEST_ACCOUNTS.sokolov.id, label: "Соколов · Бухгалтерия" },
  { id: TEST_ACCOUNTS.volkov.id, label: "Волков · владелец и эксперт ИТ" },
  { id: TEST_ACCOUNTS.kuznetsova.id, label: "Кузнецова · владелец и эксперт ИБ" },
] as const;

function TrainingSwitch() {
  const [value, setValue] = useState("");
  useEffect(() => {
    if (!trainingModeEnabled) return;
    const id = localStorage.getItem("rr-training-user") || "";
    if (TRAINING_OPTIONS.some((item) => item.id === id)) setValue(id);
  }, []);
  if (!trainingModeEnabled) return null;
  return (
    <div className="border-t border-line px-4 py-2 lg:px-6">
      <label className="flex min-w-0 items-center gap-2 text-sm">
        <span className="shrink-0 text-muted">Учебный вход</span>
        <span className="min-w-0 flex-1">
          <select
            aria-label="Учебный вход"
            className="h-11 w-full min-w-0 rounded-sm border border-line bg-surface px-2 text-sm"
            value={value}
            onChange={(event) => {
              const next = event.target.value;
              if (next) localStorage.setItem("rr-training-user", next);
              else localStorage.removeItem("rr-training-user");
              window.location.reload();
            }}
          >
            {TRAINING_OPTIONS.map((item) => (
              <option key={item.label} value={item.id}>{item.label}</option>
            ))}
          </select>
        </span>
      </label>
    </div>
  );
}

function viewFor(path: string): string {
  if (path === "/me/report-rows") return "act.report_confirm_rows";
  if (path === "/me/recommendations") return "act.recommendation_remediate";
  if (path.startsWith("/frameworks/")) return "view.framework";
  if (path.startsWith("/plan/") || path.startsWith("/audits/")) return "view.plan";
  const hit = NAV.find((item) => (item.exact ? path === item.to : path === item.to || path.startsWith(`${item.to}/`)));
  return hit?.view ?? "view.home";
}

export function Shell({ children }: { children: ReactNode }) {
  const { user, isPending } = useCurrentUserState();
  const access = useAuthedQuery(["access"], () => getAccess());
  const path = useRouterState({ select: (state) => state.location.pathname });
  const [card, setCard] = useState<CardTarget>();
  const [navQuery, setNavQuery] = useState("");
  const [closedGroups, setClosedGroups] = useState<string[]>([]);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuButton = useRef<HTMLButtonElement>(null);
  const menuSearch = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!menuOpen) return;
    menuSearch.current?.focus();
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMenuOpen(false);
        menuButton.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menuOpen]);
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
  if (!user) return <RedirectToSignIn />;
  const rightsReady = Boolean(access.data);
  const ownerPerson = Boolean(access.data && access.data.role === "owner" && !access.data.isAdmin);
  const items = rightsReady ? NAV.filter((item) => {
    if ("hideFromOwner" in item && item.hideFromOwner && ownerPerson) return false;
    if (item.to === "/compliance/level-determination") return canAccessLevels(access.data);
    if (item.to === "/on/journal") return canReadOnJournal(access.data);
    return Boolean(access.data?.isAdmin || access.data?.allows[item.view]);
  }).filter((item) => {
    const q = navQuery.trim().toLowerCase();
    return !q || item.label.toLowerCase().includes(q) || item.group.toLowerCase().includes(q);
  }) : [];
  const universeBlocked = ownerPerson && (path === "/universe" || path.startsWith("/universe/"));
  const allowed = rightsReady && !universeBlocked && (path === "/compliance/level-determination" ? canAccessLevels(access.data) : path === "/on/journal" ? canReadOnJournal(access.data) : access.data?.isAdmin || access.data?.allows[viewFor(path)]);
  return (
    <OpenRelated.Provider value={setCard}>
    <div className="min-h-screen" onClickCapture={(event) => {
      const hit = clickedInternalLink(event);
      if (!hit || hit.navigation === "related") return;
      const url = hit.url;
      if ((url.pathname !== window.location.pathname || url.search !== window.location.search) && !canLeaveCards()) {
        event.preventDefault();
      }
    }}>
      <header className="border-b border-line bg-surface">
        <div className="flex items-center justify-between gap-3 px-4 py-3 lg:px-6">
          <Link to="/" className="min-w-0 truncate font-display text-xl leading-tight tracking-tight sm:text-2xl">
            База рисков и контролей
          </Link>
          <div className="flex shrink-0 items-center gap-2 sm:gap-3">
            <button ref={menuButton} type="button" className="inline-flex h-11 items-center rounded-sm border border-line px-3 text-sm lg:hidden" aria-expanded={menuOpen} onClick={() => setMenuOpen(true)}>Разделы</button>
            {access.data ? <span className="hidden text-sm text-muted sm:inline">{access.data.roleTitle}</span> : null}
            <UserButton />
          </div>
        </div>
        <TrainingSwitch />
      </header>
      {menuOpen ? (
        <div className="fixed inset-0 z-40 bg-surface lg:hidden" role="dialog" aria-modal="true" aria-label="Разделы">
          <div className="grid max-h-full gap-2 overflow-y-auto p-4">
            <div className="flex items-center justify-between gap-3">
              <p className="font-medium">Разделы</p>
              <button type="button" className="inline-flex h-11 items-center px-3 text-sm" onClick={() => { setMenuOpen(false); menuButton.current?.focus(); }}>Закрыть</button>
            </div>
            <input ref={menuSearch} value={navQuery} onChange={(event) => setNavQuery(event.target.value)} placeholder="Найти раздел" aria-label="Найти раздел" className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" />
            {items.map((item, index) => {
              const showGroup = index === 0 || items[index - 1]?.group !== item.group;
              return (
                <div key={item.label} className="grid">
                  {showGroup ? <p className="px-3 pt-3 text-xs font-medium text-muted">{item.group}</p> : null}
                  <NavLink {...item} onNavigate={() => setMenuOpen(false)} />
                </div>
              );
            })}
          </div>
        </div>
      ) : null}
      <div className="lg:grid lg:grid-cols-[280px_minmax(0,1fr)]">
        <aside className="hidden border-r border-line lg:block">
          <nav className="sticky top-0 grid max-h-screen gap-1 overflow-y-auto p-3">
            <label className="grid gap-1 px-1 pb-2">
              <span className="sr-only">Найти раздел</span>
              <input
                value={navQuery}
                onChange={(event) => setNavQuery(event.target.value)}
                placeholder="Найти раздел"
                className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm"
              />
            </label>
            {items.map((item, index) => {
              const showGroup = index === 0 || items[index - 1]?.group !== item.group;
              const collapsed = closedGroups.includes(item.group) && !navQuery.trim();
              return (
                <div key={item.label} className="grid gap-1">
                  {showGroup ? (
                    <button
                      type="button"
                      className="px-3 pt-3 text-left text-xs font-medium text-muted"
                      onClick={() => setClosedGroups((current) => current.includes(item.group) ? current.filter((group) => group !== item.group) : [...current, item.group])}
                    >
                      {collapsed ? "▸" : "▾"} {item.group}
                    </button>
                  ) : null}
                  {collapsed ? null : <NavLink {...item} />}
                </div>
              );
            })}
          </nav>
        </aside>
        <main className="min-w-0 px-4 py-6 lg:px-8 lg:py-8" onClickCapture={(event) => {
          const target = linkedCard(event);
          if (!target) return;
          event.preventDefault();
          setCard(target);
        }}>
          {access.isPending ? (
            <p className="text-sm text-muted">Проверяем права…</p>
          ) : access.data?.assigned === false ? (
            <div className="grid max-w-lg gap-2">
              <h1 className="text-3xl">Доступ к реестру не назначен</h1>
              <p className="text-sm text-muted">Обратитесь к администратору, чтобы получить доступ.</p>
            </div>
          ) : allowed ? children : (
            <div className="grid max-w-lg gap-2">
              <h1 className="text-3xl">Раздел скрыт</h1>
              <p className="text-sm text-muted">Для роли «{access.data?.roleTitle}» этот раздел недоступен. Для изменения доступа обратитесь к администратору.</p>
            </div>
          )}
        </main>
      </div>
      {card ? <Modal open wide title={cardRegistry[card.kind].title} card={card} onClose={() => setCard(undefined)} /> : null}
      <Toaster position="top-center" />
      <BusyBar />
    </div>
    </OpenRelated.Provider>
  );
}

function NavLink({
  to,
  label,
  icon: Icon,
  exact,
  hash = "",
  group: _group = "",
  activePrefix = "",
  compact = false,
  onNavigate,
}: {
  to: (typeof NAV)[number]["to"];
  label: string;
  icon: typeof LayoutDashboard;
  exact: boolean;
  view: string;
  hash?: string;
  group?: string;
  activePrefix?: string;
  compact?: boolean;
  hideFromOwner?: boolean;
  onNavigate?: () => void;
}) {
  const path = useRouterState({ select: (state) => state.location.pathname });
  const hashNow = useRouterState({ select: (state) => state.location.hash }).replace(/^#/, "");
  const pathMatch = activePrefix
    ? path === to || path.startsWith(activePrefix.endsWith("/") ? activePrefix : `${activePrefix}/`) || path === activePrefix
    : exact ? path === to : path === to || path.startsWith(`${to}/`);
  const active = pathMatch && (to !== "/universe" || (hash ? hashNow === hash : hashNow === ""));
  return (
    <Link
      to={to}
      hash={hash || undefined}
      onClick={onNavigate}
      className={cn(
        "inline-flex h-11 shrink-0 items-center gap-2 rounded-sm px-3 text-sm font-medium",
        active ? "bg-accent-soft text-ink" : "text-muted",
        compact ? "" : "w-full",
      )}
    >
      <Icon className="size-4" aria-hidden="true" />
      {label}
    </Link>
  );
}
