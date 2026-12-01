import { useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { EmployeePicker } from "@/components/employee-picker";
import { Button, EmptyState, ErrorNote, Field, PageHeader, PageSkeleton, Panel, SelectInput, TextArea, TextInput } from "@/components/ui";
import { getPyrusRecommendations, exchangeRecommendationFn, getAccess, getCatalogs, getRecommendationHistory, listRecommendations, refreshPyrusStatusesFn, saveRecommendationFn } from "@/lib/registry/api";
import { RECOMMENDATION_EVENT_LABEL, formatDateTime } from "@/lib/registry/audit-view";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/recommendations")({
  validateSearch: (search: Record<string, unknown>): { processId?: string; testId?: number; auditId?: string; continuityLineId?: number; id?: string } => ({
    processId: typeof search.processId === "string" ? search.processId : undefined,
    testId: typeof search.testId === "number" ? search.testId : undefined,
    auditId: typeof search.auditId === "string" ? search.auditId : undefined,
    continuityLineId: Number.isSafeInteger(Number(search.continuityLineId)) && Number(search.continuityLineId) > 0 ? Number(search.continuityLineId) : undefined,
    id: typeof search.id === "string" ? search.id : undefined,
  }),
  component: () => (
    <Shell>
      <RecommendationsScreen />
    </Shell>
  ),
});

const REC_STATUS = ["Открыта", "В работе", "Выполнена", "Подтверждена", "Отклонена"];
const CLOSED = ["Подтверждена", "Отклонена"];
const blank = { id: "", title: "", body: "", owner: "", ownerEmployeeId: "", dueOn: "", status: "Открыта", pyrusRef: "", processId: "", riskId: "", riskLevel: "", followupNote: "", savedDue: "", dueReason: "" };

