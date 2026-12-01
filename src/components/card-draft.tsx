import { useContext, useEffect, useRef } from "react";

import { CardDirtyScope, dirtyCards } from "./card-navigation";

export const savingCards = new Set<symbol>();

export function useSaveGuard(saving: boolean) {
  useEffect(() => {
    if (!saving) return;
    const token = Symbol();
    savingCards.add(token);
    return () => {
      savingCards.delete(token);
    };
  }, [saving]);
}
export function changedCount<T>(base: T, current: T, keys: readonly (keyof T)[]): number {
  return keys.reduce((count, key) => count + (JSON.stringify(base[key] ?? null) === JSON.stringify(current[key] ?? null) ? 0 : 1), 0);
}

export function useLeaveGuard(dirty: boolean) {
  const scope = useContext(CardDirtyScope);
  useEffect(() => {
    if (!dirty) return;
    const token = Symbol();
    scope?.add(token);
    dirtyCards.add(token);
    const onLeave = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };
    window.addEventListener("beforeunload", onLeave);
    return () => {
      scope?.delete(token);
      dirtyCards.delete(token);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, [dirty, scope]);
}

export function confirmDiscard(dirty: boolean) {
  if (!dirty) return true;
  return window.confirm("Есть несохранённые изменения карточки. Уйти и отказаться от них?");
}

export function useDraftSnapshot<T>(draft: T | null) {
  const baseline = useRef("");
  useLeaveGuard(draft !== null && JSON.stringify(draft) !== baseline.current);
  return (saved: T) => { baseline.current = JSON.stringify(saved); };
}
