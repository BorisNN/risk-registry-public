import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useOpenRelated } from "@/components/card-navigation";
import { useDraftSnapshot } from "@/components/card-draft";
import { KriFacts } from "@/components/kri-facts";
import { appetiteAccess } from "@/lib/registry/access";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createFileRoute, Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { EmployeePicker } from "@/components/employee-picker";
import { ArchiveButton, PurgeButton } from "@/components/archive-button";
import { Button, DictInput, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, RequiredNote, TableWrap, Td, TextArea, TextInput, Th, recordLinkClass } from "@/components/ui";
import { CreateNamed, LinkExisting, LinkSection, LinkVisibilityBar, RelatedRecordLink, useLinkVisibility } from "@/components/linker";
import { createEntityDraft, dropDraftsForOwner, dropEntityDraft, draftsForOwner, useOwnerDrafts } from "@/components/related-drafts";
import { archiveRecord, getAccess, getCatalogs, linkKriToRisk, listKris, removeKri, saveKri, saveKriCard, unlinkKri } from "@/lib/registry/api";
import { dictChoices, dictValues, messageOf } from "@/lib/registry/format";
import type { KriInput, KriRow } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/kri")({
  validateSearch: (search: Record<string, unknown>): { card?: string } => ({
    card: typeof search.card === "string" ? search.card.slice(0, 80) : undefined,
  }),
  component: () => (
    <Shell>
      <KriScreen />
    </Shell>
  ),
});

const blank = (): KriInput => ({
  id: "",
  name: "",
  metric: "",
  frequency: "",
  owner: "",
  ownerEmployeeId: "",
  source: "",
  indicators: "",
  comment: "",
  kriType: "",
});