function RecommendationsScreen() {
  const rows = useAuthedQuery(["recommendations"], () => listRecommendations());
  const access = useAuthedQuery(["access"], () => getAccess());
  const catalogs = useAuthedQuery(["catalogs", ["employees"]], () => getCatalogs({ data: ["employees"] }));
  const refresh = useRefresh();
  const search = Route.useSearch();
  const [form, setForm] = useState(() => ({ ...blank, processId: search.processId ?? "" }));
  const [createPyrus, setCreatePyrus] = useState(false);
  const [saving, setSaving] = useState(false);
  const pyrus = useAuthedQuery(["pyrus-recommendations"], () => getPyrusRecommendations());
  const pyrusOn = Boolean(pyrus.data?.configured);
  const canReview = Boolean(access.data?.isAdmin || access.data?.allows["act.review"]);
  const canPlan = Boolean(access.data?.isAdmin || access.data?.allows["act.plan"]);
  if (rows.isPending) return <PageSkeleton />;
  if (rows.isError) return <ErrorNote message={messageOf(rows.error)} onRetry={() => rows.refetch()} />;
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Moscow" }).format(new Date());
  const list = rows.data ?? [];

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="Проверки"
        title="Рекомендации"
        lede="Ведите рекомендации, сроки исполнения и результаты постконтроля. Для каждой рекомендации укажите срок и уровень риска. Закрывает рекомендацию — подтверждает исполнение или отклоняет — руководитель СУРиВК."
      />
      {canPlan && pyrusOn ? <PyrusRefresh /> : null}
      {list.length === 0 ? <EmptyState title="Рекомендаций нет" body="Создайте рекомендацию или загрузите лист «Рекомендации» через раздел «Шаблон»." /> : null}
      <ul className="grid gap-3">
        {list.map((item) => (
          <li key={item.id} id={`rec-${item.id}`}>
            <Panel className={`grid gap-1${search.id === item.id ? " ring-2 ring-accent" : ""}`}>
              <button
                type="button"
                className="justify-self-start text-left font-medium underline-offset-2 hover:underline"
                onClick={() => setForm({
                  id: item.id,
                  title: item.title,
                  body: item.body,
                  owner: item.owner,
                  ownerEmployeeId: item.ownerEmployeeId || "",
                  dueOn: item.dueOn,
                  status: item.status,
                  pyrusRef: item.pyrusRef,
                  processId: item.processId,
                  riskId: item.riskId,
                  riskLevel: item.riskLevel,
                  followupNote: item.followupNote,
                  savedDue: item.dueOn,
                  dueReason: "",
                })}
              >
                {item.title}
              </button>
              <Link to="/recommendations/$id" params={{ id: item.id }} className="justify-self-start text-sm underline-offset-2 hover:underline">
                Открыть карточку мониторинга
              </Link>
              <p className="text-sm text-muted">
                {item.status}{item.riskLevel ? ` · риск ${item.riskLevel}` : ""}{item.owner ? ` · ${item.owner}` : ""}{item.dueOn ? ` · срок ${item.dueOn}` : ""}
                {item.processName ? ` · ${item.processName}` : ""}
                {item.riskName ? ` · ${item.riskName}` : ""}
              </p>
              {item.dueOn && item.dueOn < today && !item.verifiedOn && item.status !== "Отклонена" ? <p className="text-sm text-danger">Просрочена</p> : null}
              {item.followupNote ? <p className="text-sm">Постконтроль{item.verifiedOn ? ` · ${item.verifiedOn}` : ""} · {item.followupNote}</p> : null}
              {item.testId ? <p className="text-sm">Тест №{item.testId}</p> : null}
              {item.continuityLineId ? <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(item.continuityLineId) }} className="text-sm underline-offset-2 hover:underline">Испытание непрерывности</Link> : null}
              {item.auditId ? (
                <Link data-card-navigation="related" to="/audits/$id" params={{ id: item.auditId }} className="text-sm underline-offset-2 hover:underline">
                  Проверка: {item.auditName || item.auditId}
                </Link>
              ) : null}
              <RecommendationHistory id={item.id} />
              {canPlan ? <PyrusRecommendation id={item.id} /> : null}
              {item.body ? <p className="text-sm">{item.body}</p> : null}
              {item.processId ? (
                <Link data-card-navigation="related" to="/processes/$id" params={{ id: item.processId }} className="text-sm underline-offset-2 hover:underline">
                  Открыть процесс
                </Link>
              ) : null}
            </Panel>
          </li>
        ))}
      </ul>
      {canPlan ? (
        <Panel className="grid gap-3">
          <h2 id="recommendation-editor" className="text-xl">{form.id ? "Обновить рекомендацию" : "Новая рекомендация"}</h2>
          {!form.id && search.continuityLineId ? <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(search.continuityLineId) }} className="text-sm underline-offset-2 hover:underline">Основание · испытание непрерывности</Link> : null}
          <Field label="Рекомендация"><TextInput value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} /></Field>
          <Field label="Как исполняем"><TextArea value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <EmployeePicker
              label="Ответственный"
              employeeId={form.ownerEmployeeId}
              name={form.owner}
              options={catalogs.data?.employees ?? []}
              canCreate={Boolean(access.data?.isAdmin)}
              onChange={({ employeeId, name }) => setForm({ ...form, owner: name, ownerEmployeeId: employeeId })}
            />
            <Field label="Срок"><TextInput type="date" value={form.dueOn} onChange={(event) => setForm({ ...form, dueOn: event.target.value })} /></Field>
            <Field label="Уровень риска">
              <SelectInput value={form.riskLevel} onChange={(event) => setForm({ ...form, riskLevel: event.target.value })}>
                <option value="">Выберите уровень</option>{["Высокий", "Средний", "Низкий"].map((level) => <option key={level}>{level}</option>)}
              </SelectInput>
            </Field>
            <Field label="Статус">
              <SelectInput value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
                {REC_STATUS.filter((status) => canReview || !CLOSED.includes(status) || form.status === status).map((item) => <option key={item}>{item}</option>)}
              </SelectInput>
            </Field>
            <Field label="Номер в Pyrus, если уже есть"><TextInput value={form.pyrusRef} onChange={(event) => setForm({ ...form, pyrusRef: event.target.value })} /></Field>
          </div>
          {!canReview ? <p className="text-sm text-muted">Когда исполнение готово к проверке, поставьте статус «Выполнена». Подтвердит или отклонит рекомендацию руководитель СУРиВК.</p> : null}
          {!canReview && CLOSED.includes(form.status) ? <p className="text-sm text-danger">Рекомендация закрыта. Изменить её может только руководитель СУРиВК.</p> : null}
          {form.id && form.savedDue && form.dueOn !== form.savedDue ? (
            <Field label="Причина переноса срока">
              <TextArea value={form.dueReason} placeholder="Обязательно: почему срок меняется" onChange={(event) => setForm({ ...form, dueReason: event.target.value })} />
            </Field>
          ) : null}
          {form.id ? <Field label={form.status === "Отклонена" ? "Почему рекомендация отклонена" : "Результат постконтроля"}><TextArea value={form.followupNote} onChange={(event) => setForm({ ...form, followupNote: event.target.value })} /></Field> : null}
          {!form.id ? (
            pyrusOn ? (
              <label className="flex items-start gap-2 text-sm">
                <input type="checkbox" className="mt-1 size-4" checked={createPyrus} disabled={Boolean(form.pyrusRef.trim())} onChange={(event) => setCreatePyrus(event.target.checked)} />
                <span>Создать задачу в Pyrus<span className="block text-xs text-muted">После сохранения рекомендации будет создана задача на исполнение; статус исполнения затем подтягивается кнопкой «Обновить статусы из Pyrus».{form.pyrusRef.trim() ? " Номер Pyrus уже указан — привяжите задачу в карточке." : ""}</span></span>
              </label>
            ) : <p className="text-xs text-muted">Создание задачи в Pyrus недоступно: обмен с Pyrus не настроен.</p>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button
              disabled={saving}
              onClick={async () => {
                setSaving(true);
                try {
                  const { savedDue: _savedDue, ...data } = form;
                  const saved = await saveRecommendationFn({ data: { ...data, testId: form.id ? undefined : search.testId, auditId: form.id ? undefined : search.auditId, continuityLineId: form.id ? undefined : search.continuityLineId } });
                  const sendToPyrus = !form.id && createPyrus && pyrusOn && !form.pyrusRef.trim();
                  setForm(blank);
                  setCreatePyrus(false);
                  toast.success("Рекомендация записана");
                  if (sendToPyrus && saved?.id) {
                    try {
                      const done = await exchangeRecommendationFn({ data: { id: saved.id, operation: "send" } });
                      toast.success(`Создана задача Pyrus №${done.taskId}`);
                    } catch (error) {
                      toast.error(`Рекомендация сохранена, но задача Pyrus не создана: ${messageOf(error)}. Повторите из карточки рекомендации.`);
                    }
                  }
                  await refresh();
                } catch (error) {
                  toast.error(messageOf(error));
                } finally {
                  setSaving(false);
                }
              }}
            >
              {form.id ? "Обновить" : "Добавить"}
            </Button>
            {form.id ? <Button variant="ghost" onClick={() => setForm(blank)}>Новая</Button> : null}
          </div>
        </Panel>
      ) : null}
    </div>
  );
}



