import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui";
import { messageOf } from "@/lib/registry/format";
import { useRefresh } from "@/lib/registry/use-data";

export function useOnRegisterEditor<T extends { id?: number }>(
  persist: (data: T | { id: number; archive: true }) => Promise<unknown>,
) {
  const refresh = useRefresh();
  const [row, setRow] = useState<T | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  function open(next: T | null) {
    setConfirmArchive(false);
    setRow(next);
  }
  async function save(archive = false) {
    if (!row || busy || (archive && !row.id)) return;
    setBusy(true);
    try {
      await persist(archive ? { id: row.id!, archive: true } : row);
      await refresh();
      open(null);
      toast.success(archive ? "Запись перемещена в архив" : "Запись сохранена");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }
  function patch<K extends keyof T>(key: K, value: T[K]) {
    if (row) setRow({ ...row, [key]: value });
  }
  return { row, busy, confirmArchive, setConfirmArchive, open, save, patch };
}

export function OnRegisterActions({ existing, busy, confirming, confirm, save }: {
  existing: boolean; busy: boolean; confirming: boolean;
  confirm: (next: boolean) => void; save: (archive?: boolean) => Promise<void>;
}) {
  return confirming ? <div className="grid gap-2 rounded-sm border border-line p-3" role="group" aria-label="Архивирование">
    <p className="text-sm">Запись исчезнет из действующего реестра. История сохранится.</p>
    <div className="flex flex-wrap gap-2">
      <Button variant="danger" disabled={busy} onClick={() => void save(true)}>{busy ? "Архивируем…" : "Подтвердить архивирование"}</Button>
      <Button variant="ghost" disabled={busy} onClick={() => confirm(false)}>Отмена</Button>
    </div>
  </div> : <div className="flex flex-wrap items-center justify-between gap-3">
    <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
    {existing ? <Button variant="ghost" disabled={busy} onClick={() => confirm(true)}>В архив</Button> : null}
  </div>;
}
