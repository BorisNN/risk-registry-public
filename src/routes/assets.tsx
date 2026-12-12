import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useCardClose, useOpenRelated } from "@/components/card-navigation";
import { useDraftSnapshot } from "@/components/card-draft";
import { OnAssetProfileField, useOnAssetProfiles } from "@/components/on-infra-fields";
import { ASSET_KINDS } from "@/lib/registry/on/infra";
import { CoverageChips } from "@/components/coverage-chips";
import { useEffect, useRef, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { ArchiveButton, PurgeButton } from "@/components/archive-button";
import { Button, DictInput, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, RequiredNote, SelectInput, TableWrap, Td, TextArea, TextInput, Th, recordLinkClass } from "@/components/ui";
import { CreateNamed, LinkExisting, LinkSection, LinkVisibilityBar, RelatedRecordLink, useLinkVisibility } from "@/components/linker";
import { CounterpartyPicker } from "@/components/counterparty-picker";
import { createEntityDraft, dropDraftsForOwner, dropEntityDraft, draftsForOwner, useOwnerDrafts } from "@/components/related-drafts";
import { archiveRecord, getAccess, getCatalogs, linkAsset, linkControlSystem, listAi, listAssets, removeAi, removeAsset, saveAi, saveAsset, saveAssetCard, unlinkAsset, unlinkControlSystem } from "@/lib/registry/api";
import { dictValues, messageOf } from "@/lib/registry/format";
import type { AiRow, AssetInput, AssetRow } from "@/lib/registry/types";
import { IT_KEYCLOAK_KEY, IT_OBJECT_KINDS, IT_PYRUS_ID_KEY, IT_PYRUS_USER_KEY } from "@/lib/registry/template-catalog";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";
import { useCurrentUserState } from "@/lib/auth/use-current-user";

export const Route = createFileRoute("/assets")({
  validateSearch: (search: Record<string, unknown>): { card?: string } => ({
    card: typeof search.card === "string" ? search.card.slice(0, 80) : undefined,
  }),
  component: () => (
    <Shell>
      <AssetsScreen />
    </Shell>
  ),
});

const blank = (kind: "it" | "os"): AssetInput => ({
  id: "",
  kind,
  name: "",
  description: "",
  owner: "",
  isPd: "Нет",
  isTp: "Не связан",
  comment: "",
  objectKind: "",
  attributes: {},
  ...(kind === "os" ? { counterpartyId: "" } : {}),
});

export function AssetsScreen({ linkedCardId }: { linkedCardId?: string }) {
  const query = useAuthedQuery(["assets"], () => listAssets());
  const ai = useAuthedQuery(["ai"], () => listAi());
  const catalogs = useAuthedQuery(["catalogs", ["controls", "counterparties", "dictionaries", "processes"]], () => getCatalogs({ data: ["controls", "counterparties", "dictionaries", "processes"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const [form, setForm] = useState<AssetInput | null>(null);
  const [stamp, setStamp] = useState("");
  const markSaved = useDraftSnapshot<AssetInput>(linkedCardId ? form : null);
  const [aiCard, setAiCard] = useState<AiRow | null>(null);
  const [kind, setKind] = useState<"it" | "os" | "ai">("it");
  const [queryText, setQueryText] = useState("");
  const [creatingAi, setCreatingAi] = useState(false);
  const [onKind, setOnKind] = useState("");
  const on = useOnAssetProfiles();
  const onRows = new Map(on.profiles.data?.map(item => [item.itId, item]));
  const [aiName, setAiName] = useState("");
  const [aiGoal, setAiGoal] = useState("");
  const dict = catalogs.data?.dictionaries;
  const { vis, toggle } = useLinkVisibility();
  const userId = useCurrentUserState().user?.id ?? "";
  const closeCard = useCardClose();
  const openRelated = useOpenRelated();
  const ownerKey = `asset:${form?.kind || "it"}:${form?.id || "new"}`;
  const owned = useOwnerDrafts(ownerKey);
  const canArchive = Boolean(access.data?.isAdmin || access.data?.allows["act.archive"]);
  const canAddAi = Boolean(access.data?.isAdmin || (access.data?.allows["view.assets"] && access.data.allows["act.edit"]));
  const current = form?.id ? (query.data ?? []).find((row) => row.kind === form.kind && row.id === form.id) : undefined;
  const rows = (query.data ?? []).filter((row) => {
    if (kind === "ai" || row.kind !== kind) return false;
    const words = queryText.trim().toLowerCase();
    if (words && !`${row.id} ${row.name} ${row.owner} ${row.processes}`.toLowerCase().includes(words)) return false;
    if (!onKind || kind !== "it" || !on.read) return true;
    const profile = row.kind === "it" ? onRows.get(row.id) : undefined;
    return onKind === "critical" ? profile?.criticalOrEvent : profile?.kind === onKind;
  });

  const routeSearch = Route.useSearch({ shouldThrow: false });
  const card = linkedCardId ?? routeSearch?.card;
  const opened = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!card) {
      opened.current = undefined;
      return;
    }
    if (opened.current === card) return;
    const row = query.data?.find(row => `${row.kind}:${row.id}` === card);
    if (!row) return;
    opened.current = card;
    openCard(row);
  }, [card, query.data]);

  function openCard(row: AssetRow) {
    const next: AssetInput = {
      id: row.id, kind: row.kind, name: row.name, description: row.description, owner: row.owner, isPd: row.isPd, isTp: row.isTp, comment: row.comment,
      objectKind: row.objectKind, attributes: row.attributes,
      ...(row.kind === "os" ? { counterpartyId: row.counterpartyId ?? "" } : {}),
    };
    markSaved(next);
    setStamp(row.updatedAt || "");
    setForm(next);
  }

  async function onSave() {
    if (!form) return;
    try {
      const pending = draftsForOwner(`asset:${form.kind}:${form.id || "new"}`).filter((item) => item.localAccepted && !item.serverId);
      const saved = pending.length
        ? await saveAssetCard({
          data: {
            asset: form,
            expectedUpdatedAt: stamp,
            creates: pending.map((item) => item.entity === "process"
              ? { kind: "process", name: String(item.payload.name ?? ""), process: item.payload }
              : { kind: "control", name: String(item.payload.name ?? ""), control: item.payload }) as any,
          },
        })
        : await saveAsset({ data: form });
      const next = { ...form, id: saved.id };
      markSaved(next);
      setForm(next);
      if ("updatedAt" in saved && typeof saved.updatedAt === "string") setStamp(saved.updatedAt);
      dropDraftsForOwner(`asset:${form.kind}:${form.id || "new"}`);
      await refresh();
      toast.success(form.id ? "Сохранено" : pending.length ? "Ресурс и связанные карточки записаны вместе." : "Сохранено — теперь можно связать процесс");
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  function openDraft(entity: "process" | "control", name: string) {
    if (!form) return;
    const payload = entity === "process"
      ? { id: "", name, description: "", owner: "", direction: "", isPd: "Нет", isTp: "Не связан", comment: "", units: [] }
      : { id: "", name, description: "", frequency: "", executor: "", executorEmployeeId: "", source: "", comment: "", controlType: "", goal: "", procedureText: "", coverage: "", owner: "", ownerEmployeeId: "", reviewer: "", automation: "", actionKind: "", triggerText: "", exceptionRule: "", evidence: "", evidencePlace: "", deviationAction: "", implStatus: "", basis: "" };
    const draft = createEntityDraft({
      entity,
      sourceSaved: Boolean(form.id),
      anchor: form.kind === "os"
        ? { kind: "os", assetId: form.id, ownerKey: `asset:${form.kind}:${form.id || "new"}` }
        : entity === "control"
          ? { kind: "it", assetId: form.id, itId: form.id, ownerKey: `asset:${form.kind}:${form.id || "new"}` }
          : { kind: "it", assetId: form.id, ownerKey: `asset:${form.kind}:${form.id || "new"}` },
      payload,
      note: form.id ? "Будет связан с этим ресурсом" : "Будет создано при сохранении исходной карточки",
    });
    openRelated?.({ kind: entity === "process" ? "process" : "control", id: "", draftKey: draft.key });
  }

  return (
    <div className="grid gap-6">
      {!linkedCardId ? <>
      <PageHeader
        title="Ресурсы"
        lede="Название открывает карточку. ИТ-системы, внешние исполнители и использование ИИ ведутся отдельно."
        actions={
          <>
            {kind === "it" ? <Button onClick={() => setForm(blank("it"))}>Создать ИТ-систему</Button> : null}
            {kind === "os" ? <Button onClick={() => setForm(blank("os"))}>Создать внешнего исполнителя</Button> : null}
            {kind === "ai" && canAddAi ? <Button onClick={() => setCreatingAi(true)}>Добавить использование ИИ</Button> : null}
          </>
        }
      />
      <div className="flex flex-wrap gap-2">
        {([["it", "ИТ-системы"], ["os", "Внешние исполнители"], ["ai", "Использование ИИ"]] as const).map(([value, label]) => (
          <Button key={value} variant={kind === value ? "primary" : "secondary"} onClick={() => setKind(value)}>{label}</Button>
        ))}
      </div>
      {kind !== "ai" ? <input aria-label="Поиск ресурса" value={queryText} onChange={(event) => setQueryText(event.target.value)} placeholder="Код, название, владелец или процесс" className="h-11 max-w-md rounded-sm border border-line-strong bg-surface px-3 text-sm" /> : null}
      {on.read && kind === "it" ? <div className="max-w-sm">
        <Field label="Классификация для операционной надёжности"><SelectInput value={onKind} onChange={event => setOnKind(event.target.value)}>
          <option value="">Все ресурсы</option>
          {Object.entries(ASSET_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          <option value="critical">АС, критичные к событиям операционного риска</option>
        </SelectInput></Field>
        {on.profiles.isError ? <ErrorNote message={messageOf(on.profiles.error)} onRetry={() => on.profiles.refetch()} /> : null}
      </div> : null}
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {!query.isPending && kind !== "ai" && rows.length === 0 ? <EmptyState title={queryText.trim() ? "Ничего не найдено" : "Ресурсов нет"} body={queryText.trim() ? "Измените поиск." : "Добавьте систему или подрядчика."} /> : null}
      {kind !== "ai" && rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th>Тип</Th>
              <Th>Наименование</Th>
              <Th>ПДн</Th>
              <Th>Отметка ТП</Th>
              <Th>Процессы</Th>
              <Th>Внёс</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={`${row.kind}-${row.id}`}>
                <Td>{row.kind === "it" ? (row.objectKind ? `ИТ · ${row.objectKind}` : "ИТ") : "Аутсорс"}</Td>
                <Td>
                  <Link data-card-navigation="related" to="/assets" search={{ card: `${row.kind}:${row.id}` }} className={recordLinkClass}>{row.name}</Link>
                </Td>
                <Td>{row.isPd}</Td>
                <Td>{row.isTp}</Td>
                <Td>{row.processes || "—"}</Td>
                <Td>{row.authorLabel}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      ) : null}
      {kind === "ai" ? <Panel className="grid gap-3">
        <h2 className="text-xl">Использование ИИ</h2>
        {(ai.data ?? []).length === 0 ? <p className="text-sm text-muted">Записей нет.</p> : (
          <TableWrap>
            <thead><tr><Th>Название</Th><Th>Цель</Th><Th>Процесс</Th></tr></thead>
            <tbody>
              {(ai.data ?? []).map((item) => (
                <tr key={item.id}>
                  <Td><button type="button" className={recordLinkClass} onClick={() => setAiCard(item)}>{item.name}</button></Td>
                  <Td>{item.goal || "—"}</Td>
                  <Td>{item.processName || "—"}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        )}
        {creatingAi && canAddAi ? <div className="grid gap-2 sm:grid-cols-[1fr_1fr_auto]">
          <TextInput aria-label="Название использования ИИ" value={aiName} placeholder="Название" onChange={(event) => setAiName(event.target.value)} />
          <TextInput aria-label="Цель использования ИИ" value={aiGoal} placeholder="Цель использования" onChange={(event) => setAiGoal(event.target.value)} />
          <Button
            variant="secondary"
            onClick={async () => {
              try {
                await saveAi({ data: { id: "", name: aiName, goal: aiGoal, processId: "" } });
                setAiName("");
                setAiGoal("");
                setCreatingAi(false);
                await refresh();
                toast.success("Сохранено");
              } catch (error) {
                toast.error(messageOf(error));
              }
            }}
          >
            Сохранить
          </Button>
        </div> : null}
      </Panel> : null}
      </> : query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : !form ? <p role="status">Карточка отсутствует или недоступна.</p> : null}
      <Modal inlineCard open={!!form} onClose={() => setForm(null)} title={form?.kind === "os" ? "Внешний исполнитель" : "ИТ-система"}>
        {form ? (
          <div className="grid gap-3">
            <RequiredNote />
            <Field label="Название · обязательно"><TextInput value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></Field>
            {form.kind === "it" ? (
              <>
                <Field label="Тип из шаблона ИТ" hint="Выберите тип объекта из справочника ИТ.">
                  <SelectInput value={form.objectKind ?? ""} onChange={(event) => setForm({ ...form, objectKind: event.target.value })}>
                    <option value="">Не указан</option>
                    {IT_OBJECT_KINDS.map((item) => <option key={item}>{item}</option>)}
                  </SelectInput>
                </Field>
                <Field label="Keycloak id" hint="Идентификатор объекта в Keycloak, если он известен.">
                  <TextInput value={form.attributes?.[IT_KEYCLOAK_KEY] ?? ""} onChange={(event) => setForm({ ...form, attributes: { ...(form.attributes ?? {}), [IT_KEYCLOAK_KEY]: event.target.value } })} />
                </Field>
                <Field label="Pyrus User ID">
                  <TextInput value={form.attributes?.[IT_PYRUS_USER_KEY] ?? ""} onChange={(event) => setForm({ ...form, attributes: { ...(form.attributes ?? {}), [IT_PYRUS_USER_KEY]: event.target.value } })} />
                </Field>
                <Field label="id-pyrus" hint="Идентификатор существующей записи в Pyrus.">
                  <TextInput value={form.attributes?.[IT_PYRUS_ID_KEY] ?? ""} onChange={(event) => setForm({ ...form, attributes: { ...(form.attributes ?? {}), [IT_PYRUS_ID_KEY]: event.target.value } })} />
                </Field>
              </>
            ) : (
              <CounterpartyPicker
                partyId={form.counterpartyId ?? ""}
                name={form.counterpartyId ? "" : form.name}
                parties={catalogs.data?.counterparties ?? []}
                canCreate={Boolean(access.data?.isAdmin || access.data?.allows["act.edit"] || access.data?.allows["act.accept"])}
                onChange={(next) => setForm({ ...form, counterpartyId: next.id, name: next.id && !form.name.trim() ? next.name : form.name })}
              />
            )}
            <Field label="Описание"><TextArea value={form.description} onChange={(event) => setForm({ ...form, description: event.target.value })} /></Field>
            <DictInput label="Владелец" value={form.owner} onChange={(owner) => setForm({ ...form, owner })} options={dictValues(dict, "employee")} />
            <DictInput label="Персональные данные" value={form.isPd} onChange={(isPd) => setForm({ ...form, isPd })} options={dictValues(dict, "pd")} />
            <DictInput
              label="Отметка «технологический процесс»"
              hint="Это не код ТПр и не карточка технологического участка."
              value={form.isTp}
              onChange={(isTp) => setForm({ ...form, isTp })}
              options={dictValues(dict, "tp")}
            />
            <Field label="Комментарий"><TextArea value={form.comment} onChange={(event) => setForm({ ...form, comment: event.target.value })} /></Field>
            {form.kind === "it" && form.id ? <OnAssetProfileField id={form.id} /> : null}
            {form.id ? <CoverageChips target={{ entityKind: "asset", entityId: `${form.kind}:${form.id}` }} /> : null}
            <div className="grid gap-3">
                <LinkVisibilityBar vis={vis} toggle={toggle} />
                <LinkSection
                  title="Процессы"
                  can={form.kind === "os" ? "Выберите процессы, в которых участвует внешний исполнитель." : "Выберите процессы, в которых используется ИТ-система."}
                  total={current?.processLinks.length ?? 0}
                  mine={current?.processLinks.filter((item) => item.createdBy === userId).length ?? 0}
                  vis={vis}
                >
                  <ul className="grid gap-1">
                    {(current?.processLinks ?? []).map((item) => (
                      <li key={item.linkId} className="flex items-center justify-between text-sm">
                        <RelatedRecordLink kind="process" id={item.id}>{item.name}</RelatedRecordLink>
                        <button
                          type="button"
                          className="text-muted hover:text-danger"
                          onClick={async () => {
                            await unlinkAsset({ data: { kind: form.kind, linkId: item.linkId } });
                            await refresh();
                          }}
                        >
                          Отвязать
                        </button>
                      </li>
                    ))}
                  </ul>
                  {owned.filter((item) => item.localAccepted && item.entity === "process").map((item) => (
                    <p key={item.key} className="flex justify-between text-sm">
                      <button type="button" onClick={() => openRelated?.({ kind: "process", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
                      <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
                    </p>
                  ))}
                  <div className="flex flex-wrap gap-2">
                    {form.id ? (
                      <LinkExisting
                        placeholder="Привязать существующий процесс"
                        options={catalogs.data?.processes ?? []}
                        onPick={async (processId) => {
                          try {
                            await linkAsset({ data: { kind: form.kind, assetId: form.id, name: "", processId, subprocessId: "" } });
                            await refresh();
                            toast.success("Процесс привязан");
                          } catch (error) {
                            toast.error(messageOf(error));
                          }
                        }}
                      />
                    ) : null}
                    <CreateNamed noun="процесс" options={catalogs.data?.processes ?? []} onOpen={(name) => openDraft("process", name)} />
                  </div>
                </LinkSection>
                {form.kind === "it" ? (
                  <LinkSection
                    title="Контроли"
                    can="Выберите контроли, связанные с ИТ-системой."
                    total={current?.controlLinks.length ?? 0}
                    mine={current?.controlLinks.filter((item) => item.createdBy === userId).length ?? 0}
                    vis={vis}
                  >
                    <ul className="grid gap-1">
                      {(current?.controlLinks ?? []).map((item) => (
                        <li key={item.id} className="flex items-center justify-between text-sm">
                          <RelatedRecordLink kind="control" id={item.id}>{item.name}</RelatedRecordLink>
                          <button
                            type="button"
                            className="text-muted hover:text-danger"
                            onClick={async () => {
                              await unlinkControlSystem({ data: { controlId: item.id, itId: form.id } });
                              await refresh();
                            }}
                          >
                            Отвязать
                          </button>
                        </li>
                      ))}
                    </ul>
                    {owned.filter((item) => item.localAccepted && item.entity === "control").map((item) => (
                      <p key={item.key} className="text-sm">Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</p>
                    ))}
                    <div className="flex flex-wrap gap-2">
                      {form.id ? (
                        <LinkExisting
                          placeholder="Привязать существующий контроль"
                          options={catalogs.data?.controls ?? []}
                          onPick={async (controlId) => {
                            try {
                              await linkControlSystem({ data: { controlId, itId: form.id, itName: "" } });
                              await refresh();
                              toast.success("Контроль привязан");
                            } catch (error) {
                              toast.error(messageOf(error));
                            }
                          }}
                        />
                      ) : null}
                      <CreateNamed noun="контроль" options={catalogs.data?.controls ?? []} onOpen={(name) => openDraft("control", name)} />
                    </div>
                  </LinkSection>
                ) : null}
              </div>
            <Button onClick={onSave}>Сохранить изменения</Button>
            {form.id && canArchive ? (
              <ArchiveButton
                title="Убрать ресурс в архив?"
                onConfirm={async () => {
                  await archiveRecord({ data: { kind: form.kind, id: form.id } });
                  setForm(null);
                  await refresh();
                  toast.success("Ресурс в архиве");
                  if (linkedCardId) closeCard?.();
                }}
              />
            ) : null}
            {form.id && access.data?.isAdmin ? (
              <PurgeButton
                title="Удалить ресурс навсегда?"
                onConfirm={async () => {
                  await removeAsset({ data: { kind: form.kind, id: form.id } });
                  setForm(null);
                  await refresh();
                  toast.success("Ресурс удалён");
                }}
              />
            ) : null}
          </div>
        ) : null}
      </Modal>
      <Modal open={!!aiCard} onClose={() => setAiCard(null)} title={aiCard?.name || "Использование ИИ"}>
        {aiCard ? (
          <div className="grid gap-3">
            <p className="text-sm text-muted">{aiCard.goal || "Цель не указана"}{aiCard.processName ? ` · ${aiCard.processName}` : ""}</p>
            <div className="flex flex-wrap items-center gap-3">
              {canArchive ? (
                <ArchiveButton
                  title="Убрать запись об ИИ в архив?"
                  onConfirm={async () => {
                    await archiveRecord({ data: { kind: "ai", id: aiCard.id } });
                    setAiCard(null);
                    await refresh();
                    toast.success("Запись в архиве");
                  }}
                />
              ) : null}
              {access.data?.isAdmin ? (
                <PurgeButton
                  title="Удалить запись об ИИ навсегда?"
                  onConfirm={async () => {
                    await removeAi({ data: aiCard.id });
                    setAiCard(null);
                    await refresh();
                    toast.success("Запись удалена");
                  }}
                />
              ) : null}
            </div>
          </div>
        ) : null}
      </Modal>
    </div>
  );
}


