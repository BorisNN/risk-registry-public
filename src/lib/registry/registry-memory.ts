import { useEffect, useState } from "react";

const memory = new Map<string, unknown>();

export function useMemoryState<T>(key: string, initial: T) {
  const [value, setValue] = useState<T>(() => (memory.has(key) ? memory.get(key) as T : initial));
  useEffect(() => {
    memory.set(key, value);
  }, [key, value]);
  return [value, setValue] as const;
}

export function useRestoreScroll(key: string) {
  useEffect(() => {
    const y = memory.get(key);
    if (typeof y === "number") window.scrollTo(0, y);
    return () => {
      memory.set(key, window.scrollY);
    };
  }, [key]);
}
