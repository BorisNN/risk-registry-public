import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { confirmDiscard, useDraftSnapshot } from "@/components/card-draft";
import { blankEvent, OnEventEditor } from "@/components/on-event-editor";
import { OnEventImport } from "@/components/on-event-import";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { incidentEventAccess } from "@/lib/registry/access";
import { getOnEvents } from "@/lib/registry/on/events-api";
import { EVENT_KINDS, type EventInput, type SavedEvent } from "@/lib/registry/on/events";
import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArchiveButton } from "@/components/archive-button";
import { Shell } from "@/components/shell";
import { EmployeePicker } from "@/components/employee-picker";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, RequiredNote, SelectInput, TableWrap, Td, TextArea, TextInput, Th, recordLinkClass } from "@/components/ui";
import { DueAlerts } from "@/components/due-alerts";
import { archiveRecord, getAccess, getCatalogs, listIncidents, saveIncident } from "@/lib/registry/api";
import { assessedLine, dictValues, messageOf, subprocessPath } from "@/lib/registry/format";
import { SUR_INCIDENT_KEYS, incidentCardFields } from "@/lib/registry/template-profile";
import type { IncidentInput, IncidentRow } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/incidents")({
  validateSearch: (search: Record<string, unknown>): { card?: string } => ({
    card: typeof search.card === "string" ? search.card.slice(0, 80) : undefined,
  }),
  component: () => (
    <Shell>
      <IncidentsScreen />
    </Shell>
  ),
});

const blank = (): IncidentInput => ({
  id: "",
  name: "",
  happenedOn: "",
  description: "",
  riskId: "",
  impact: "",
  status: "Открыт",
  unit: "",
  cardKind: "операционный",
  card: {},
  dueOn: "",
  assignee: "",
  assigneeEmployeeId: "",
  pyrusTaskId: "",
  externalNo: "",
  links: [],
});

function openIncident(row: IncidentRow): IncidentInput {
  const card = { ...(row.card ?? {}) };
  return {
    ...row,
    happenedOn: row.happenedOn || card.eventDate || "",
    description: row.description || card.eventText || "",
    dueOn: row.dueOn || card.measureDue || card.deadline || "",
    assignee: row.assignee || card.assignee || "",
    assigneeEmployeeId: row.assigneeEmployeeId || "",
    externalNo: row.externalNo || card.externalNo || "",
    cardKind: row.cardKind || "операционный",
    card,
    links: row.links ?? [],
  };
}

const YES_NO = new Set(["operational", "clientTransfer", "regulatory", "report0420720"]);
const SUR_KEYS = new Set<string>(SUR_INCIDENT_KEYS);

function choiceHint(hint: string, key: string) {
  if (YES_NO.has(key) || hint === "Текстовое поле") return undefined;
  if (hint === "03.11.2026") return "Формат: ДД.ММ.ГГГГ";
  if (hint === "04.11.2026 07:48:16") return "Формат: ДД.ММ.ГГГГ ЧЧ:ММ:СС";
  if (hint === "1000.00") return "Сумма, например 1000.00";
  if (hint === "Имя контакта или email") return "ФИО или электронная почта";
  if (hint === "Одна из опций") return "Укажите значение текстом.";
  if (hint === "да или нет") return "Да — признак включён.";
  return hint;
}
const extraFields = incidentCardFields().filter((field) => !SUR_KEYS.has(field.key));
const surFields = incidentCardFields().filter((field) => SUR_KEYS.has(field.key));

