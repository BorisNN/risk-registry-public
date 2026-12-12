import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArchiveButton, PurgeButton } from "@/components/archive-button";
import { ControlAttestation } from "@/components/control-attestation";
import { CoverageChips } from "@/components/coverage-chips";
import { changedCount, confirmDiscard, useLeaveGuard, useSaveGuard } from "@/components/card-draft";
import { useCardClose, useOpenRelated } from "@/components/card-navigation";
import { EmployeePicker } from "@/components/employee-picker";
import { CreateNamed, LinkExisting, LinkSection, LinkVisibilityBar, RelatedRecordLink, useLinkVisibility } from "@/components/linker";
import { createEntityDraft, dropDraftsForOwner, dropEntityDraft, patchEntityDraft, useEntityDraft, useOwnerDrafts } from "@/components/related-drafts";
import {
  Button,
  CardActions,
  DictInput,
  ErrorNote,
  Field,
  PageHeader,
  PageSkeleton,
  RequiredNote,
  SelectInput,
  TextArea,
  TextInput,
} from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { EFFECTIVENESS } from "@/lib/registry/access";
import { archiveRecord, getAccess, getCatalogs, listControls, removeControl, saveAnchoredCard, saveControlCard, saveControlMarks } from "@/lib/registry/api";
import { dictChoices, dictValues, messageOf, assessedLine } from "@/lib/registry/format";
import type { ControlInput } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const FIELDS = ["name", "description", "frequency", "executor", "executorEmployeeId", "source", "comment", "controlType", "goal", "procedureText", "coverage", "owner", "ownerEmployeeId", "reviewer", "automation", "actionKind", "triggerText", "exceptionRule", "evidence", "evidencePlace", "deviationAction", "implStatus", "basis"] as const;

function blankControl(name = ""): ControlInput {
  return {
    id: "", name, description: "", frequency: "", executor: "", executorEmployeeId: "", source: "", comment: "", controlType: "",
    goal: "", procedureText: "", coverage: "", owner: "", ownerEmployeeId: "", reviewer: "", automation: "", actionKind: "",
    triggerText: "", exceptionRule: "", evidence: "", evidencePlace: "", deviationAction: "", implStatus: "", basis: "",
  };
}

type LinkDraft = {
  addRisks: { id: string; name: string }[];
  removeRisks: { linkId: number; name: string }[];
  addSystems: { id: string; name: string }[];
  removeSystems: { id: string; name: string }[];
};

const emptyLinks = (): LinkDraft => ({ addRisks: [], removeRisks: [], addSystems: [], removeSystems: [] });

