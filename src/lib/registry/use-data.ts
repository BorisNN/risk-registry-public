import { useEffect, useState } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

/**
 * Данные раздела проверок, которые часто меняют сразу несколько человек (сотрудник СУРиВК и руководитель):
 * годовой план, строки, проверки, рекомендации, сигналы, сводка. Они обновляются сами — при возврате
 * на вкладку и раз в минуту, пока вкладка открыта. Формы держат введённое в своём состоянии, поэтому
 * обновление данных их не сбрасывает. Остальные справочники обновляются как раньше: после своих действий.
 */
export const LIVE_QUERY_KEYS = new Set([
  "plans",
  "programs",
  "program",
  "plan-line",
  "plannable-lines",
  "plan-signals",
  "appetite-signals",
  "continuity-exercises",
  "continuity-exercise",
  "recommendations",
  "owner-inbox",
  "my-route-tasks",
  "owner-report-rows",
  "owner-recommendations",
  "report-pack",
  "recommendation-card",
  "recommendation-history",
  "sur-dashboard",
  "audit-scores",
  "process-audit-results",
  "latest-scores",
  "audit-log",
]);

/** Раз в минуту: заметно быстрее, чем «до перезагрузки», и не нагружает базу. */
export const LIVE_REFRESH_MS = 60_000;

export function liveRefreshOptions(key: unknown[]) {
  const live = typeof key[0] === "string" && LIVE_QUERY_KEYS.has(key[0]);
  return live
    ? { refetchOnWindowFocus: true, refetchInterval: LIVE_REFRESH_MS, refetchIntervalInBackground: false }
    : {};
}

export function useAuthedQuery<T>(key: unknown[], queryFn: () => Promise<T>, enabled = true) {
  const { user, isPending } = useCurrentUserState();
  return useQuery({
    queryKey: key,
    queryFn,
    enabled: enabled && !isPending && !!user,
    refetchOnMount: true,
    staleTime: key[0] === "catalogs" ? 60_000 : 10_000,
    ...liveRefreshOptions(key),
  });
}

export function useRefresh(...roots: string[]) {
  const client = useQueryClient();
  return async () => {
    // Mark inactive dependencies stale too; only mounted affected queries refetch.
    await client.invalidateQueries(roots.length ? {
      predicate: query => roots.includes(String(query.queryKey[0])),
    } : undefined);
  };
}


export function useDebouncedValue<T>(value: T, delay = 300) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}