export function IncidentsScreen({ linkedCardId }: { linkedCardId?: string }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["incidents", userId], () => listIncidents());
  const catalogs = useAuthedQuery(["catalogs", ["controls", "dictionaries", "employees", "it", "os", "processes", "risks", "subprocesses"]], () => getCatalogs({ data: ["controls", "dictionaries", "employees", "it", "os", "processes", "risks", "subprocesses"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const navigate = useNavigate();
  const scope = incidentEventAccess(access.data);
  const events = useAuthedQuery(["on-events", userId], () => getOnEvents(), scope.view || scope.own);
  const eventById = new Map(events.data?.map(row => [row.incidentId, row]));
  const [eventForm, setEventForm] = useState<{ row: EventInput | SavedEvent; editable: boolean } | null>(null);
  const [importOpen, setImportOpen] = useState(false);
  const [typeFilter, setTypeFilter] = useState("");
  const [codeFilter, setCodeFilter] = useState("");
  const [textFilter, setTextFilter] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [saving, setSaving] = useState(false);
  const needle = textFilter.trim().toLowerCase();
  const rows = (query.data ?? []).filter(row => {
    const event = eventById.get(row.id);
    const blob = `${row.id} ${row.name} ${row.riskName || ""} ${row.assignee || ""} ${row.unit || ""}`.toLowerCase();
    return (!typeFilter || event?.kind === typeFilter)
      && (!codeFilter || event?.code === codeFilter)
      && (!statusFilter || row.status === statusFilter)
      && (!needle || blob.includes(needle));
  });

  const [form, setForm] = useState<IncidentInput | null>(null);
  const markSaved = useDraftSnapshot<IncidentInput>(form);
  const baseline = useRef("");
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.incident"]);
  const onCard = form?.cardKind === "on_event";
  const canArchive = Boolean(access.data?.isAdmin || access.data?.allows["act.archive"]);
  const canSur = Boolean(access.data?.isAdmin || access.data?.allows["act.reassess"]);

  const routeSearch = Route.useSearch({ shouldThrow: false });
  const card = linkedCardId ?? routeSearch?.card;
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!card) {
      opened.current = undefined;
      return;
    }
    if (opened.current === card) return;
    const row = query.data?.find(row => row.id === card);
    if (!row || (row.cardKind === "on_event" && !eventById.has(row.id))) return;
    opened.current = card;
    openCard(row);
  }, [card, query.data, events.data]);

  function openCard(row: IncidentRow) {
    if (row.cardKind === "on_event") {
      const event = eventById.get(row.id);
      if (event) setEventForm({ row: event, editable: event.editable });
      return;
    }
    const next = openIncident(row);
    baseline.current = JSON.stringify(next);
    markSaved(next);
    setForm(next);
    if (!linkedCardId) void navigate({ to: "/incidents", search: { card: row.id }, replace: true });
  }

  async function onSave(mode: "draft" | "account") {
    if (!form || saving) return;
    setSaving(true);
    const status = mode === "draft" ? "Требует классификации" : form.status === "Требует классификации" ? "Открыт" : form.status;
    try {
      await saveIncident({
        data: {
          ...form,
          status,
          card: form.card ?? {},
          cardKind: Object.values(form.card ?? {}).some((value) => value.trim()) ? form.cardKind || "операционный" : form.cardKind ?? "",
        },
      });
      if (linkedCardId) {
        const next = { ...form, status };
        baseline.current = JSON.stringify(next);
        markSaved(next);
        setForm(next);
      } else {
        setForm(null);
      }
      await refresh();
      toast.success(mode === "draft"
        ? "Черновик сообщения сохранён. В итоговый учёт он не входит, пока нет риска."
        : status === "Закрыт" ? "Инцидент закрыт и записан в журнал" : "Инцидент записан в учёт");
    } catch (error) {
      toast.error(messageOf(error));
    } finally { setSaving(false); }
  }

  function patchCard(key: string, value: string) {
    if (!form) return;
    setForm({ ...form, card: { ...(form.card ?? {}), [key]: value } });
  }

  return (
    <div className="grid gap-6">
      {!linkedCardId ? <>
      <PageHeader
        kicker="События"
        title="Инциденты"
        lede="Сначала можно сохранить краткое сообщение без риска. Окончательный учёт требует связи с риском."
        actions={<>
          {scope.own || scope.manage ? <Button onClick={() => setEventForm({ row: blankEvent(), editable: true })}>Зарегистрировать простой или деградацию</Button> : null}
          {canEdit ? <Button variant="secondary" onClick={() => { const next = blank(); baseline.current = JSON.stringify(next); setForm(next); }}>Новый инцидент</Button> : null}
          {scope.manage ? <Button variant="secondary" onClick={() => setImportOpen(true)}>Импорт событий XLSX</Button> : null}
        </>}
      />
      <DueAlerts
        only="инцидент"
        title="Сроки мероприятий"
        note="Сроки мероприятий по инцидентам."
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Поиск"><TextInput value={textFilter} onChange={(event) => setTextFilter(event.target.value)} placeholder="Код, название, риск" /></Field>
        <Field label="Статус ведения"><SelectInput value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
          <option value="">Все статусы</option>
          {["Требует классификации", "Открыт", "В работе", "Закрыт"].map((item) => <option key={item}>{item}</option>)}
        </SelectInput></Field>
        {scope.view || scope.own ? <Field label="Тип события ОН"><SelectInput value={typeFilter} onChange={e => setTypeFilter(e.target.value)}>
          <option value="">Все инциденты</option>
          {Object.entries(EVENT_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectInput></Field> : null}
        {scope.view || scope.own ? <Field label="Код ТПр"><SelectInput value={codeFilter} onChange={e => setCodeFilter(e.target.value)}>
          <option value="">Все коды</option>
          {[...new Set(events.data?.map(row => row.code))].sort().map(code => <option key={code}>{code}</option>)}
        </SelectInput></Field> : null}
      </div>
      {query.data ? <p className="text-sm text-muted">Найдено {rows.length} из {query.data.length}</p> : null}
      {events.isError ? <ErrorNote message={messageOf(events.error)} onRetry={() => events.refetch()} /> : null}
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {query.data && !rows.length ? <EmptyState title={query.data.length ? "Ничего не найдено" : "Инцидентов нет"} body={query.data.length ? "Измените поиск или фильтры." : "Зарегистрируйте событие в реестре."} /> : null}
      {rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th>Код</Th>
              <Th>Событие</Th>
              <Th>Риск</Th>
              <Th>Статус</Th>
              <Th>Когда</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const event = eventById.get(row.id);
              return <tr key={row.id}>
                <Td className="font-mono text-xs">{row.id}</Td>
                <Td>
                  {row.cardKind === "on_event" && !event ? (
                    <span>
                      <span className="font-medium">{row.name}</span>
                      <span className="mt-1 block text-xs text-muted">Данные события недоступны.</span>
                    </span>
                  ) : (
                    <Link data-card-navigation="related" to="/incidents" search={{ card: row.id }} className={recordLinkClass}>{row.name}</Link>
                  )}
                  {event ? <span className="mt-1 block text-xs text-muted">{EVENT_KINDS[event.kind]} · {event.code} · {event.open ? "Продолжается" : `${new Intl.NumberFormat("ru", { maximumFractionDigits: 2 }).format(event.durationMinutes ?? 0)} мин`}</span> : null}
                  {event?.rtoBreached ? <span className="block text-xs font-medium text-danger">Превышено целевое время восстановления</span> : null}
                  <span className="mt-1 block text-xs text-muted">{assessedLine("Оценка СУР", row.surAssessedOn, row.surPrevAssessedOn)}</span>
                  {row.impact ? <span className="mt-1 block text-xs text-muted">{row.impact}</span> : null}
                  {row.dueOn || row.externalNo || row.pyrusTaskId ? (
                    <span className="mt-1 block text-xs text-muted">
                      {row.externalNo ? `№ ${row.externalNo}` : ""}
                      {row.dueOn ? `${row.externalNo ? " · " : ""}срок ${row.dueOn}` : ""}
                      {row.pyrusTaskId ? ` · Pyrus ${row.pyrusTaskId}` : ""}
                    </span>
                  ) : null}
                </Td>
                <Td>
                  {row.riskId ? <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.riskId }} className="underline-offset-2 hover:underline">{row.riskName || row.riskId}</Link> : "—"}
                </Td>
                <Td>{row.status}</Td>
                <Td>{row.happenedOn || "—"}</Td>
              </tr>;
            })}
          </tbody>
        </TableWrap>
      ) : null}
      {eventForm ? <OnEventEditor initial={eventForm.row} owner={scope.own} editable={eventForm.editable} close={() => setEventForm(null)} /> : null}
      {importOpen ? <OnEventImport close={() => setImportOpen(false)} /> : null}
      </> : query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : !form && !eventForm ? (() => {
        const row = query.data?.find((item) => item.id === linkedCardId);
        return row && opened.current === linkedCardId ? <Button variant="secondary" onClick={() => openCard(row)}>Открыть карточку</Button> : <p role="status">Карточка отсутствует или недоступна.</p>;
      })() : null}
      <Modal inlineCard open={!!form} onClose={() => {
        if (saving) return;
        if (!confirmDiscard(Boolean(form) && JSON.stringify(form) !== baseline.current)) return;
        setForm(null);
        if (!linkedCardId) void navigate({ to: "/incidents", search: {}, replace: true });
      }} title={form?.id ? "Инцидент" : "Новый инцидент"}>
        {form ? (
          <div className="grid gap-3">
            {!onCard ? <RequiredNote text="Для окончательного учёта нужны название и риск. Черновик сообщения можно сохранить без риска." /> : null}
            <h3 className="text-lg">Событие</h3>
            <Field label="Что произошло · обязательно"><TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
            <Field label="Когда произошло"><TextInput type="date" readOnly={onCard} value={form.happenedOn} onChange={(event) => setForm({ ...form, happenedOn: event.target.value })} /></Field>
            <Field label="Когда выявлено"><TextInput type="date" value={form.card?.detectedOn ?? ""} onChange={(event) => patchCard("detectedOn", event.target.value)} /></Field>
            <Field label="Описание"><TextArea readOnly={onCard} value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <Field label="Подразделение">
              <SelectInput value={form.unit} onChange={(event) => setForm({ ...form, unit: event.target.value })}>
                <option value="">Не указано</option>
                {dictValues(catalogs.data?.dictionaries, "unit").map((item) => <option key={item}>{item}</option>)}
              </SelectInput>
            </Field>
            <Field label="Известный риск" hint={onCard ? "Связь с риском можно указать позже" : "Без риска сохраняется только черновик «Требует классификации». В итоговый учёт такое сообщение не входит."}>
              <SelectInput value={form.riskId} onChange={(event) => setForm({ ...form, riskId: event.target.value })}>
                <option value="">Риск пока не известен</option>
                {(catalogs.data?.risks ?? []).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
              </SelectInput>
            </Field>
            {scope.manage && form.id && !onCard ? <Button variant="secondary" className="justify-self-start" onClick={() => {
              setEventForm({ row: blankEvent(form), editable: true });
              setForm(null);
            }}>Добавить данные о простое или деградации</Button> : null}
            <div className="grid gap-2 border-t border-line pt-3">
              <h3 className="text-lg">Связи</h3>
              <p className="text-sm text-muted">Добавьте связанные процессы, подпроцессы, ресурсы и контроли. Оценки контролей хранятся в паспорте контроля.</p>
              {([
                ["process", "Процесс", catalogs.data?.processes ?? []],
                ["subprocess", "Подпроцесс", (catalogs.data?.subprocesses ?? []).map((item) => ({
                  id: item.id,
                  name: subprocessPath(catalogs.data?.subprocesses ?? [], catalogs.data?.processes ?? [], item.id) || item.name,
                }))],
                ["it", "Система", catalogs.data?.it ?? []],
                ["os", "Аутсорс", catalogs.data?.os ?? []],
                ["control", "Контроль", catalogs.data?.controls ?? []],
              ] as const).map(([kind, title, options]) => {
                const chosen = (form.links ?? []).filter((item) => item.kind === kind);
                return (
                  <Field key={kind} label={title}>
                    <ul className="mb-2 grid gap-1 text-sm">
                      {chosen.map((item) => (
                        <li key={item.targetId} className="flex items-center justify-between gap-2">
                          <span>{options.find((option) => option.id === item.targetId)?.name || item.targetId}</span>
                          <button
                            type="button"
                            className="text-muted hover:text-danger"
                            onClick={() => setForm({ ...form, links: (form.links ?? []).filter((link) => !(link.kind === kind && link.targetId === item.targetId)) })}
                          >
                            Отвязать
                          </button>
                        </li>
                      ))}
                    </ul>
                    <SelectInput
                      value=""
                      onChange={(event) => {
                        const targetId = event.target.value;
                        if (!targetId || (form.links ?? []).some((link) => link.kind === kind && link.targetId === targetId)) return;
                        setForm({ ...form, links: [...(form.links ?? []), { kind, targetId }] });
                      }}
                    >
                      <option value="">Добавить</option>
                      {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
                    </SelectInput>
                  </Field>
                );
              })}
            </div>
            <h3 className="border-t border-line pt-3 text-lg">Последствия и мероприятия</h3>
            <Field label="Последствия и потери"><TextArea value={form.impact} onChange={(event) => setForm({ ...form, impact: event.target.value })} /></Field>
            {form.status === "Требует классификации" ? <p className="text-sm text-muted">Сообщение ждёт классификации. Это ещё не учтённый инцидент.</p> : null}
            <Field label="Статус ведения">
              <SelectInput value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value })}>
                {["Открыт", "В работе", "Закрыт"].map((item) => <option key={item}>{item}</option>)}
              </SelectInput>
            </Field>
            <Field label="Номер"><TextInput readOnly={onCard} value={form.externalNo ?? ""} onChange={(event) => setForm({ ...form, externalNo: event.target.value })} /></Field>
            <EmployeePicker
              label="Ответственный за мероприятия"
              employeeId={form.assigneeEmployeeId || ""}
              name={form.assignee ?? ""}
              options={catalogs.data?.employees ?? []}
              canCreate={Boolean(access.data?.isAdmin)}
              onChange={({ employeeId, name }) => setForm({ ...form, assignee: name, assigneeEmployeeId: employeeId })}
            />
            <Field label="Срок мероприятий"><TextInput type="date" value={form.dueOn ?? ""} onChange={(event) => setForm({ ...form, dueOn: event.target.value })} /></Field>
            <Field label="Номер задачи в Pyrus" hint="Укажите номер существующей задачи. Автоматическое создание задач не подключено.">
              <TextInput value={form.pyrusTaskId ?? ""} onChange={(event) => setForm({ ...form, pyrusTaskId: event.target.value })} />
            </Field>
            <details className="grid gap-3 border-t border-line pt-3">
              <summary className="cursor-pointer text-lg">Прочие реквизиты</summary>
              <div className="grid gap-3">
            {extraFields.map((field) => (
              <Field key={field.key} label={field.label} hint={choiceHint(field.hint, field.key)}>
                {YES_NO.has(field.key) ? (
                  <SelectInput aria-label={field.label} value={form.card?.[field.key] ?? ""} onChange={(event) => patchCard(field.key, event.target.value)}>
                    <option value="">Не указано</option>
                    <option value="да">Да</option>
                    <option value="нет">Нет</option>
                  </SelectInput>
                ) : field.max > 200 ? (
                  <TextArea value={form.card?.[field.key] ?? ""} onChange={(event) => patchCard(field.key, event.target.value)} />
                ) : (
                  <TextInput value={form.card?.[field.key] ?? ""} onChange={(event) => patchCard(field.key, event.target.value)} />
                )}
              </Field>
            ))}
              </div>
            </details>
            <div className="grid gap-3 border-t border-line pt-3">
              <h3 className="text-lg">Классификация СУР</h3>
              <p className="text-sm text-muted">
                Поля для отчётности заполняет СУРиВК. Они не изменяют рабочий статус инцидента.
              </p>
              <p className="text-sm text-muted">{assessedLine("Оценка СУР", form.surAssessedOn, form.surPrevAssessedOn)}</p>
              {surFields.map((field) => (
                <Field key={field.key} label={field.label} hint={choiceHint(field.hint, field.key)}>
                  {YES_NO.has(field.key) ? (
                    <SelectInput aria-label={field.label} value={form.card?.[field.key] ?? ""} disabled={!canSur} onChange={(event) => patchCard(field.key, event.target.value)}>
                      <option value="">Не указано</option>
                      <option value="да">Да</option>
                      <option value="нет">Нет</option>
                    </SelectInput>
                  ) : (
                    <TextInput value={form.card?.[field.key] ?? ""} disabled={!canSur} onChange={(event) => patchCard(field.key, event.target.value)} />
                  )}
                </Field>
              ))}
              {!canSur ? <p className="text-sm text-muted">Менять блок СУРиВК может сотрудник СУР или администратор.</p> : null}
            </div>
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                {form.id && form.status !== "Требует классификации" ? (
                  <Button disabled={saving} onClick={() => onSave("account")}>{saving ? "Сохраняем…" : "Сохранить изменения"}</Button>
                ) : (
                  <>
                    <Button variant="secondary" disabled={saving} onClick={() => onSave("draft")}>{saving ? "Сохраняем…" : "Сохранить черновик сообщения"}</Button>
                    <Button disabled={saving} onClick={() => onSave("account")}>{saving ? "Сохраняем…" : "Принять к учёту"}</Button>
                  </>
                )}
              </div>
            ) : <p className="text-sm text-muted">Для вашей роли это только просмотр.</p>}
            {form.id && canEdit && canArchive && !saving ? (
              <ArchiveButton
                title="Убрать инцидент в архив?"
                onConfirm={async () => {
                  await archiveRecord({ data: { kind: "incident", id: form.id } });
                  setForm(null);
                  await refresh();
                  toast.success("Инцидент в архиве");
                }}
              />
            ) : null}
          </div>
        ) : null}
      </Modal>
    </div>
  );
}