export function ControlEditor({ id, mode = "page", draftKey, initialRisk, onSaved }: { id: string | null; mode?: "page" | "modal"; draftKey?: string; initialRisk?: { id: string; name: string }; onSaved?: (id: string) => void | Promise<void> }) {
  const hosted = useEntityDraft(draftKey);
  const navigate = useNavigate();
  const closeCard = useCardClose();
  const openRelated = useOpenRelated();
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const query = useAuthedQuery(["controls"], () => listControls(), !draftKey || Boolean(hosted?.serverId || id));
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries", "aliases", "employees", "risks", "it"]], () => getCatalogs({ data: ["dictionaries", "aliases", "employees", "risks", "it"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const ownerRef = useRef(`control-${draftKey || id || "new"}`);
  const ownerKey = draftKey || id || ownerRef.current;
  const owned = useOwnerDrafts(ownerKey);
  const currentId = hosted?.serverId || id || "";
  const row = currentId ? query.data?.find((item) => item.id === currentId) : undefined;
  const [form, setForm] = useState<ControlInput>(() => (hosted?.payload as ControlInput | undefined) ?? blankControl());
  const [base, setBase] = useState<ControlInput>(() => (hosted?.payload as ControlInput | undefined) ?? blankControl());
  const [links, setLinks] = useState<LinkDraft>(emptyLinks);
  const [marks, setMarks] = useState({ sur: "", audit: "" });
  const [savedMarks, setSavedMarks] = useState({ sur: "", audit: "" });
  const [stamp, setStamp] = useState(hosted?.expectedUpdatedAt ?? "");
  const [saving, setSaving] = useState(false);
  const [savingMarks, setSavingMarks] = useState(false);
  const { vis, toggle } = useLinkVisibility();
  const userId = useCurrentUserState().user?.id ?? "";
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const canMark = Boolean(access.data?.isAdmin || access.data?.allows["act.mark"]);
  const canArchive = Boolean(access.data?.isAdmin || access.data?.allows["act.archive"]);
  const readOnly = Boolean(access.data) && !canEdit;
  const fieldEdits = changedCount(base, form, FIELDS);
  const linkEdits = links.addRisks.length + links.removeRisks.length + links.addSystems.length + links.removeSystems.length;
  const markEdits = marks.sur !== savedMarks.sur || marks.audit !== savedMarks.audit;
  const localDrafts = owned.filter((item) => item.localAccepted && !item.serverId);
  useLeaveGuard(fieldEdits > 0 || linkEdits > 0 || markEdits || localDrafts.length > 0);
  useSaveGuard(saving || savingMarks);

  useEffect(() => {
    if (!row || fieldEdits > 0 || linkEdits > 0) return;
    const next = rowToInput(row);
    setForm(next);
    setBase(next);
    setStamp(row.updatedAt || "");
    if (!markEdits) {
      const nextMarks = { sur: row.surResult || "", audit: row.auditResult || "" };
      setMarks(nextMarks);
      setSavedMarks(nextMarks);
    }
  }, [row, fieldEdits, linkEdits, markEdits]);

  if ((currentId && query.isPending) || access.isPending) return <PageSkeleton />;
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  if (currentId && query.data && !row) return <ErrorNote message="Контроль не найден или недоступен." />;

  const dict = catalogs.data?.dictionaries;
  const removedRisks = new Set(links.removeRisks.map((item) => item.linkId));
  const removedSystems = new Set(links.removeSystems.map((item) => item.id));
  const visibleRisks = (row?.riskLinks ?? []).filter((item) => !removedRisks.has(item.linkId));
  const visibleSystems = (row?.systemLinks ?? []).filter((item) => !removedSystems.has(item.id));

  function patch(partial: Partial<ControlInput>) {
    setForm((current) => {
      const next = { ...current, ...partial };
      if (draftKey) patchEntityDraft(draftKey, { payload: next });
      return next;
    });
  }

  function openRisk(name: string) {
    const draft = createEntityDraft({
      entity: "risk",
      sourceSaved: Boolean(currentId),
      anchor: { kind: "control", controlId: currentId, ownerKey },
      payload: { id: "", name, description: "", owner: "", ownerEmployeeId: "", levelBefore: "Не оценено", levelAfter: "Не оценено", comment: "", riskType: "", status: "Черновик", unit: "", scope: "", causes: "", eventText: "", consequences: "", source: "", basis: "", nextReview: "", treatment: "" },
      note: "Будет связан с этим контролем",
    });
    openRelated?.({ kind: "risk", id: "", draftKey: draft.key });
  }

  function openSystem(name: string) {
    const draft = createEntityDraft({
      entity: "it",
      sourceSaved: Boolean(currentId),
      anchor: { kind: "control", controlId: currentId, ownerKey },
      payload: { id: "", kind: "it", name, description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "" },
      note: "Будет связана с этим контролем",
    });
    openRelated?.({ kind: "asset", id: "", draftKey: draft.key });
  }

  function linkPayload() {
    return {
      ...links,
      createRisks: localDrafts.filter((item) => item.entity === "risk").map((item) => ({ name: String(item.payload.name ?? ""), risk: item.payload })),
      createSystems: localDrafts.filter((item) => item.entity === "it").map((item) => ({ name: String(item.payload.name ?? ""), asset: item.payload })),
    };
  }

  async function onSave() {
    if (saving || readOnly) return;
    setSaving(true);
    try {
      if (hosted && draftKey && !hosted.sourceSaved && !hosted.serverId) {
        patchEntityDraft(draftKey, { payload: form, localAccepted: true });
        toast.success("Черновик принят. Будет создано при сохранении исходной карточки.");
        closeCard?.();
        return;
      }
      const links = withRisk(linkPayload());
      const saved = hosted && draftKey
        ? await saveAnchoredCard({ data: { kind: "control", control: { ...form, id: hosted.serverId || "" }, anchor: cleanAnchor(hosted.anchor), requestKey: hosted.requestKey, expectedUpdatedAt: stamp, links } })
        : await saveControlCard({ data: { control: { ...form, id: currentId }, links, expectedUpdatedAt: stamp } as any });
      const next = { ...form, id: saved.id };
      setForm(next);
      setBase(next);
      setLinks(emptyLinks());
      setStamp(saved.updatedAt || stamp);
      dropDraftsForOwner(ownerKey);
      if (draftKey) patchEntityDraft(draftKey, { serverId: saved.id, expectedUpdatedAt: saved.updatedAt, payload: next, localAccepted: false });
      await refresh();
      toast.success(hosted ? "Контроль сохранён и связан. Исходная карточка не записывалась." : currentId ? "Реквизиты и связи контроля сохранены. Оценки этой командой не менялись." : "Контроль создан.");
      if (onSaved) {
        await onSaved(saved.id);
        return;
      }
      if (mode === "page" && !id) await navigate({ to: "/controls/$id", params: { id: saved.id } });
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setSaving(false);
    }
  }

  async function onSaveMarks() {
    if (!currentId || !canMark || savingMarks) return;
    setSavingMarks(true);
    try {
      await saveControlMarks({ data: { id: currentId, surResult: marks.sur, auditResult: marks.audit } });
      setSavedMarks(marks);
      await refresh();
      toast.success("Оценки записаны. Реквизиты контроля не сохранялись.");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setSavingMarks(false);
    }
  }

  function withRisk(payload: ReturnType<typeof linkPayload>) {
    if (!initialRisk || payload.addRisks.some((item) => item.id === initialRisk.id)) return payload;
    return { ...payload, addRisks: [...payload.addRisks, initialRisk] };
  }

  function discardFields() {
    const warning = localDrafts.length ? "Отмена снимет и черновики связанных объектов. Продолжить?" : "";
    if (warning && !window.confirm(warning)) return;
    setForm(base);
    setLinks(emptyLinks());
    for (const draft of localDrafts) dropDraftsForOwner(draft.key);
    dropDraftsForOwner(ownerKey);
  }

  return (
    <div className="grid gap-4">
      <PageHeader
        kicker={currentId || "Новый контроль"}
        title={form.name || "Карточка контроля"}
        lede={hosted && !hosted.sourceSaved ? "Будет создано при сохранении исходной карточки." : "Реквизиты и связи сохраняются одной командой. Оценки — отдельной."}
        actions={mode === "page" && !onSaved ? <Link to="/controls" className="text-sm underline underline-offset-2" onClick={(event) => { if (!confirmDiscard(fieldEdits + linkEdits > 0 || markEdits || localDrafts.length > 0)) event.preventDefault(); }}>К реестру</Link> : undefined}
      />
      {initialRisk ? <p className="text-sm">При сохранении контроль свяжется с риском «{initialRisk.name}». Прямой связи с процессом не создаётся.</p> : null}
      <RequiredNote />
      {hosted ? <p className="text-sm text-muted">{hosted.note}. Сохранение этой карточки не записывает несохранённые поля источника.</p> : null}

      <section className="grid gap-3 rounded-lg border border-line p-4">
        <h2 className="text-lg">Реквизиты</h2>
        <Field label="Название · обязательно"><TextInput disabled={readOnly} value={form.name} onChange={(event) => patch({ name: event.target.value })} /></Field>
        <Field label="Цель контроля"><TextArea disabled={readOnly} value={form.description ?? ""} onChange={(event) => patch({ description: event.target.value })} /></Field>
        <DictInput label="Тип" value={form.controlType ?? ""} onChange={(controlType) => patch({ controlType })} options={dictValues(dict, "control_type")} disabled={readOnly} />
        <DictInput label="Частота" hint="Ежедневно и ежедневный — одно значение. «По событию», «по запросу» и «по заявке» не объединяются." value={form.frequency ?? ""} onChange={(frequency) => patch({ frequency })} options={dictChoices(dict, "frequency", form.frequency ?? "", catalogs.data?.aliases)} disabled={readOnly} />
        <Field label="Комментарий"><TextArea disabled={readOnly} value={form.comment ?? ""} onChange={(event) => patch({ comment: event.target.value })} /></Field>
      </section>

      <section className="grid gap-3 rounded-lg border border-line p-4">
        <h2 className="text-lg">Порядок выполнения и ответственные</h2>
        <Field label="Порядок выполнения"><TextArea disabled={readOnly} value={form.procedureText ?? ""} onChange={(event) => patch({ procedureText: event.target.value })} /></Field>
        <EmployeePicker label="Исполнитель" employeeId={form.executorEmployeeId || ""} name={form.executor ?? ""} options={catalogs.data?.employees ?? []} canCreate={Boolean(access.data?.isAdmin)} onChange={({ employeeId, name }) => patch({ executor: name, executorEmployeeId: employeeId })} />
        <EmployeePicker label="Владелец" employeeId={form.ownerEmployeeId || ""} name={form.owner ?? ""} options={catalogs.data?.employees ?? []} canCreate={Boolean(access.data?.isAdmin)} onChange={({ employeeId, name }) => patch({ owner: name, ownerEmployeeId: employeeId })} />
        <Field label="Проверяющий"><TextInput disabled={readOnly} value={form.reviewer ?? ""} onChange={(event) => patch({ reviewer: event.target.value })} /></Field>
        <Field label="Тип действия"><TextInput disabled={readOnly} value={form.actionKind ?? ""} onChange={(event) => patch({ actionKind: event.target.value })} /></Field>
        <Field label="Автоматизация"><TextInput disabled={readOnly} value={form.automation ?? ""} onChange={(event) => patch({ automation: event.target.value })} /></Field>
        <Field label="Триггер"><TextInput disabled={readOnly} value={form.triggerText ?? ""} onChange={(event) => patch({ triggerText: event.target.value })} /></Field>
        <Field label="Исключения"><TextArea disabled={readOnly} value={form.exceptionRule ?? ""} onChange={(event) => patch({ exceptionRule: event.target.value })} /></Field>
      </section>

      <section className="grid gap-3 rounded-lg border border-line p-4">
        <h2 className="text-lg">Подтверждающие материалы</h2>
        <Field label="Охват"><TextArea disabled={readOnly} value={form.coverage ?? ""} onChange={(event) => patch({ coverage: event.target.value })} /></Field>
        <Field label="Подтверждение"><TextArea disabled={readOnly} value={form.evidence ?? ""} onChange={(event) => patch({ evidence: event.target.value })} /></Field>
        <Field label="Где хранится"><TextInput disabled={readOnly} value={form.evidencePlace ?? ""} onChange={(event) => patch({ evidencePlace: event.target.value })} /></Field>
        <Field label="Действия при отклонении"><TextArea disabled={readOnly} value={form.deviationAction ?? ""} onChange={(event) => patch({ deviationAction: event.target.value })} /></Field>
        <Field label="Основание"><TextInput disabled={readOnly} value={form.basis ?? ""} onChange={(event) => patch({ basis: event.target.value })} /></Field>
        <Field label="Система и источник"><TextInput disabled={readOnly} value={form.source ?? ""} onChange={(event) => patch({ source: event.target.value })} /></Field>
        <Field label="Статус реализации"><TextInput disabled={readOnly} value={form.implStatus ?? ""} onChange={(event) => patch({ implStatus: event.target.value })} /></Field>
      </section>

      <section className="grid gap-3 rounded-lg border border-line p-4">
        <h2 className="text-lg">Оценки</h2>
        <p className="text-sm text-muted">Оценка СУР и оценка аудита записываются отдельно от реквизитов. Отмена реквизитов их не откатывает.</p>
        <Field label="Оценка СУР">
          {canMark ? <SelectInput aria-label="Оценка СУР" value={marks.sur} onChange={(event) => setMarks({ ...marks, sur: event.target.value })}><option value="">Пока не оценён</option>{EFFECTIVENESS.map((option) => <option key={option}>{option}</option>)}</SelectInput> : <p className="text-sm">{marks.sur || "Оценка не указана."}</p>}
        </Field>
        <Field label="Оценка аудита">
          {canMark ? <SelectInput aria-label="Оценка аудита" value={marks.audit} onChange={(event) => setMarks({ ...marks, audit: event.target.value })}><option value="">Пока не оценён</option>{EFFECTIVENESS.map((option) => <option key={option}>{option}</option>)}</SelectInput> : <p className="text-sm">{marks.audit || "Пока не оценён"}</p>}
        </Field>
        {row ? <p className="text-sm text-muted">{assessedLine("Оценка СУР", row.surAssessedOn, row.surPrevAssessedOn)} · {assessedLine("Оценка аудита", row.auditAssessedOn, row.auditPrevAssessedOn)}</p> : null}
        {canMark && currentId ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="secondary" disabled={savingMarks || !markEdits} onClick={() => void onSaveMarks()}>{savingMarks ? "Записываем…" : "Записать оценки"}</Button>
            <Button variant="ghost" disabled={!markEdits} onClick={() => setMarks(savedMarks)}>Отменить оценки</Button>
          </div>
        ) : <p className="text-sm text-muted">{currentId ? "Оценку меняет роль с правом оценки контролей." : "Оценки доступны после сохранения контроля."}</p>}
      </section>

      <LinkVisibilityBar vis={vis} toggle={toggle} />
      <LinkSection title="Риски" can="Откройте карточку, привяжите существующий риск или создайте новый. Отвязать не удаляет риск." total={visibleRisks.length + links.addRisks.length + localDrafts.filter((item) => item.entity === "risk").length} mine={visibleRisks.filter((item) => item.createdBy === userId).length} vis={vis}>
        <ul className="grid gap-2">
          {visibleRisks.map((item) => (
            <li key={item.linkId} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <RelatedRecordLink kind="risk" id={item.id}>Открыть карточку: {item.name}</RelatedRecordLink>
              {canEdit ? <button type="button" className="text-muted hover:text-danger" onClick={() => setLinks((current) => ({ ...current, removeRisks: [...current.removeRisks, { linkId: item.linkId, name: item.name }] }))}>Отвязать</button> : null}
            </li>
          ))}
          {links.addRisks.map((item) => <li key={item.id} className="text-sm">Свяжем при сохранении: {item.name}</li>)}
          {links.removeRisks.map((item) => <li key={item.linkId} className="text-sm text-muted">Снимем при сохранении: {item.name}</li>)}
          {localDrafts.filter((item) => item.entity === "risk").map((item) => (
            <li key={item.key} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <button type="button" className="underline-offset-2 hover:underline" onClick={() => openRelated?.({ kind: "risk", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
              <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
            </li>
          ))}
        </ul>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <LinkExisting placeholder="Привязать существующий риск" options={catalogs.data?.risks ?? []} onPick={(riskId) => {
              const found = catalogs.data?.risks.find((item) => item.id === riskId);
              if (!found || visibleRisks.some((item) => item.id === riskId)) return;
              setLinks((current) => ({ ...current, addRisks: [...current.addRisks, { id: riskId, name: found.name }] }));
            }} />
            <CreateNamed noun="риск" options={catalogs.data?.risks ?? []} onOpen={openRisk} />
          </div>
        ) : <p className="text-sm text-muted">Для вашей роли связи только для чтения.</p>}
      </LinkSection>

      <LinkSection title="ИТ-системы" can="Откройте систему, привяжите существующую или создайте новую. Отвязать не удаляет систему." total={visibleSystems.length + links.addSystems.length + localDrafts.filter((item) => item.entity === "it").length} mine={visibleSystems.filter((item) => item.createdBy === userId).length} vis={vis}>
        <ul className="grid gap-2">
          {visibleSystems.map((item) => (
            <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
              <RelatedRecordLink kind="it" id={item.id}>Открыть карточку: {item.name}</RelatedRecordLink>
              {canEdit ? <button type="button" className="text-muted hover:text-danger" onClick={() => setLinks((current) => ({ ...current, removeSystems: [...current.removeSystems, { id: item.id, name: item.name }] }))}>Отвязать</button> : null}
            </li>
          ))}
          {links.addSystems.map((item) => <li key={item.id} className="text-sm">Свяжем при сохранении: {item.name}</li>)}
          {localDrafts.filter((item) => item.entity === "it").map((item) => (
            <li key={item.key} className="text-sm">Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</li>
          ))}
        </ul>
        {canEdit ? (
          <div className="flex flex-wrap gap-2">
            <LinkExisting placeholder="Привязать существующую систему" options={catalogs.data?.it ?? []} onPick={(itId) => {
              const found = catalogs.data?.it.find((item) => item.id === itId);
              if (!found || visibleSystems.some((item) => item.id === itId)) return;
              setLinks((current) => ({ ...current, addSystems: [...current.addSystems, { id: itId, name: found.name }] }));
            }} />
            <CreateNamed noun="ИТ-систему" options={catalogs.data?.it ?? []} onOpen={openSystem} />
          </div>
        ) : null}
      </LinkSection>

      <section className="grid gap-2 rounded-lg border border-line p-4">
        <h2 className="text-lg">Процессы</h2>
        <p className="text-sm text-muted">Это не прямая связь контроля с процессом. Процесс показан, потому что через него проходит связанный риск. Открытие карточки обратную прямую связь не создаёт.</p>
        {(row?.indirectProcesses ?? []).length === 0 ? <p className="text-sm text-muted">Косвенных процессов нет.</p> : (
          <ul className="grid gap-1 text-sm">
            {row?.indirectProcesses?.map((item) => <li key={item.id}><RelatedRecordLink kind="process" id={item.id}>{item.name}</RelatedRecordLink> <span className="text-muted">· через риск</span></li>)}
          </ul>
        )}
      </section>

      {currentId ? <ControlAttestation controlId={currentId} /> : null}
      {currentId ? <CoverageChips target={{ entityKind: "control", entityId: currentId }} /> : null}

      <CardActions>
        <div className="flex flex-wrap gap-2">
          {canEdit ? <Button disabled={saving || (!currentId && !form.name.trim())} onClick={() => void onSave()}>{saving ? "Сохраняем…" : hosted && !hosted.serverId ? (hosted.sourceSaved ? "Сохранить и связать" : "Принять в черновик") : "Сохранить изменения"}</Button> : <p className="text-sm text-muted">Карточка только для чтения.</p>}
          {canEdit ? <Button variant="secondary" disabled={saving || (fieldEdits === 0 && linkEdits === 0 && localDrafts.length === 0)} onClick={discardFields}>Отменить изменения</Button> : null}
        </div>
      </CardActions>
      <p className="text-sm text-muted">{fieldEdits + linkEdits > 0 ? `Не записано в реестр: реквизиты и связи (${fieldEdits + linkEdits}).` : "Изменений реквизитов и связей нет."} {markEdits ? "Оценки изменены и ещё не записаны." : ""}</p>
      {currentId && (canArchive || access.data?.isAdmin) ? (
        <details className="text-sm">
          <summary className="cursor-pointer text-muted">Архив и удаление</summary>
          <div className="mt-2 flex flex-wrap gap-2">
            {canArchive ? <ArchiveButton title="Убрать контроль в архив?" onConfirm={async () => { await archiveRecord({ data: { kind: "control", id: currentId } }); await refresh(); toast.success("Контроль в архиве"); if (mode === "page") await navigate({ to: "/controls" }); else closeCard?.(); }} /> : null}
            {access.data?.isAdmin ? <PurgeButton title="Удалить контроль навсегда?" onConfirm={async () => { await removeControl({ data: currentId }); await refresh(); toast.success("Контроль удалён"); if (mode === "page") await navigate({ to: "/controls" }); else closeCard?.(); }} /> : null}
          </div>
        </details>
      ) : null}
    </div>
  );
}