export function KriScreen({ linkedCardId, pageId }: { linkedCardId?: string; pageId?: string }) {
  const query = useAuthedQuery(["kris"], () => listKris());
  const catalogs = useAuthedQuery(["catalogs", ["aliases", "dictionaries", "employees", "risks"]], () => getCatalogs({ data: ["aliases", "dictionaries", "employees", "risks"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const navigate = useNavigate();
  const rights = appetiteAccess(access.data);
  const [form, setForm] = useState<KriInput | null>(null);
  const [stamp, setStamp] = useState("");
  const markSaved = useDraftSnapshot<KriInput>(linkedCardId ? form : null);
  const [queryText, setQueryText] = useState("");
  const openRelated = useOpenRelated();
  const ownerKey = `kri:${form?.id || "new"}`;
  const owned = useOwnerDrafts(ownerKey);
  const dict = catalogs.data?.dictionaries;
  const { vis, toggle } = useLinkVisibility();
  const userId = useCurrentUserState().user?.id ?? "";
  const canArchive = Boolean(access.data?.isAdmin || access.data?.allows["act.archive"]);
  const current = form?.id ? query.data?.find((row) => row.id === form.id) : undefined;
  const needle = queryText.trim().toLowerCase();
  const found = (query.data ?? []).filter((row) => !needle || `${row.id} ${row.name} ${row.owner} ${row.metric}`.toLowerCase().includes(needle));

  const routeSearch = Route.useSearch({ shouldThrow: false });
  const card = linkedCardId ?? pageId ?? routeSearch?.card;
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!card) {
      opened.current = undefined;
      return;
    }
    if (opened.current === card) return;
    const row = query.data?.find(row => row.id === card);
    if (!row) return;
    opened.current = card;
    fill(row);
    // fill зависит от черновика карточки; эффект должен срабатывать только при смене адреса или списка.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [card, query.data]);

  function fill(row: KriRow) {
    const next: KriInput = {
      id: row.id, name: row.name, metric: row.metric, frequency: row.frequency, owner: row.owner, ownerEmployeeId: row.ownerEmployeeId || "",
      source: row.source, indicators: row.indicators, comment: row.comment, kriType: row.kriType,
    };
    markSaved(next);
    setStamp(row.updatedAt || "");
    setForm(next);
  }

  async function onSave() {
    if (!form) return;
    try {
      const pending = draftsForOwner(`kri:${form.id || "new"}`).filter((item) => item.localAccepted && !item.serverId && item.entity === "risk");
      const saved = pending.length
        ? await saveKriCard({ data: { kri: form, createRisks: pending.map((item) => ({ name: String(item.payload.name ?? ""), risk: item.payload })) as any, expectedUpdatedAt: stamp } })
        : await saveKri({ data: form });
      const next = { ...form, id: saved.id };
      markSaved(next);
      setForm(next);
      if ("updatedAt" in saved && typeof saved.updatedAt === "string") setStamp(saved.updatedAt);
      dropDraftsForOwner(`kri:${form.id || "new"}`);
      if (!linkedCardId) void navigate({ to: "/kri", search: { card: saved.id }, replace: true });
      await refresh();
      toast.success(form.id ? "Индикатор сохранён" : pending.length ? "Индикатор, новые риски и связи записаны вместе." : "Индикатор сохранён — теперь можно привязать риск");
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  function openRiskDraft(name: string) {
    if (!form) return;
    const draft = createEntityDraft({
      entity: "risk",
      sourceSaved: Boolean(form.id),
      anchor: { kind: "kri", kriId: form.id, ownerKey: `kri:${form.id || "new"}` },
      payload: { id: "", name, description: "", owner: "", ownerEmployeeId: "", levelBefore: "Не оценено", levelAfter: "Не оценено", comment: "", riskType: "", status: "Черновик", unit: "", scope: "", causes: "", eventText: "", consequences: "", source: "", basis: "", nextReview: "", treatment: "" },
      note: form.id ? "Будет связан с этим индикатором" : "Будет создано при сохранении исходной карточки",
    });
    openRelated?.({ kind: "risk", id: "", draftKey: draft.key });
  }

  return (
    <div className="grid gap-6">
      {!linkedCardId && !pageId ? <>
      <PageHeader
        title="Индикаторы риска"
        lede="Название открывает карточку. Порог сигнала берётся из риск-аппетита, текстовое описание в расчёт не входит."
        actions={<Button onClick={() => setForm(blank())}>Новый индикатор</Button>}
      />
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      <input
        value={queryText}
        onChange={(event) => setQueryText(event.target.value)}
        placeholder="Код, название или владелец"
        aria-label="Поиск индикатора"
        className="h-11 max-w-md rounded-sm border border-line-strong bg-surface px-3 text-sm"
      />
      {query.data && query.data.length === 0 ? <EmptyState title="Индикаторов нет" body="Добавьте индикатор и привяжите его к риску." /> : null}
      {query.data && query.data.length > 0 && found.length === 0 ? <EmptyState title="Ничего не найдено" body="Измените поиск." /> : null}
      {found.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th>Код</Th>
              <Th>Индикатор</Th>
              <Th>Метрика</Th>
              <Th>Тип</Th>
              <Th>Владелец</Th>
              <Th>Риски</Th>
              <Th>Процессы</Th>
            </tr>
          </thead>
          <tbody>
            {found.map((row) => (
              <tr key={row.id}>
                <Td className="font-mono text-xs">{row.id}</Td>
                <Td>
                  <Link data-card-navigation="related" to="/kri/$id" params={{ id: row.id }} className={recordLinkClass}>{row.name}</Link>
                </Td>
                <Td>{row.metric || "—"}</Td>
                <Td>{row.kriType || "—"}</Td>
                <Td>{row.owner || "—"}</Td>
                <Td>{row.risks || "—"}</Td>
                <Td>{row.processes || "—"}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      ) : null}
      </> : query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : !form ? <p role="status">Карточка отсутствует или недоступна.</p> : null}
      {pageId ? <Link to="/kri" search={{}} className="text-sm underline underline-offset-2">К реестру индикаторов риска</Link> : null}
      <KriFrame page={Boolean(pageId)} open={!!form} title={form?.id ? "Индикатор риска" : "Новый индикатор"} onClose={() => { setForm(null); if (!linkedCardId) void navigate({ to: "/kri", search: {}, replace: true }); }}>
        {form ? (
          <div className="grid gap-3">
            <RequiredNote />
            <Field label="Название · обязательно"><TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
            <Field label="Метрика"><TextInput value={form.metric} onChange={(event) => setForm({ ...form, metric: event.target.value })} /></Field>
            <DictInput label="Тип" value={form.kriType} onChange={(kriType) => setForm({ ...form, kriType })} options={dictValues(dict, "kri_type")} />
            <DictInput label="Частота" value={form.frequency} onChange={(frequency) => setForm({ ...form, frequency })} options={dictChoices(dict, "frequency", form.frequency, catalogs.data?.aliases)} />
            <EmployeePicker
              label="Владелец"
              employeeId={form.ownerEmployeeId || ""}
              name={form.owner}
              options={catalogs.data?.employees ?? []}
              canCreate={Boolean(access.data?.isAdmin)}
              onChange={({ employeeId, name }) => setForm({ ...form, owner: name, ownerEmployeeId: employeeId })}
            />
            <Field label="Источник"><TextInput value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })} /></Field>
            <Field label="Текстовое описание порогов" hint="Справочный текст. В сравнение факта не входит: сигнал считает только утверждённый лимит риск-аппетита."><TextInput readOnly={!rights.edit} value={form.indicators} onChange={(event) => setForm({ ...form, indicators: event.target.value })} /></Field>
            <Field label="Комментарий"><TextArea value={form.comment} onChange={(event) => setForm({ ...form, comment: event.target.value })} /></Field>
            {form.id ? <KriFacts key={form.id} id={form.id} canOpenLimits={rights.view} /> : null}
            {form.id && !pageId ? <Link to="/kri/$id" params={{ id: form.id }} data-card-navigation="page" className="text-sm underline underline-offset-2">Открыть на отдельной странице</Link> : null}
            <div className="grid gap-3">
                <LinkVisibilityBar vis={vis} toggle={toggle} />
                <LinkSection
                  title="Риски"
                  can="Выберите связанные риски или создайте новый."
                  total={current?.riskLinks.length ?? 0}
                  mine={current?.riskLinks.filter((item) => item.createdBy === userId).length ?? 0}
                  vis={vis}
                >
                  <ul className="grid gap-1">
                    {(current?.riskLinks ?? []).map((item) => (
                      <li key={item.linkId} className="flex items-center justify-between text-sm">
                        <RelatedRecordLink kind="risk" id={item.id}>{item.name}</RelatedRecordLink>
                        <button
                          type="button"
                          className="text-muted hover:text-danger"
                          onClick={async () => {
                            await unlinkKri({ data: item.linkId });
                            await refresh();
                          }}
                        >
                          Отвязать
                        </button>
                      </li>
                    ))}
                    {owned.filter((item) => item.localAccepted && item.entity === "risk").map((item) => (
                      <li key={item.key} className="flex items-center justify-between text-sm">
                        <button type="button" className="underline-offset-2 hover:underline" onClick={() => openRelated?.({ kind: "risk", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
                        <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
                      </li>
                    ))}
                  </ul>
                  <div className="flex flex-wrap gap-2">
                    {form.id ? (
                      <LinkExisting
                        placeholder="Привязать существующий риск"
                        options={catalogs.data?.risks ?? []}
                        onPick={async (riskId) => {
                          try {
                            await linkKriToRisk({
                              data: { riskId, kriId: form.id, name: "", metric: "", kriType: "", frequency: "", owner: "", source: "", indicators: "", comment: "" },
                            });
                            await refresh();
                            toast.success("Риск привязан");
                          } catch (error) {
                            toast.error(messageOf(error));
                          }
                        }}
                      />
                    ) : null}
                    <CreateNamed noun="риск" options={catalogs.data?.risks ?? []} onOpen={openRiskDraft} />
                  </div>
                </LinkSection>
              </div>
            <div className="flex flex-wrap items-center gap-3">
              <Button onClick={onSave}>Сохранить изменения</Button>
              {form.id && canArchive ? (
                <ArchiveButton
                  title="Убрать индикатор в архив?"
                  onConfirm={async () => {
                    await archiveRecord({ data: { kind: "kri", id: form.id } });
                    setForm(null);
                    await refresh();
                    toast.success("Индикатор в архиве");
                  }}
                />
              ) : null}
              {form.id && access.data?.isAdmin ? (
                <PurgeButton
                  title="Удалить индикатор навсегда?"
                  onConfirm={async () => {
                    await removeKri({ data: form.id });
                    setForm(null);
                    await refresh();
                    toast.success("Индикатор удалён");
                  }}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </KriFrame>
    </div>
  );
}

function KriFrame({ page, open, title, onClose, children }: { page: boolean; open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  if (page) return <div className="grid gap-3">{children}</div>;
  return <Modal inlineCard open={open} onClose={onClose} title={title}>{children}</Modal>;
}


