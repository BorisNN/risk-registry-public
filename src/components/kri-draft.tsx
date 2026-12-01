import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useState } from "react";
import { toast } from "sonner";
import { useCardClose } from "@/components/card-navigation";
import { changedCount, useLeaveGuard, useSaveGuard } from "@/components/card-draft";
import { EmployeePicker } from "@/components/employee-picker";
import { patchEntityDraft, useEntityDraft } from "@/components/related-drafts";
import { Button, CardActions, DictInput, Field, PageHeader, RequiredNote, TextArea, TextInput } from "@/components/ui";
import { getAccess, getCatalogs, saveAnchoredCard } from "@/lib/registry/api";
import { dictChoices, dictValues, messageOf } from "@/lib/registry/format";
import { anchorPayload } from "@/lib/registry/related-card";
import type { KriInput } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const FIELDS = ["name", "metric", "frequency", "owner", "ownerEmployeeId", "source", "indicators", "comment", "kriType"] as const;

export function KriDraftCard({ draftKey }: { draftKey: string }) {
  const hosted = useEntityDraft(draftKey);
  const closeCard = useCardClose();
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const catalogs = useAuthedQuery(["catalogs", ["aliases", "dictionaries", "employees"]], () => getCatalogs({ data: ["aliases", "dictionaries", "employees"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const [form, setForm] = useState<KriInput>(() => (hosted?.payload as KriInput | undefined) ?? {
    id: "", name: "", metric: "", frequency: "", owner: "", ownerEmployeeId: "", source: "", indicators: "", comment: "", kriType: "",
  });
  const [base] = useState(form);
  const [saving, setSaving] = useState(false);
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  useLeaveGuard(changedCount(base, form, FIELDS) > 0);
  useSaveGuard(saving);
  if (!hosted) return <p className="text-sm text-muted">Черновик индикатора уже закрыт.</p>;

  function patch(partial: Partial<KriInput>) {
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
          kind: "kri",
          kri: { ...form, id: hosted.serverId || "" },
          anchor: anchorPayload(hosted.anchor),
          requestKey: hosted.requestKey,
          expectedUpdatedAt: hosted.expectedUpdatedAt,
        },
      });
      patchEntityDraft(draftKey, { serverId: saved.id, payload: { ...form, id: saved.id }, localAccepted: false, expectedUpdatedAt: saved.updatedAt });
      await refresh();
      toast.success("Индикатор сохранён и связан. Исходная карточка не записывалась.");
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
        kicker={hosted.serverId || "Новый индикатор"}
        title={form.name || "Карточка индикатора"}
        lede={hosted.sourceSaved ? "Те же поля, что у самостоятельной карточки. Источник этой командой не сохраняется." : "Будет создано при сохранении исходной карточки."}
      />
      <RequiredNote />
      <Field label="Название · обязательно"><TextInput disabled={!canEdit} value={form.name} onChange={(event) => patch({ name: event.target.value })} /></Field>
      <Field label="Метрика"><TextInput disabled={!canEdit} value={form.metric} onChange={(event) => patch({ metric: event.target.value })} /></Field>
      <DictInput label="Тип" value={form.kriType} onChange={(kriType) => patch({ kriType })} options={dictValues(dict, "kri_type")} disabled={!canEdit} />
      <DictInput label="Частота" value={form.frequency} onChange={(frequency) => patch({ frequency })} options={dictChoices(dict, "frequency", form.frequency, catalogs.data?.aliases)} disabled={!canEdit} />
      <EmployeePicker label="Владелец" employeeId={form.ownerEmployeeId || ""} name={form.owner} options={catalogs.data?.employees ?? []} canCreate={Boolean(access.data?.isAdmin)} onChange={({ employeeId, name }) => patch({ owner: name, ownerEmployeeId: employeeId })} />
      <Field label="Источник"><TextInput disabled={!canEdit} value={form.source} onChange={(event) => patch({ source: event.target.value })} /></Field>
      <Field label="Текстовое описание порогов"><TextInput disabled={!canEdit} value={form.indicators} onChange={(event) => patch({ indicators: event.target.value })} /></Field>
      <Field label="Комментарий"><TextArea disabled={!canEdit} value={form.comment} onChange={(event) => patch({ comment: event.target.value })} /></Field>
      <CardActions>
        <Button disabled={saving || !canEdit || !form.name.trim()} onClick={() => void onSave()}>
          {saving ? "Сохраняем…" : hosted.serverId ? "Сохранить изменения" : hosted.sourceSaved ? "Сохранить и связать" : "Принять в черновик"}
        </Button>
      </CardActions>
    </div>
  );
}

