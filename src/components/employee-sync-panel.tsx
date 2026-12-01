import { useState } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Panel, SelectInput } from "@/components/ui";
import { confirmEmployeeSync, getEmployeeSyncSettings, previewEmployeeSync, probeEmployeeSync } from "@/lib/registry/employee-sync-api";
import { formatWhen, messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const names = { pyrus: "Pyrus", keycloak: "Keycloak", ad: "Active Directory (LDAPS)", "ad-agent": "Active Directory (агент)" };

export function EmployeeSyncPanel() {
  const settings = useAuthedQuery(["employee-sync-settings"], () => getEmployeeSyncSettings());
  const refresh = useRefresh("catalogs", "reference-rows", "employee-sync-settings", "directory-admin");
  const [probe, setProbe] = useState<Awaited<ReturnType<typeof probeEmployeeSync>>>();
  const [preview, setPreview] = useState<Awaited<ReturnType<typeof previewEmployeeSync>>>();
  const [matches, setMatches] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  if (settings.isPending) return null;
  if (settings.isError || !settings.data) return <ErrorNote message={messageOf(settings.error)} onRetry={() => settings.refetch()} />;
  const config = settings.data;
  const missing = preview?.changes.filter(row => row.kind === "missing") ?? [];
  const matching = preview?.changes.filter(row => row.kind === "match") ?? [];

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); }
    catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); await refresh(); }
  }

  return <Panel className="grid gap-3">
    <h2 className="text-xl">Синхронизация сотрудников</h2>
    <p className="text-sm">
      {config.provider ? `${names[config.provider]} · ${config.connectionId || "Без ID подключения"}` : "Локальный каталог"}
      {config.provider && ` · ${config.mode === "centralized" ? "Централизованный" : "Смешанный"} режим`}
    </p>
    {config.missing.length > 0 && <p className="text-sm text-danger">Проверьте серверные настройки {config.missing.join(", ")}</p>}
    {config.provider && <p className="text-sm text-muted">
      Интервал {config.intervalMinutes} мин · Порог деактиваций {config.maxDisabled} · Минимальная доля выборки {Math.round(config.minRatio * 100)}%
    </p>}
    <p className="text-sm text-muted">{config.last ? `Последняя успешная синхронизация ${formatWhen(config.last.date)} · ${config.last.count} записей` : "Успешных синхронизаций ещё нет"}</p>
    {config.provider && config.missing.length === 0 && <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => void run(async () => { setProbe(undefined); setProbe(await probeEmployeeSync()); })}>Проверить соединение</Button>
      <Button variant="secondary" disabled={busy} onClick={() => void run(async () => {
        setPreview(undefined);
        setMatches({});
        setPreview(await previewEmployeeSync());
      })}>Предпросмотр синхронизации</Button>
    </div>}
    {probe && <p className="text-sm" role="status">Выборка {probe.count} · Без почты {probe.missingEmails} · Без должности {probe.missingTitles}</p>}
    {preview && <div className="grid gap-3 border-t border-line pt-3">
      <h3 className="font-semibold">Предпросмотр</h3>
      <p className="text-sm">Выборка {preview.total} · Изменения {preview.changes.length} · Деактивации {preview.disabled} · Отсутствуют {missing.length}</p>
      <p className="text-sm text-muted">Без почты {preview.missingEmails} · Без должности {preview.missingTitles}</p>
      {preview.reasons.length > 0 && <ul className="grid gap-1 text-sm text-danger">{preview.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>}
      {matching.length > 0 && <div className="grid max-h-72 gap-2 overflow-auto">
        {matching.map(({ person, candidates }) => person && <label key={person.externalId} className="grid gap-1 text-sm">
          <span>{person.name}{person.email ? ` · ${person.email}` : ""}</span>
          <SelectInput value={matches[person.externalId] ?? "_pending"} disabled={busy} onChange={event => {
            const value = event.target.value;
            setMatches(state => {
              const next = { ...state };
              if (value === "_pending") delete next[person.externalId];
              else next[person.externalId] = value;
              return next;
            });
          }}>
            <option value="_pending">Выберите действие</option>
            <option value="">Создать отдельного сотрудника</option>
            {candidates?.map(item => <option key={item.id} value={item.id}>{item.name} · {item.email || item.id}</option>)}
          </SelectInput>
        </label>)}
      </div>}
      {preview.changes.length > 0 && <details className="text-sm">
        <summary className="cursor-pointer">Список изменений</summary>
        <ul className="mt-2 grid max-h-64 gap-1 overflow-auto">
          {preview.changes.map((change, index) => <li key={index}>
            {change.person?.name ?? change.previous?.name} · {change.kind === "create" ? "Создание" : change.kind === "match" ? "Требуется сопоставление" : change.fields.join(", ")}
          </li>)}
        </ul>
      </details>}
      <div className="flex flex-wrap gap-2">
        <Button disabled={busy || matching.some(item => item.person && !Object.hasOwn(matches, item.person.externalId))} onClick={() => void run(async () => {
          const result = await confirmEmployeeSync({ data: { fingerprint: preview.fingerprint, matches } });
          setPreview(undefined);
          toast.success(`Синхронизация завершена: создано ${result.created}, обновлено ${result.updated}, деактивировано ${result.disabled}`);
        })}>Подтвердить синхронизацию</Button>
        <Button variant="secondary" disabled={busy} onClick={() => setPreview(undefined)}>Отмена</Button>
      </div>
    </div>}
  </Panel>;
}