function PyrusRecommendation({ id }: { id: string }) {
  const query = useAuthedQuery(["pyrus-recommendations"], () => getPyrusRecommendations());
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [taskId, setTaskId] = useState("");
  const row = query.data?.rows.find(item => item.id === id);
  async function exchange(operation: "send" | "pull" | "bind") {
    setBusy(true);
    try {
      const done = await exchangeRecommendationFn({ data: { id, operation, taskId: taskId.trim() } });
      toast.success(operation === "pull"
        ? done.applied ? `Статус из Pyrus: ${done.applied}. Подтверждение — после постконтроля руководителем СУРиВК.` : `В Pyrus: ${done.remoteStatus || "статус не задан"}. Статус рекомендации не изменился.`
        : "Связь с Pyrus обновлена");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); await query.refetch(); refresh(); }
  }
  if (query.isPending) return <p className="text-sm text-muted">Проверяем связь с Pyrus…</p>;
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  if (!query.data?.configured) return <p className="text-sm text-muted">Pyrus: {query.data?.note}</p>;
  const labels: Record<string, string> = { sending: "обмен начат", synced: "обмен завершён", error: "ошибка обмена", uncertain: "требуется сверка задачи", idle: "задача не создана" };
  return <div className="grid gap-2 border-t border-line pt-3 mt-2" aria-busy={busy}>
    <p className="text-sm" role="status">Pyrus: {busy ? "выполняется обмен…" : labels[row?.state ?? "idle"]}{row?.taskId ? ` · задача №${row.taskId}` : ""}</p>
    {row?.error ? <p className="text-sm text-danger">{row.error}</p> : null}
    {row?.remoteStatus ? <p className="text-sm">Исполнение в Pyrus: {row.remoteStatus}{row.statusCheckedAt ? ` (проверено ${formatDateTime(row.statusCheckedAt)})` : ""}. Подтверждение постконтроля оформляется в карточке рекомендации.</p> : null}
    {row?.remoteResult ? <p className="text-sm whitespace-pre-wrap">Результат исполнителя: {row.remoteResult}</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button disabled={busy || row?.state === "uncertain"} onClick={() => exchange("send")}>{row?.taskId ? "Обновить задачу в Pyrus" : "Создать задачу в Pyrus"}</Button>
      {row?.taskId ? <Button disabled={busy} onClick={() => exchange("pull")}>Получить статус и результат из Pyrus</Button> : null}
    </div>
    {!row?.taskId ? <div className="flex flex-wrap items-end gap-2">
      <Field label="Номер существующей задачи Pyrus"><TextInput value={taskId} onChange={event => setTaskId(event.target.value)} inputMode="numeric" /></Field>
      <Button disabled={busy || !taskId.trim()} onClick={() => exchange("bind")}>Привязать задачу</Button>
      <p className="text-xs text-muted w-full">Код связи в форме Pyrus: risk-registry:recommendation:{id}</p>
    </div> : null}
  </div>;
}

