import { lazy, createContext, useContext, type MouseEvent, type ReactNode } from "react";
import { previewPathPrefix } from "@/lib/preview-path-prefix";

import {
  resolveRelatedCardTarget,
  type CardKind,
  type CardTarget,
} from "@/lib/registry/card-target";
export type { CardTarget } from "@/lib/registry/card-target";

export const cardRegistry: Record<
  CardKind,
  { path: string; title: string; label: string; view: string }
> = {
  process: {
    path: "/processes",
    title: "Карточка процесса",
    label: "Реестр процессов",
    view: "view.processes",
  },
  risk: { path: "/risks", title: "Карточка риска", label: "Реестр рисков", view: "view.risks" },
  control: {
    path: "/controls",
    title: "Карточка контроля",
    label: "Реестр контролей",
    view: "view.controls",
  },
  asset: {
    path: "/assets",
    title: "Карточка ресурса",
    label: "Реестр ресурсов",
    view: "view.assets",
  },
  kri: {
    path: "/kri",
    title: "Карточка индикатора",
    label: "Индикаторы риска",
    view: "view.kri",
  },
  incident: {
    path: "/incidents",
    title: "Карточка инцидента",
    label: "Реестр инцидентов",
    view: "view.incidents",
  },
  recommendation: {
    path: "/recommendations",
    title: "Карточка рекомендации",
    label: "Реестр рекомендаций",
    view: "view.universe",
  },
  audit: {
    path: "/audits/new",
    title: "Тематическая проверка",
    label: "Тематические проверки",
    view: "view.plan",
  },
  line: { path: "/plan", title: "Строка годового плана", label: "Годовой план", view: "view.plan" },
  bcp: { path: "/bcp", title: "План непрерывности", label: "Реестр планов", view: "view.bcp" },
  acceptance: {
    path: "/acceptances",
    title: "Документ принятия риска",
    label: "Принятие рисков",
    view: "view.risks",
  },
  stress: {
    path: "/stress",
    title: "Стресс-сценарий",
    label: "Стресс-сценарии",
    view: "view.on_report",
  },
  stressRun: {
    path: "/stress",
    title: "Прогон стресс-сценария",
    label: "Стресс-сценарии",
    view: "view.on_report",
  },
  bcpProcess: {
    path: "/bcp",
    title: "Планы непрерывности процесса",
    label: "Реестр планов",
    view: "view.bcp",
  },
  biaVersion: {
    path: "/bia",
    title: "Оценка влияния на бизнес",
    label: "Реестр BIA",
    view: "view.bia",
  },
  bia: { path: "/bia", title: "Оценки влияния на бизнес", label: "Реестр BIA", view: "view.bia" },
};

export const CardContent = lazy(() => import("./card-content"));
export const CardFrame = createContext<(() => void) | null>(null);
export const CardActionSlot = createContext<HTMLElement | null | undefined>(undefined);
export const CardDirtyScope = createContext<Set<symbol> | null>(null);
export type OpenCardStep = (title: string, content: (close: () => void) => ReactNode) => void;
export const CardStep = createContext<OpenCardStep | null>(null);
export const OpenRelated = createContext<((target: CardTarget) => void) | null>(null);
export const InlineCardForm = createContext(false);
export const useCardClose = () => useContext(CardFrame);
export const useOpenRelated = () => useContext(OpenRelated);

export function clickedInternalLink(event: MouseEvent) {
  if (
    event.defaultPrevented ||
    event.button !== 0 ||
    event.altKey ||
    event.ctrlKey ||
    event.metaKey ||
    event.shiftKey
  )
    return;
  if (!(event.target instanceof Element)) return;
  const link = event.target.closest<HTMLAnchorElement>("a[href]");
  if (
    !link ||
    !event.currentTarget.contains(link) ||
    link.hasAttribute("download") ||
    link.dataset.cardNavigation === "page" ||
    (link.target && link.target !== "_self")
  )
    return;

  const url = new URL(link.href);
  return url.origin === window.location.origin
    ? { url, navigation: link.dataset.cardNavigation }
    : undefined;
}

export function linkedCard(event: MouseEvent): CardTarget | undefined {
  const link = clickedInternalLink(event);
  if (!link) return;
  const { url, navigation } = link;
  const prefix = previewPathPrefix(url.hostname, url.pathname) ?? "";
  return resolveRelatedCardTarget(navigation, url.pathname.slice(prefix.length), url.searchParams);
}

export const dirtyCards = new Set<symbol>();

export function canLeaveCards() {
  return (
    !dirtyCards.size ||
    window.confirm("Есть несохранённые изменения. Перейти в реестр и отказаться от них?")
  );
}
