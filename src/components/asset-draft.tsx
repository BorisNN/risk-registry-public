import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useState } from "react";
import { toast } from "sonner";
import { useCardClose } from "@/components/card-navigation";
import { changedCount, useLeaveGuard, useSaveGuard } from "@/components/card-draft";
import { CounterpartyPicker } from "@/components/counterparty-picker";
import { dropDraftsForOwner, patchEntityDraft, useEntityDraft, useOwnerDrafts } from "@/components/related-drafts";
import { Button, CardActions, DictInput, Field, PageHeader, RequiredNote, SelectInput, TextArea, TextInput } from "@/components/ui";
import { getAccess, getCatalogs, saveAnchoredCard } from "@/lib/registry/api";
import { dictValues, messageOf } from "@/lib/registry/format";
import { anchorPayload } from "@/lib/registry/related-card";
import { IT_KEYCLOAK_KEY, IT_OBJECT_KINDS, IT_PYRUS_ID_KEY, IT_PYRUS_USER_KEY } from "@/lib/registry/template-catalog";
import type { AssetInput } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const FIELDS = ["name", "description", "owner", "isPd", "isTp", "comment", "objectKind", "counterpartyId"] as const;

export function AssetDraftCard({ draftKey }: { draftKey: string }) {
  const hosted = useEntityDraft(draftKey);
  const closeCard = useCardClose();
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const catalogs = useAuthedQuery(["catalogs", ["counterparties", "dictionaries"]], () => getCatalogs({ data: ["counterparties", "dictionaries"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const owned = useOwnerDrafts(draftKey);
  const [form, setForm] = useState<AssetInput>(() => (hosted?.payload as AssetInput | undefined) ?? {
    id: "", kind: "it", name: "", description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "",
  });
  const [base] = useState(form);
  const [saving, setSaving] = useState(false);
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const dirty = changedCount(base, form, FIELDS) > 0 || owned.some((item) => item.localAccepted);
  useLeaveGuard(dirty);
  useSaveGuard(saving);
  if (!hosted) return <p className="text-sm text-muted">Черновик ресурса уже закрыт.</p>;

  function patch(partial: Partial<AssetInput>) {
    setForm((current) => {
      const next = { ...current, ...partial };
      patchEntityDraft(draftKey, { payload: next });
      return next;
    });
  }

  async function onSave() {
    if (saving || !canEdit || !form.name.trim()) return;
    setSaving(true);
    try {
      if (!hosted || !hosted.sourceSaved && !hosted.serverId) {
        patchEntityDraft(draftKey, { payload: form, localAccepted: true });
        toast.success("Черновик принят. Будет создано при сохранении исходной карточки.");
        closeCard?.();
        return;
      }
      const saved = await saveAnchoredCard({
        data: {
          kind: form.kind,
          asset: { ...form, id: hosted.serverId || "" },
          anchor: anchorPayload(hosted.anchor),
          requestKey: hosted.requestKey,
          expectedUpdatedAt: hosted.expectedUpdatedAt,
        },
      });
      patchEntityDraft(draftKey, { serverId: saved.id, payload: { ...form, id: saved.id }, localAccepted: false, expectedUpdatedAt: saved.updatedAt });
      dropDraftsForOwner(draftKey);
      await refresh();
      toast.success("Ресурс сохранён и связан. Исходная карточка не записывалась.");
      closeCard?.();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setSaving(false);
    }
  }

  const dict = catalogs.data?.dictionaries;
  return (
    <div className="grid gap-3">
      <PageHeader
        kicker={form.kind === "os" ? "Внешний исполнитель" : "ИТ-система"}
        title={form.name || "Карточка ресурса"}
        lede={hosted.sourceSaved ? "Полная карточка. Сохранение связывает её с источником и не записывает поля источника." : "Будет создано при сохранении исходной карточки."}
      />
      <RequiredNote />
      <Field label="Название · обязательно"><TextInput disabled={!canEdit} value={form.name} onChange={(event) => patch({ name: event.target.value })} /></Field>
      {form.kind === "it" ? (
        <>
          <Field label="Тип из шаблона ИТ">
            <SelectInput disabled={!canEdit} value={form.objectKind ?? ""} onChange={(event) => patch({ objectKind: event.target.value })}>
              <option value="">Не указан</option>
              {IT_OBJECT_KINDS.map((item) => <option key={item}>{item}</option>)}
            </SelectInput>
          </Field>
          <Field label="Keycloak id"><TextInput disabled={!canEdit} value={form.attributes?.[IT_KEYCLOAK_KEY] ?? ""} onChange={(event) => patch({ attributes: { ...(form.attributes ?? {}), [IT_KEYCLOAK_KEY]: event.target.value } })} /></Field>
          <Field label="Pyrus User ID"><TextInput disabled={!canEdit} value={form.attributes?.[IT_PYRUS_USER_KEY] ?? ""} onChange={(event) => patch({ attributes: { ...(form.attributes ?? {}), [IT_PYRUS_USER_KEY]: event.target.value } })} /></Field>
          <Field label="id-pyrus"><TextInput disabled={!canEdit} value={form.attributes?.[IT_PYRUS_ID_KEY] ?? ""} onChange={(event) => patch({ attributes: { ...(form.attributes ?? {}), [IT_PYRUS_ID_KEY]: event.target.value } })} /></Field>
        </>
      ) : (
        <CounterpartyPicker
          partyId={form.counterpartyId ?? ""}
          name={form.name}
          parties={catalogs.data?.counterparties ?? []}
          canCreate={Boolean(access.data?.isAdmin || access.data?.allows["act.edit"] || access.data?.allows["act.accept"])}
          onChange={(next) => patch({ counterpartyId: next.id, name: next.id && !form.name.trim() ? next.name : form.name })}
        />
      )}
      <Field label="Описание"><TextArea disabled={!canEdit} value={form.description} onChange={(event) => patch({ description: event.target.value })} /></Field>
      <DictInput label="Владелец" value={form.owner} onChange={(owner) => patch({ owner })} options={dictValues(dict, "employee")} disabled={!canEdit} />
      <DictInput label="Персональные данные" value={form.isPd} onChange={(isPd) => patch({ isPd })} options={dictValues(dict, "pd")} disabled={!canEdit} />
      <DictInput label="Отметка «технологический процесс»" value={form.isTp} onChange={(isTp) => patch({ isTp })} options={dictValues(dict, "tp")} disabled={!canEdit} />
      <Field label="Комментарий"><TextArea disabled={!canEdit} value={form.comment} onChange={(event) => patch({ comment: event.target.value })} /></Field>
      <CardActions>
        <Button disabled={saving || !canEdit || !form.name.trim()} onClick={() => void onSave()}>
          {saving ? "Сохраняем…" : hosted.serverId ? "Сохранить изменения" : hosted.sourceSaved ? "Сохранить и связать" : "Принять в черновик"}
        </Button>
      </CardActions>
    </div>
  );
}