/** «Обновить статусы из Pyrus»: забирает статус исполнения по всем рекомендациям со связанной задачей. */
function PyrusRefresh() {
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<string[]>([]);
  return (
    <Panel className="grid gap-2">
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={busy} onClick={async () => {
          setBusy(true);
          try {
            const done = await refreshPyrusStatusesFn();
            setReport([
              `Проверено задач: ${done.checked}; статус изменён: ${done.updated.length}; ошибок: ${done.errors.length}.`,
              ...done.updated.map((row) => `«${row.title}» → ${row.status}`),
              ...done.errors.map((row) => `«${row.title}»: ${row.error}`),
            ]);
            toast.success(`Статусы из Pyrus обновлены: изменено ${done.updated.length}`);
            await refresh();
          } catch (error) {
            toast.error(messageOf(error));
          } finally {
            setBusy(false);
          }
        }}>{busy ? "Обновляем…" : "Обновить статусы из Pyrus"}</Button>
        <span className="text-sm text-muted">«В работе» и «Выполнена» в Pyrus переносятся в статус рекомендации и пишутся в её историю. Подтверждает исполнение руководитель СУРиВК.</span>
      </div>
      {report.length ? <ul className="grid gap-1 text-sm">{report.map((line, index) => <li key={index}>{line}</li>)}</ul> : null}
    </Panel>
  );
}

const EVENT_LABEL = RECOMMENDATION_EVENT_LABEL;

function RecommendationHistory({ id }: { id: string }) {
  return (
    <details className="text-sm">
      <summary className="cursor-pointer text-muted">История</summary>
      <HistoryList id={id} />
    </details>
  );
}

function HistoryList({ id }: { id: string }) {
  const history = useAuthedQuery(["recommendation-history", id], () => getRecommendationHistory({ data: id }));
  if (history.isPending) return <p className="text-muted">Загружаем историю…</p>;
  if (history.isError) return <ErrorNote message={messageOf(history.error)} onRetry={() => history.refetch()} />;
  return (
    <ul className="mt-1 grid gap-1">
      {(history.data ?? []).map((event) => (
        <li key={event.id}>
          <span className="text-muted">{formatDateTime(event.createdAt)} · {event.actorLabel || "—"} · </span>
          {EVENT_LABEL[event.kind] ?? event.kind}
          {event.kind === "created" ? `: ${event.toStatus}${event.toDue ? `, срок ${event.toDue}` : ""}` : null}
          {event.kind === "status" || event.kind === "closed" || event.kind === "pyrus" ? `: ${event.fromStatus} → ${event.toStatus}` : null}
          {event.kind === "due" ? `: ${event.fromDue || "—"} → ${event.toDue || "—"}` : null}
          {event.note ? `. ${event.note}` : null}
        </li>
      ))}
    </ul>
  );
}

