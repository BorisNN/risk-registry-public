import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, PageHeader, PageSkeleton, Panel, TextInput } from "@/components/ui";
import { clearRegistryFn, getAccess, seedDemo } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/service-operations")({
  component: () => <Shell><ServiceOperations /></Shell>,
});

function ServiceOperations() {
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh();
  const [phrase, setPhrase] = useState("");
  const [busy, setBusy] = useState(false);
  if (access.isPending) return <PageSkeleton />;
  if (access.isError) return <ErrorNote message={messageOf(access.error)} onRetry={() => access.refetch()} />;
  if (!access.data?.isAdmin) return <ErrorNote message="Сервисные операции доступны администратору" />;

  async function run(action: () => Promise<unknown>, success: string) {
    setBusy(true);
    try {
      await action();
      setPhrase("");
      await refresh();
      toast.success(success);
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <div className="grid gap-5">
    <PageHeader title="Сервисные операции" />
    <Panel className="grid justify-items-start gap-3">
      <h2 className="text-xl">Заменить учебным каталогом</h2>
      <p className="text-sm text-muted">Текущие справочники и записи реестра будут заменены учебным снимком. Учётные записи и роли сохранятся.</p>
      <Button variant="danger" disabled={busy} onClick={() => {
        if (window.confirm("Заменить текущие данные учебным снимком?")) void run(() => seedDemo(), "Учебный каталог загружен");
      }}>Заменить учебным каталогом</Button>
    </Panel>
    <Panel className="grid justify-items-start gap-3">
      <h2 className="text-xl">Очистить реестр</h2>
      <p className="text-sm text-muted">Операция удаляет данные реестра. Справочники, роли и учётные записи сохранятся. Введите ОЧИСТИТЬ для подтверждения.</p>
      <TextInput aria-label="Подтверждение очистки" value={phrase} onChange={event => setPhrase(event.target.value)} placeholder="ОЧИСТИТЬ" />
      <Button variant="danger" disabled={busy || phrase !== "ОЧИСТИТЬ"} onClick={() => void run(() => clearRegistryFn({ data: phrase }), "Реестр очищен")}>Очистить реестр</Button>
    </Panel>
  </div>;
}
