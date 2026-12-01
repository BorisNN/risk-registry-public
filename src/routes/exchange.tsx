import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, Field, PageHeader, Panel, SelectInput, TextInput } from "@/components/ui";
import { createApiKey, downloadRegistry, downloadTemplate, getAccess, getIntegrationBrief, listApiKeys, revokeApiKey, uploadRegistry } from "@/lib/registry/api";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import type { ExchangeResult } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/exchange")({
  component: () => (
    <Shell>
      <ExchangeScreen />
    </Shell>
  ),
});

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });
}

function ExchangeScreen() {
  const [tab, setTab] = useState<"import" | "export" | "integrations">("export");
  const [busy, setBusy] = useState("");
  const [result, setResult] = useState<ExchangeResult | null>(null);
  const [label, setLabel] = useState("");
  const [scope, setScope] = useState("read");
  const [freshToken, setFreshToken] = useState("");
  const [probe, setProbe] = useState("");
  const access = useAuthedQuery(["access"], () => getAccess());
  const keys = useAuthedQuery(["api-keys"], () => listApiKeys());
  const userId = useCurrentUserState().user?.id ?? "";
  const brief = useAuthedQuery(["integration-brief", userId], () => getIntegrationBrief());
  const refresh = useRefresh();
  const isAdmin = Boolean(access.data?.isAdmin);

  async function grab(kind: "template" | "registry") {
    setBusy(kind);
    try {
      const file = kind === "template" ? await downloadTemplate() : await downloadRegistry();
      downloadBase64(file.filename, file.contentBase64, file.mime);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy("");
    }
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="Подгрузка и выгрузка"
        title="Импорт и экспорт"
        lede="Загрузка, выгрузка и интеграции разделены. Отсутствующий столбец при импорте поле не меняет, пустая ячейка его очищает."
      />
      <div className="flex flex-wrap gap-2">
        {([
          ["import", "Импорт"],
          ["export", "Экспорт"],
          ["integrations", "Интеграции"],
        ] as const).map(([id, label]) => (
          <Button key={id} variant={tab === id ? "primary" : "secondary"} onClick={() => setTab(id)}>{label}</Button>
        ))}
      </div>
      {tab === "integrations" ? <Panel className="grid gap-3">
        <h2 className="text-xl">Keycloak и Pyrus</h2>
        <p className="text-sm text-muted">
          {brief.data?.keycloak.note ?? "Проверка настроек корпоративного входа…"}
          {" "}
          {brief.data?.pyrus.note ?? ""}
        </p>
        <div className="grid gap-4 lg:grid-cols-2">
          <div>
            <h3 className="font-medium">Вход</h3>
            <ul className="mt-2 grid gap-1 text-sm">
              {(brief.data?.keycloak.items ?? []).map((item) => (
                <li key={item.label}>{item.ok ? "Есть" : "Нет"} · {item.label}</li>
              ))}
            </ul>
          </div>
          <div>
            <h3 className="font-medium">Живой Pyrus</h3>
            <ul className="mt-2 grid gap-1 text-sm">
              {(brief.data?.pyrus.items ?? []).map((item) => (
                <li key={item.label}>{item.ok ? "Есть" : "Нет"} · {item.label}</li>
              ))}
            </ul>
          </div>
        </div>
      </Panel> : null}
      {tab === "export" ? <div className="grid gap-4 lg:grid-cols-2">
        <Panel className="grid gap-3">
          <h2 className="text-xl">Пустой шаблон</h2>
          <p className="text-sm text-muted">Замените примеры своими данными. Строки с пометкой «(пример)» не загружаются.</p>
          <Button disabled={busy === "template"} onClick={() => grab("template")}>
            {busy === "template" ? "Готовим…" : "Скачать шаблон"}
          </Button>
        </Panel>
        <Panel className="grid gap-3">
          <h2 className="text-xl">Текущий реестр</h2>
          <p className="text-sm text-muted">Выгрузка с теми же колонками. Повторная загрузка обновит записи по коду или названию.</p>
          <Button variant="secondary" disabled={busy === "registry"} onClick={() => grab("registry")}>
            {busy === "registry" ? "Собираем…" : "Скачать реестр"}
          </Button>
        </Panel>
      </div> : null}
      {tab === "import" ? <Panel className="grid gap-3">
          <h2 className="text-xl">Загрузить файл</h2>
          <p className="text-sm text-muted">Книга .xlsx — лист на раздел. CSV — те же разделы подряд, каждый со строки #. Отсутствующий столбец не меняет поле, пустая ячейка его очищает. Импорт не ставит дату самооценки.</p>
          <label className="inline-flex h-11 cursor-pointer items-center justify-center rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg">
            {busy === "upload" ? "Загружаем…" : "Выбрать файл"}
            <input
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              disabled={busy === "upload"}
              onChange={async (event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setBusy("upload");
                try {
                  const contentBase64 = await fileToBase64(file);
                  const loaded = await Promise.race([
                    uploadRegistry({ data: { filename: file.name, contentBase64 } }),
                    new Promise<never>((_, reject) => {
                      setTimeout(() => reject(new Error("Ответ не пришёл за полторы минуты. Запись могла уже пройти: проверьте список, прежде чем отправлять тот же файл снова.")), 90_000);
                    }),
                  ]);
                  setResult(loaded);
                  await refresh();
                  const rejected = loaded.notes?.length ?? 0;
                  toast.success(rejected ? `Файл загружен, есть замечания: ${rejected}` : "Файл загружен");
                } catch (error) {
                  toast.error(messageOf(error));
                } finally {
                  setBusy("");
                }
              }}
            />
          </label>
        </Panel> : null}
      {tab === "import" && result ? (
        <Panel>
          <h2 className="text-xl">Что записано</h2>
          <ul className="mt-3 grid gap-1 text-sm sm:grid-cols-2">
            <li>Процессы: {result.processes}</li>
            <li>Подпроцессы: {result.subprocesses}</li>
            <li>Риски: {result.risks}</li>
            <li>Контроли: {result.controls}</li>
            <li>Индикаторы: {result.kris}</li>
            <li>ИТ: {result.it}</li>
            <li>Аутсорс: {result.os}</li>
            <li>ИИ: {result.ai}</li>
            <li>Справочники: {result.dictionaries}</li>
            <li>Рекомендации: {result.recommendations ?? 0}</li>
            <li>Инциденты: {result.incidents ?? 0}</li>
            <li>Оргструктура: {result.org}</li>
            <li>Сессии: {result.sessions}</li>
          </ul>
          {result.notes?.length ? (
            <ul className="mt-3 grid gap-1 text-sm text-danger">
              {result.notes.map((note) => <li key={note}>{note}</li>)}
            </ul>
          ) : null}
        </Panel>
      ) : null}
      {tab === "integrations" ? <Panel className="grid gap-4">
        <h2 className="text-xl">Программный обмен</h2>
        <p className="text-sm text-muted">
          GET возвращает данные реестра, PUT загружает их целиком или частично. Записи сопоставляются по коду или точному названию; отсутствие строки не удаляет запись. Журнал подтверждений доступен только для чтения.
        </p>
        <p className="text-sm">Адрес: <span className="font-mono text-xs">/api/v1/registry</span></p>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            disabled={busy === "probe"}
            onClick={async () => {
              setBusy("probe");
              try {
                const response = await fetch("/api/v1/registry");
                const body = await response.json();
                if (!response.ok) throw new Error(body.error || "Не удалось прочитать реестр");
                setProbe(`Процессов ${body.processes?.length ?? 0}, рисков ${body.risks?.length ?? 0}, контролей ${body.controls?.length ?? 0}`);
              } catch (error) {
                toast.error(messageOf(error));
              } finally {
                setBusy("");
              }
            }}
          >
            {busy === "probe" ? "Читаем…" : "Прочитать реестр"}
          </Button>
        </div>
        {probe ? <p className="text-sm">{probe}</p> : null}
        {isAdmin ? (
          <div className="grid gap-3 border-t border-line pt-3">
            <p className="text-sm text-muted">Скопируйте ключ после создания: повторный просмотр недоступен. Ключ на чтение не позволяет изменять данные. Отзыв ключа прекращает доступ.</p>
            <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_180px_auto] sm:items-end">
              <Field label="Название ключа">
                <TextInput value={label} placeholder="Витрина для смежной системы" onChange={(event) => setLabel(event.target.value)} />
              </Field>
              <Field label="Право">
                <SelectInput value={scope} onChange={(event) => setScope(event.target.value)}>
                  <option value="read">Только чтение</option>
                  <option value="write">Чтение и запись</option>
                </SelectInput>
              </Field>
              <Button
                disabled={busy === "key"}
                onClick={async () => {
                  setBusy("key");
                  try {
                    const created = await createApiKey({ data: { label, scope } });
                    setFreshToken(created.token);
                    setLabel("");
                    await refresh();
                    toast.success("Ключ создан. Скопируйте его сейчас");
                  } catch (error) {
                    toast.error(messageOf(error));
                  } finally {
                    setBusy("");
                  }
                }}
              >
                Выпустить ключ
              </Button>
            </div>
            {freshToken ? (
              <Field label="Секретный ключ" hint="Передавайте в заголовке Authorization: Bearer <ключ>. Сохраните ключ: повторный просмотр недоступен.">
                <TextInput readOnly value={freshToken} onFocus={(event) => event.currentTarget.select()} />
              </Field>
            ) : null}
            <ul className="grid gap-2 text-sm">
              {(keys.data ?? []).map((key) => (
                <li key={key.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
                  <span>
                    <span className="font-medium">{key.label}</span>
                    <span className="text-muted"> · {key.prefix}… · {key.scope === "write" ? "запись" : "чтение"}</span>
                    {key.revokedAt ? <span className="text-muted"> · отозван</span> : null}
                  </span>
                  {key.revokedAt ? null : (
                    <button
                      type="button"
                      className="text-danger"
                      onClick={async () => {
                        try {
                          await revokeApiKey({ data: key.id });
                          if (freshToken.startsWith(key.prefix)) setFreshToken("");
                          await refresh();
                        } catch (error) {
                          toast.error(messageOf(error));
                        }
                      }}
                    >
                      Отозвать
                    </button>
                  )}
                </li>
              ))}
              {keys.data && keys.data.length === 0 ? <li className="text-muted">Ключей пока нет.</li> : null}
            </ul>
          </div>
        ) : (
          <p className="text-sm text-muted">Выпустить ключ для другой системы может администратор.</p>
        )}
      </Panel> : null}
    </div>
  );
}