function rowToInput(row: { id: string; name: string; description: string; frequency: string; executor: string; executorEmployeeId?: string; source: string; comment: string; controlType: string; goal: string; procedureText: string; coverage: string; owner: string; ownerEmployeeId?: string; reviewer: string; automation: string; actionKind: string; triggerText: string; exceptionRule: string; evidence: string; evidencePlace: string; deviationAction: string; implStatus: string; basis: string }): ControlInput {
  return {
    id: row.id, name: row.name, description: row.description, frequency: row.frequency, executor: row.executor, executorEmployeeId: row.executorEmployeeId || "",
    source: row.source, comment: row.comment, controlType: row.controlType, goal: row.goal, procedureText: row.procedureText, coverage: row.coverage,
    owner: row.owner, ownerEmployeeId: row.ownerEmployeeId || "", reviewer: row.reviewer, automation: row.automation, actionKind: row.actionKind,
    triggerText: row.triggerText, exceptionRule: row.exceptionRule, evidence: row.evidence, evidencePlace: row.evidencePlace, deviationAction: row.deviationAction,
    implStatus: row.implStatus, basis: row.basis,
  };
}

function cleanAnchor(anchor: { kind: string; controlId?: string; riskId?: string; processId?: string; subprocessId?: string; itId?: string; assetId?: string; kriId?: string; assetKind?: string }) {
  const { kind, controlId, riskId, processId, subprocessId, itId, assetId, kriId, assetKind } = anchor;
  return { kind, controlId: controlId ?? "", riskId: riskId ?? "", processId: processId ?? "", subprocessId: subprocessId ?? "", itId: itId ?? "", assetId: assetId ?? "", kriId: kriId ?? "", assetKind: assetKind ?? "" };
}

