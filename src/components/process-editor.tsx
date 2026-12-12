import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useCardClose, useOpenRelated } from "@/components/card-navigation";
import { ProcessBia } from "@/components/process-bia";
import { changedCount, confirmDiscard, useLeaveGuard, useSaveGuard } from "@/components/card-draft";
import { OnAssetLinkDetails, useOnAssetProfiles } from "@/components/on-infra-fields";
import { ProcessDependencies } from "@/components/process-dependencies";
import { ProcessTechExtras, TechProcessField } from "@/components/on-tech-fields";
import { CoverageChips } from "@/components/coverage-chips";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  archiveRecord,
  getAccess,
  getCatalogs,
  getProcess,
  finishProcessAssessment,
  removeAi,
  removeProcess,
  saveAi,
  saveAnchoredCard,
  saveProcessCard,
  saveSubprocess,
  claimRecord,
} from "@/lib/registry/api";
import { dictValues, formatWhen, messageOf, assessedLine, subprocessPath } from "@/lib/registry/format";
import type { ProcessInput, SubInput, SubRow } from "@/lib/registry/types";
import { treatmentTitle } from "@/lib/registry/treatment";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";
import { anchorPayload } from "@/lib/registry/related-card";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { canAccessAssignedAuditResults, canAccessAuditPlan } from "@/lib/registry/access";
import { ProcessAuditResults } from "@/components/process-audit-results";
import { ArchiveButton } from "@/components/archive-button";
import { EmployeePicker } from "@/components/employee-picker";
import { CreateNamed, LinkExisting, LinkSection, LinkVisibilityBar, PickOrCreate, useLinkVisibility } from "@/components/linker";
import { createEntityDraft, draftsForOwner, dropDraftsForOwner, dropEntityDraft, patchEntityDraft, useEntityDraft, useOwnerDrafts } from "@/components/related-drafts";
import { cn } from "@/lib/cn";
import {
  Button,
  CardActions,
  DictInput,
  ErrorNote,
  Field,
  Modal,
  PageHeader,
  PageSkeleton,
  Panel,
  RequiredNote,
  SelectInput,
  TextArea,
  TextInput,
} from "@/components/ui";

const blankProcess = (): ProcessInput => ({
  id: "",
  name: "",
  description: "",
  owner: "",
  ownerEmployeeId: "",
  direction: "",
  isPd: "Нет",
  isTp: "Не связан",
  comment: "",
  units: [],
  primaryUnit: "",
});

const blankSub = (parentId: string): SubInput => ({
  id: "",
  parentId,
  parentSubId: "",
  name: "",
  description: "",
  owner: "",
  ownerEmployeeId: "",
  isPd: "Нет",
  isTp: "Не связан",
  comment: "",
});

function subInput(row: SubRow, parentId = row.parentId): SubInput {
  return {
    id: row.id, parentId, parentSubId: row.parentSubId || "",
    name: row.name, description: row.description, owner: row.owner, ownerEmployeeId: row.ownerEmployeeId || "",
    isPd: row.isPd, isTp: row.isTp, comment: row.comment,
  };
}

function blockedSub(selfId: string, rows: { id: string; parentSubId?: string }[]): Set<string> {
  const blocked = new Set<string>();
  if (selfId) blocked.add(selfId);
  let grew = true;
  while (grew) {
    grew = false;
    for (const row of rows) {
      if (row.parentSubId && blocked.has(row.parentSubId) && !blocked.has(row.id)) {
        blocked.add(row.id);
        grew = true;
      }
    }
  }
  return blocked;
}

function SubBranch({
  rows,
  parentId,
  onOpen,
  onNest,
  onArchive,
  canArchive,
  focusId = "",
}: {
  rows: SubRow[];
  parentId: string;
  onOpen: (item: SubRow) => void;
  onNest: (item: SubRow) => void;
  onArchive: (id: string) => Promise<unknown>;
  canArchive: boolean;
  focusId?: string;
}) {
  const children = rows.filter((row) => (row.parentSubId || "") === parentId);
  if (!children.length) return null;
  return (
    <ul className="grid gap-2">
      {children.map((item) => {
        const focused = item.id === focusId;
        const contains = focused || rows.some((row) => row.id === focusId && rowInBranch(rows, item.id, focusId));
        return (
          <li key={item.id} id={`subprocess-${item.id}`} className={cn("rounded-sm border px-3 py-2", focused ? "border-accent bg-accent-soft" : "border-line")}>
            <details open={contains || undefined}>
              <summary className="cursor-pointer text-sm font-medium">{item.name}{focused ? " · выбранный подпроцесс" : ""}</summary>
              <div className="mt-2 grid gap-1 text-sm">
                <p className="text-muted">{item.description || "Описание не указано."}</p>
                <p>{item.owner || "Владелец не указан"} · ПДн: {item.isPd} · ТП: {item.isTp}</p>
                <button type="button" className="justify-self-start underline-offset-2 hover:underline" onClick={() => onOpen(item)}>
                  Править в форме ниже
                </button>
                <button type="button" className="justify-self-start underline-offset-2 hover:underline" onClick={() => onNest(item)}>
                  Добавить процесс внутрь
                </button>
                {canArchive ? (
                  <ArchiveButton title="Убрать подпроцесс в архив?" onConfirm={() => onArchive(item.id)} />
                ) : null}
                <div className="ml-3 border-l border-line pl-3">
                  <SubBranch rows={rows} parentId={item.id} onOpen={onOpen} onNest={onNest} onArchive={onArchive} canArchive={canArchive} focusId={focusId} />
                </div>
              </div>
            </details>
          </li>
        );
      })}
    </ul>
  );
}

function rowInBranch(rows: SubRow[], parentId: string, focusId: string): boolean {
  const children = rows.filter((row) => (row.parentSubId || "") === parentId);
  return children.some((item) => item.id === focusId || rowInBranch(rows, item.id, focusId));
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <details open className="rounded-lg border border-line bg-surface px-4 py-3">
      <summary className="cursor-pointer text-xl">{title}</summary>
      <div className="mt-3 grid gap-3">{children}</div>
    </details>
  );
}

const PROCESS_FIELDS = ["name", "description", "owner", "ownerEmployeeId", "direction", "isPd", "isTp", "comment", "units", "primaryUnit"] as const;

type StageKind = "risk" | "it" | "os";
type StageItem = {
  key: string;
  op: "add" | "create" | "remove";
  kind: StageKind;
  linkId?: number;
  id?: string;
  name: string;
  subprocessId: string;
};

function stageKey() {
  return `lnk-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function SubprocessFields({ sub, setSub, catalogs, isAdmin }: {
  sub: SubInput;
  setSub: (value: SubInput) => void;
  catalogs: { data?: Awaited<ReturnType<typeof getCatalogs>> };
  isAdmin: boolean;
}) {
  const dict = catalogs.data?.dictionaries;
  return <>
    <Field label="Название"><TextInput value={sub.name} onChange={(event) => setSub({ ...sub, name: event.target.value })} /></Field>
    <Field label="Описание"><TextArea value={sub.description} onChange={(event) => setSub({ ...sub, description: event.target.value })} /></Field>
    <div className="grid gap-3 sm:grid-cols-2 sm:items-start">
      <EmployeePicker
        label="Владелец"
        employeeId={sub.ownerEmployeeId || ""}
        name={sub.owner}
        options={catalogs.data?.employees ?? []}
        canCreate={Boolean(isAdmin)}
        onChange={({ employeeId, name }) => setSub({ ...sub, owner: name, ownerEmployeeId: employeeId })}
      />
      <DictInput label="Персональные данные" optional value={sub.isPd} onChange={(isPd) => setSub({ ...sub, isPd })} options={dictValues(dict, "pd")} />
    </div>
    <DictInput label="Отметка о технологическом процессе" optional value={sub.isTp} onChange={(isTp) => setSub({ ...sub, isTp })} options={dictValues(dict, "tp")} />
    <Field label="Комментарий"><TextArea value={sub.comment} onChange={(event) => setSub({ ...sub, comment: event.target.value })} /></Field>
  </>;
}

export function InlineSubprocessEditor({ processId, id, code, readOnly = false }: { processId: string; id: string; code: string; readOnly?: boolean }) {
  const access = useAuthedQuery(["access"], () => getAccess());
  const canView = Boolean(access.data?.isAdmin || access.data?.allows["view.processes"]);
  const detail = useAuthedQuery(["process", processId], () => getProcess({ data: processId }), canView);
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries", "employees", "risks", "it", "os"]], () => getCatalogs({ data: ["dictionaries", "employees", "risks", "it", "os"] }), canView);
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const record = detail.data?.subprocesses.find((row) => row.id === id);
  const [draft, setDraft] = useState<SubInput | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const canEdit = !readOnly && Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  useLeaveGuard(Boolean(draft));
  useSaveGuard(saving);
  if (access.isPending || (canView && detail.isPending)) return <PageSkeleton />;
  if (!canView) return <p className="text-sm text-muted">Карточка процесса недоступна для вашей роли.</p>;
  if (detail.isError) return <ErrorNote message={messageOf(detail.error)} onRetry={() => detail.refetch()} />;
  if (!record) return <p className="text-sm text-muted">Источник недоступен.</p>;
  const sub = draft ?? subInput(record, processId);
  async function save() {
    if (!draft || saving) return;
    setSaving(true);
    setError("");
    try {
      const data = { ...draft, parentId: processId };
      delete data.parentSubId;
      await saveSubprocess({ data });
      await refresh();
      setDraft(null);
      toast.success("Данные подпроцесса сохранены");
    } catch (caught) {
      setError(messageOf(caught));
    } finally {
      setSaving(false);
    }
  }
  return (
    <fieldset disabled={!canEdit || saving} className="grid min-w-0 gap-3">
      {code ? <p className="text-sm text-muted">Код {code}</p> : null}
      <SubprocessFields sub={sub} setSub={(value) => setDraft(changedCount(record, value, ["name", "description", "owner", "ownerEmployeeId", "isPd", "isTp", "comment"]) ? value : null)} catalogs={catalogs} isAdmin={Boolean(access.data?.isAdmin)} />
      {error ? <ErrorNote message={error} /> : null}
      {canEdit ? <div className="flex flex-wrap gap-2">
        <Button disabled={!draft || !sub.name.trim()} onClick={() => void save()}>Сохранить данные подпроцесса</Button>
        <Button variant="secondary" disabled={!draft} onClick={() => setDraft(null)}>Отменить</Button>
      </div> : <p className="text-sm text-muted">Карточка доступна только для чтения.</p>}
    </fieldset>
  );
}

export function ProcessEditor({ id, stay = false, draftKey, focusSubId = "", initialName = "", onCreated, inline = false, inlineCode = "", readOnly = false }: { readOnly?: boolean; inline?: boolean; inlineCode?: string; id: string | null; stay?: boolean; draftKey?: string; focusSubId?: string; initialName?: string; onCreated?: (id: string) => void }) {
  const hosted = useEntityDraft(draftKey);
  const openRelated = useOpenRelated();
  const navigate = useNavigate();
  const closeCard = useCardClose();
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const [localId, setLocalId] = useState<string | null>(hosted?.serverId || null);
  const currentId = id || hosted?.serverId || localId;
  const isNew = !currentId;
  const access = useAuthedQuery(["access"], () => getAccess());
  const canView = !inline || Boolean(access.data?.isAdmin || access.data?.allows["view.processes"]);
  const detail = useAuthedQuery(["process", currentId], () => getProcess({ data: currentId ?? "" }), canView && Boolean(currentId));
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries", "employees", "risks", "it", "os"]], () => getCatalogs({ data: ["dictionaries", "employees", "risks", "it", "os"] }), canView);
  const onAssets = useOnAssetProfiles().profiles.data;
  const ownerRef = useRef(draftKey || id || "process-new");
  const ownerKey = draftKey || currentId || ownerRef.current;
  const owned = useOwnerDrafts(ownerKey);
  const [form, setForm] = useState<ProcessInput>(() => (hosted?.payload as ProcessInput | undefined) ?? { ...blankProcess(), name: initialName });
  const [base, setBase] = useState<ProcessInput>(() => (hosted?.payload as ProcessInput | undefined) ?? { ...blankProcess(), name: initialName });
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [sub, setSub] = useState<SubInput>(blankSub(currentId ?? ""));
  const [assetSub, setAssetSub] = useState("");
  const [riskScope, setRiskScope] = useState("");
  const [stamp, setStamp] = useState(hosted?.expectedUpdatedAt ?? "");
  const { vis, toggle } = useLinkVisibility();
  const userId = useCurrentUserState().user?.id ?? "";
  const [aiName, setAiName] = useState("");
  const [aiGoal, setAiGoal] = useState("");
  const [staged, setStaged] = useState<StageItem[]>([]);
  const [techPending, setTechPending] = useState<{ code: string | null; incidentOwnerId: string | null } | null>(null);
  const [techReset, setTechReset] = useState(0);

  useEffect(() => {
    if (!detail.data) return;
    const next: ProcessInput = {
      id: detail.data.id,
      name: detail.data.name,
      description: detail.data.description,
      owner: detail.data.owner,
      ownerEmployeeId: detail.data.ownerEmployeeId || "",
      direction: detail.data.direction,
      isPd: detail.data.isPd,
      isTp: detail.data.isTp,
      comment: detail.data.comment,
      units: detail.data.units,
      primaryUnit: detail.data.primaryUnit || "",
    };
    setForm((current) => current.id === next.id && changedCount(base, current, PROCESS_FIELDS) ? current : next);
    setBase(next);
    if (changedCount(base, form, PROCESS_FIELDS) === 0 && staged.length === 0) setStamp(detail.data.updatedAt || "");
  }, [detail.data]);

  const localDrafts = owned.filter((item) => item.localAccepted && !item.serverId);
  const canEdit = !readOnly && Boolean(access.data && (access.data.isAdmin || access.data.allows["act.edit"]));
  const fieldEdits = changedCount(base, form, PROCESS_FIELDS);
  const edits = fieldEdits + staged.length + localDrafts.length + (techPending ? 1 : 0);
  useLeaveGuard(canEdit && edits > 0);
  useSaveGuard(saving);

  useEffect(() => {
    if (!focusSubId) return;
    document.getElementById(`subprocess-${focusSubId}`)?.scrollIntoView({ block: "center" });
  }, [focusSubId, detail.data]);

  if (inline && access.isPending) return <PageSkeleton />;
  if (!canView) return <p className="text-sm text-muted">Карточка процесса недоступна для вашей роли.</p>;
  if (!isNew && detail.isPending) return <PageSkeleton />;
  if (!isNew && detail.isError) return <ErrorNote message={messageOf(detail.error)} onRetry={() => detail.refetch()} />;
  if (!isNew && detail.data === null) return <ErrorNote message="Процесс не найден" />;

  const dict = catalogs.data?.dictionaries;
  const data = detail.data;
  const canArchive = Boolean(access.data?.isAdmin || access.data?.allows["act.archive"]);
  const isAdmin = Boolean(access.data?.isAdmin);
  const subs = data?.subprocesses ?? [];
  function subLabel(id: string) {
    return subprocessPath(subs, [{ id: data?.id || currentId || "", name: data?.name || form.name }], id);
  }
  function dropStage(key: string) {
    setStaged((rows) => rows.filter((item) => item.key !== key));
  }

  function patch(partial: Partial<ProcessInput>) {
    setForm((current) => {
      const next = { ...current, ...partial };
      if (draftKey) patchEntityDraft(draftKey, { payload: next });
      return next;
    });
  }

  function openLinked(entity: "risk" | "it" | "os", name: string) {
    const scope = entity === "risk" ? riskScope : assetSub;
    const payload = entity === "risk"
      ? { id: "", name, description: "", owner: "", ownerEmployeeId: "", levelBefore: "Не оценено", levelAfter: "Не оценено", comment: "", riskType: "", status: "Черновик", unit: "", scope: "", causes: "", eventText: "", consequences: "", source: "", basis: "", nextReview: "", treatment: "" }
      : { id: "", kind: entity, name, description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "", objectKind: "", attributes: {}, ...(entity === "os" ? { counterpartyId: "" } : {}) };
    const draft = createEntityDraft({
      entity,
      sourceSaved: Boolean(currentId),
      anchor: { kind: "process", processId: currentId || "", subprocessId: scope, ownerKey },
      payload,
      note: currentId ? `Связь: ${scope ? "выбранный подпроцесс" : "весь процесс"}` : "Будет создано при сохранении исходной карточки",
    });
    openRelated?.({ kind: entity === "risk" ? "risk" : "asset", id: "", draftKey: draft.key });
  }

  function linkedCreates() {
    return localDrafts.map((item) => {
      const name = String(item.payload.name ?? "");
      const subprocessId = item.anchor.kind === "process" ? item.anchor.subprocessId : "";
      if (item.entity === "risk") {
        const kids = draftsForOwner(item.key).filter((child) => child.localAccepted && !child.serverId);
        return {
          kind: "risk" as const,
          name,
          subprocessId,
          risk: item.payload,
          links: {
            create: kids.map((child) => child.entity === "control"
              ? { kind: "control", name: String(child.payload.name ?? ""), control: child.payload }
              : child.entity === "kri"
                ? { kind: "kri", name: String(child.payload.name ?? ""), kri: child.payload }
                : { kind: "process", name: String(child.payload.name ?? ""), process: child.payload }),
          },
        };
      }
      return { kind: item.entity, name, subprocessId, asset: item.payload };
    });
  }

  async function onSave() {
    if (saving) return;
    setSaving(true);
    setSaveError("");
    try {
      if (hosted && draftKey && !hosted.sourceSaved && !hosted.serverId) {
        patchEntityDraft(draftKey, { payload: form, localAccepted: true });
        toast.success("Черновик принят. Будет создано при сохранении исходной карточки.");
        closeCard?.();
        return;
      }
      const links = {
        remove: staged.filter((item) => item.op === "remove").map((item) => ({ kind: item.kind, linkId: item.linkId })),
        add: staged.filter((item) => item.op === "add").map((item) => ({ kind: item.kind, id: item.id, subprocessId: item.subprocessId })),
        create: [
          ...staged.filter((item) => item.op === "create").map((item) => ({ kind: item.kind, name: item.name, subprocessId: item.subprocessId })),
          ...linkedCreates(),
        ],
      };
      const wasNew = isNew;
      const saved = hosted && draftKey
        ? await saveAnchoredCard({ data: { kind: "process", process: { ...form, id: hosted.serverId || "", units: form.units }, anchor: anchorPayload(hosted.anchor), requestKey: hosted.requestKey, expectedUpdatedAt: stamp, links } })
        : await saveProcessCard({ data: { process: { ...form, id: currentId ?? "" }, links, tech: techPending ?? undefined } as any });
      const next = { ...form, id: saved.id };
      setForm(next);
      setBase(next);
      setStaged([]);
      setTechPending(null);
      setTechReset((value) => value + 1);
      setStamp("updatedAt" in saved ? saved.updatedAt || stamp : stamp);
      dropDraftsForOwner(ownerKey);
      if (draftKey) patchEntityDraft(draftKey, { serverId: saved.id, payload: next, localAccepted: false, expectedUpdatedAt: "updatedAt" in saved ? saved.updatedAt : "" });
      await refresh();
      if ("expertRequestIds" in saved && saved.expertRequestIds?.length) toast.message("Специалисту ИТ поставлен вопрос по новой системе. Это не передача риска и не право принять его.");
      toast.success(hosted ? "Процесс сохранён и связан. Исходная карточка не записывалась." : wasNew ? "Процесс создан вместе со связями." : "Карточка сохранена: поля, связи и код ТПр записаны вместе.");
      if (wasNew && !hosted) onCreated?.(saved.id);
      if (hosted) closeCard?.();
      else if (isNew && stay) setLocalId(saved.id);
      else if (isNew) await navigate({ to: "/processes/$id", params: { id: saved.id } });
    } catch (error) {
      if (inline) setSaveError(messageOf(error));
      else toast.error(messageOf(error));
    } finally {
      setSaving(false);
    }
  }

  function discardCard() {
    if (localDrafts.length && !window.confirm("Отмена снимет и черновики связанных объектов. Продолжить?")) return;
    setForm(base);
    setStaged([]);
    setTechPending(null);
    setTechReset((value) => value + 1);
    dropDraftsForOwner(ownerKey);
  }

  function stage(item: Omit<StageItem, "key">) {
    setStaged((rows) => [...rows, { ...item, key: stageKey() }]);
  }

  async function run(action: () => Promise<unknown>, ok: string) {
    try {
      await action();
      await refresh();
      toast.success(ok);
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  const basicFields = (
      <fieldset disabled={inline && (!canEdit || saving)} className="grid min-w-0 gap-4 p-5">
        <RequiredNote />
        {inline && inlineCode ? <p className="text-sm text-muted">Код {inlineCode}</p> : null}
        <Field label="Название · обязательно">
          <TextInput value={form.name} onChange={(event) => patch({ name: event.target.value })} />
        </Field>
        <Field label="Описание">
          <TextArea value={form.description} onChange={(event) => patch({ description: event.target.value })} />
        </Field>
        <div className="grid gap-4 sm:grid-cols-2 sm:items-start">
          <EmployeePicker
            label="Основной владелец"
            employeeId={form.ownerEmployeeId || ""}
            name={form.owner}
            options={catalogs.data?.employees ?? []}
            canCreate={Boolean(access.data?.isAdmin)}
            onChange={({ employeeId, name }) => patch({ owner: name, ownerEmployeeId: employeeId })}
          />
          <DictInput label="Персональные данные" optional value={form.isPd} onChange={(isPd) => patch({ isPd })} options={dictValues(dict, "pd")} loading={catalogs.isPending} error={catalogs.isError ? "Справочник не загрузился" : ""} />
        </div>
        <DictInput
          label="Направление"
          hint="Область деятельности процесса, например финансы или ИТ. Используется для фильтрации."
          optional
          value={form.direction}
          onChange={(direction) => patch({ direction })}
          options={dictValues(dict, "direction")}
          loading={catalogs.isPending}
          error={catalogs.isError ? "Справочник не загрузился" : ""}
        />
        <DictInput
          label="Отметка о технологическом процессе"
          hint="Прежняя отметка карточки. Это не код ТПр и не технологический участок: код задаётся отдельным полем ниже."
          optional
          value={form.isTp}
          onChange={(isTp) => patch({ isTp })}
          options={dictValues(dict, "tp")}
          loading={catalogs.isPending}
          error={catalogs.isError ? "Справочник не загрузился" : ""}
        />
        <Field label="Подразделения" hint="Выберите одно или несколько подразделений, участвующих в процессе.">
          <div className="flex flex-wrap gap-2">
            {form.units.map((unit) => (
              <button
                key={unit}
                type="button"
                className="h-11 rounded-full bg-accent-soft px-3 text-sm disabled:opacity-60"
                disabled={inline && form.primaryUnit === unit}
                title={inline && form.primaryUnit === unit ? "Сначала выберите другое ответственное подразделение или снимите назначение" : undefined}
                onClick={() => patch({
                  units: form.units.filter((item) => item !== unit),
                  primaryUnit: form.primaryUnit === unit ? "" : form.primaryUnit,
                })}
              >
                {unit} ×
              </button>
            ))}
          </div>
          <div className="mt-2">
            <PickOrCreate
              noun="подразделение"
              placeholder="Поиск подразделения"
              options={dictValues(dict, "unit").filter((unit) => !form.units.includes(unit)).map((unit) => ({ id: unit, name: unit }))}
              onPick={(unit) => {
                if (!form.units.includes(unit)) patch({ units: [...form.units, unit] });
              }}
              onCreate={(name) => {
                if (!form.units.includes(name)) patch({ units: [...form.units, name] });
              }}
            />
          </div>
        </Field>
        <Field label="Основное ответственное подразделение" hint="Одно из участвующих. Порядок списка владельца и подразделение не назначает.">
          <SelectInput value={form.primaryUnit ?? ""} onChange={(event) => patch({ primaryUnit: event.target.value })}>
            <option value="">Не назначено</option>
            {form.units.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
          </SelectInput>
        </Field>
        {!inline && currentId && (access.data?.isAdmin || access.data?.allows["act.assess"]) ? (
          <div className="grid gap-2">
            <p className="text-sm text-muted">Владелец, основное ответственное подразделение и участвующие подразделения меняются отдельно. Открытие карточки никого не назначает.</p>
            <Button
              variant="secondary"
              onClick={async () => {
                const ok = window.confirm(`Сменить владельца «${form.name}»?\nСейчас: ${form.owner || "не назначен"}.\nНовый владелец: ${access.data?.label || "вы"}.\nПодразделения и дата самооценки не изменятся.`);
                if (!ok) return;
                try {
                  const result = await claimRecord({ data: { kind: "process", id: currentId, action: "change-owner" } });
                  patch({ owner: result.owner || access.data?.label || form.owner });
                  await refresh();
                  toast.success(result.changedOwner ? `Владелец изменён: ${result.previousOwner || "не назначен"} → ${result.owner}` : "Владелец уже вы");
                } catch (error) {
                  toast.error(messageOf(error));
                }
              }}
            >
              Изменить ответственность
            </Button>
          </div>
        ) : null}
        <Field label="Комментарий">
          <TextArea value={form.comment} onChange={(event) => patch({ comment: event.target.value })} />
        </Field>
        {saveError ? <ErrorNote message={saveError} /> : null}
        <CardActions><div className="flex flex-wrap gap-2">
          {canEdit ? (
            <>
              <Button onClick={onSave} disabled={saving || !form.name.trim() || (!hosted && !isNew && edits === 0)}>{saving ? "Сохраняем…" : hosted && !hosted.serverId ? (hosted.sourceSaved ? "Сохранить и связать" : "Принять в черновик") : inline ? "Сохранить данные процесса" : "Сохранить изменения"}</Button>
              <Button variant="secondary" onClick={discardCard} disabled={saving || edits === 0}>Отменить</Button>
            </>
          ) : <p className="text-sm text-muted">Карточка доступна только для чтения.</p>}
          {!inline && !isNew && (access.data?.isAdmin || access.data?.allows["act.assess"]) ? (
            <Button
              variant="secondary"
              disabled={edits > 0}
              title={edits > 0 ? "Сначала сохраните или отмените изменения карточки" : undefined}
              onClick={() => run(() => finishProcessAssessment({ data: { id: currentId ?? "" } }), "Самооценка завершена. Дата цикла обновлена, описание карточки не менялось.")}
            >
              Завершить самооценку
            </Button>
          ) : null}
        </div></CardActions>
        {!inline ? <p className="text-sm text-muted">
          {edits > 0 ? `Не записано в реестр: ${edits}.` : "Изменений карточки нет."}
          {" "}Отмена возвращает несохранённые поля, связи и код ТПр. Подпроцессы, архив, завершение самооценки и записи об ИИ — отдельные команды.
        </p> : null}
        {!isNew && data ? <p className="text-sm text-muted">{assessedLine("Самооценка", data.assessedOn, data.prevAssessedOn)}. Сохранение изменений дату самооценки не обновляет.</p> : null}
        {!inline && !isNew && canArchive ? (
          <details className="text-sm">
            <summary className="cursor-pointer text-muted">Если процесс больше не ведётся</summary>
            <div className="mt-2">
              <Button variant="danger" onClick={() => setConfirmDelete(true)}>Убрать процесс в архив</Button>
            </div>
          </details>
        ) : null}
      </fieldset>
  );
  if (inline) return basicFields;

  return (
    <div className="grid gap-4">
      <PageHeader
        kicker={isNew ? "Новый процесс" : form.id}
        title={isNew ? "Карточка процесса" : form.name || "Процесс"}
        lede={
          isNew
            ? "Сохраните процесс, чтобы добавить подпроцессы и связанные записи."
            : `Автор: ${data?.authorLabel || "не указан"} · обновлено ${formatWhen(data?.updatedAt)}. Разверните нужный раздел для просмотра и редактирования.`
        }
        actions={
          stay ? null : (
            <Link
              to="/processes"
              className="inline-flex h-11 items-center rounded-sm px-3 text-sm font-medium text-muted hover:bg-accent-soft"
              onClick={(event) => {
                if (!confirmDiscard(edits > 0)) event.preventDefault();
              }}
            >
              К перечню
            </Link>
          )
        }
      />

      {data && currentId && userId && (canAccessAuditPlan(access.data, "view.plan") || canAccessAssignedAuditResults(access.data)) ? (
        <ProcessAuditResults key={currentId} processId={currentId} viewerId={userId} isAdmin={isAdmin} />
      ) : null}

      {!isNew ? <LinkVisibilityBar vis={vis} toggle={toggle} /> : null}

      <Panel>{basicFields}</Panel>


      {data && currentId ? (
        <TechProcessField
          target={{ kind: "process", id: currentId }}
          deferred
          resetKey={techReset}
          onPending={setTechPending}
        />
      ) : null}
      {data && currentId ? <ProcessTechExtras processId={currentId} /> : null}
      {data && currentId ? <ProcessDependencies processId={currentId} /> : null}
      {data && currentId && (access.data?.isAdmin || access.data?.allows["view.bia"]) ? <ProcessBia id={currentId} /> : null}
      {data && currentId ? <CoverageChips target={{ entityKind: "process", entityId: currentId }} /> : null}

      {!isNew && data ? (
        <Block title="Подпроцессы">
          <p className="text-sm text-muted">Выберите родительский процесс или подпроцесс, чтобы задать место в иерархии.</p>
          <SubBranch
            rows={data.subprocesses}
            parentId=""
            canArchive={canArchive}
            focusId={focusSubId}
            onOpen={(item) => setSub(subInput(item, currentId ?? ""))}
            onNest={(item) => setSub({ ...blankSub(currentId ?? ""), parentSubId: item.id })}
            onArchive={(subId) => run(() => archiveRecord({ data: { kind: "subprocess", id: subId } }), "Подпроцесс в архиве")}
          />
          {data.subprocesses.length === 0 ? <p className="text-sm text-muted">Подпроцессов пока нет.</p> : null}
          <Field label="Внутри" hint="Оставьте пустым, чтобы добавить подпроцесс непосредственно в этот процесс.">
            <SelectInput value={sub.parentSubId ?? ""} onChange={(event) => setSub({ ...sub, parentSubId: event.target.value })}>
              <option value="">Сразу под процессом</option>
              {data.subprocesses.filter((item) => !blockedSub(sub.id, data.subprocesses).has(item.id)).map((item) => (
                <option key={item.id} value={item.id}>{item.code ? `${item.code} · ` : ""}{subLabel(item.id) || item.name}</option>
              ))}
            </SelectInput>
          </Field>
          <SubprocessFields sub={sub} setSub={setSub} catalogs={catalogs} isAdmin={isAdmin} />
          {sub.id ? <TechProcessField target={{ kind: "subprocess", id: sub.id }} /> : null}
          <div className="flex gap-2">
            <Button
              variant="secondary"
              onClick={() =>
                run(async () => {
                  await saveSubprocess({ data: { ...sub, parentId: currentId ?? "", parentSubId: sub.parentSubId ?? "" } });
                  setSub(blankSub(currentId ?? ""));
                }, sub.id ? "Подпроцесс сохранён" : "Подпроцесс добавлен")
              }
            >
              {sub.id ? "Сохранить подпроцесс" : "Добавить подпроцесс"}
            </Button>
            {sub.id && (access.data?.isAdmin || access.data?.allows["act.assess"]) ? (
              <Button
                variant="secondary"
                onClick={async () => {
                  const ok = window.confirm(`Сменить владельца подпроцесса «${sub.name}»?\nСейчас: ${sub.owner || "не назначен"}.\nНовый владелец: ${access.data?.label || "вы"}.\nСвязь подразделения и дата самооценки процесса не изменятся.`);
                  if (!ok) return;
                  try {
                    const result = await claimRecord({ data: { kind: "subprocess", id: sub.id, action: "change-owner" } });
                    setSub({ ...sub, owner: result.owner || access.data?.label || sub.owner });
                    await refresh();
                    toast.success(result.changedOwner ? `Владелец изменён: ${result.previousOwner || "не назначен"} → ${result.owner}` : "Владелец уже вы");
                  } catch (error) {
                    toast.error(messageOf(error));
                  }
                }}
              >
                Изменить ответственность
              </Button>
            ) : null}
          </div>
        </Block>
      ) : null}

      {data || canEdit ? (
        <Block title="Риски">
          <LinkSection
            title="Риски процесса"
            can="Связь попадёт в несохранённый набор и запишется вместе с карточкой. Отвязать не удаляет риск."
            total={(data?.risks.length ?? 0) + staged.filter((item) => item.kind === "risk" && item.op !== "remove").length}
            mine={(data?.risks ?? []).filter((risk) => risk.createdBy === userId).length}
            vis={vis}
          >
            <div className="grid gap-2">
              {(data?.risks ?? []).filter((risk) => !staged.some((item) => item.op === "remove" && item.kind === "risk" && item.linkId === risk.linkId)).map((risk) => (
                <details key={risk.linkId} className="rounded-sm border border-line px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    <Link data-card-navigation="related" to="/risks/$id" params={{ id: risk.id }} className="underline-offset-2 hover:underline">{risk.name}</Link>
                    {risk.subprocessName ? <span className="font-normal text-muted"> · {risk.subprocessName}</span> : null}
                  </summary>
                  <div className="mt-2 grid gap-1 text-sm">
                    <p className="text-muted">{risk.description || "Описание не указано."}</p>
                    <p>Тип: {risk.riskType || "не указан"}</p>
                    <p>Способ работы с риском: {treatmentTitle(risk.treatment) || "не выбран"}</p>
                    <p>Владелец: {risk.owner || "не указан"}</p>
                    <p>До мер: {risk.levelBefore || "—"} · после: {risk.levelAfter || "—"} · {risk.status || "без статуса"}</p>
                    <p className="text-xs text-muted">Для редактирования откройте карточку риска. Отвязка здесь не удаляет объект.</p>
                    {canEdit ? (
                      <button type="button" className="justify-self-start text-muted hover:text-danger" onClick={() => stage({ op: "remove", kind: "risk", linkId: risk.linkId, name: risk.name, subprocessId: "" })}>
                        Отвязать
                      </button>
                    ) : null}
                  </div>
                </details>
              ))}
            </div>
            <PendingLinks rows={staged} kind="risk" onDrop={dropStage} />
            {localDrafts.filter((item) => item.entity === "risk").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => openRelated?.({ kind: "risk", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
                <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
              </p>
            ))}
            {canEdit ? (
              <div className="grid gap-2">
                <Field label="Куда привязать риск">
                  <SelectInput value={riskScope} onChange={(event) => setRiskScope(event.target.value)}>
                    <option value="">На весь процесс</option>
                    {subs.map((item) => <option key={item.id} value={item.id}>{subLabel(item.id) || item.name}</option>)}
                  </SelectInput>
                </Field>
                <p className="text-sm text-muted">Эта область не зависит от выбора в блоке ресурсов.</p>
                <LinkExisting
                  placeholder="Привязать существующий риск"
                  options={catalogs.data?.risks ?? []}
                  onPick={(riskId) => {
                    const row = (catalogs.data?.risks ?? []).find((item) => item.id === riskId);
                    stage({ op: "add", kind: "risk", id: riskId, name: row?.name || riskId, subprocessId: riskScope });
                  }}
                />
                <CreateNamed noun="риск" options={catalogs.data?.risks ?? []} onOpen={(name) => openLinked("risk", name)} />
              </div>
            ) : null}
          </LinkSection>
        </Block>
      ) : null}

      {data || canEdit ? (
        <Block title="Ресурсы">
          <LinkSection
            title="ИТ-системы"
            can="Связь запишется вместе с карточкой. Новая ИТ-система задаёт вопрос специалисту ИТ и не создаёт передачу риска."
            total={(data?.it.length ?? 0) + staged.filter((item) => item.kind === "it" && item.op !== "remove").length}
            mine={(data?.it ?? []).filter((item) => item.createdBy === userId).length}
            vis={vis}
          >
            <div className="grid gap-2">
              {(data?.it ?? []).filter((item) => !staged.some((row) => row.op === "remove" && row.kind === "it" && row.linkId === item.linkId)).map((item) => (
                <details key={`it-${item.linkId}`} className="rounded-sm border border-line px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    <Link data-card-navigation="related" to="/assets" search={{ card: `it:${item.id}` }} className="underline-offset-2 hover:underline">{item.name}</Link>{item.subprocessName ? <span className="font-normal text-muted"> · {item.subprocessName}</span> : null}
                  </summary>
                  <div className="mt-2 grid gap-1 text-sm">
                    <p className="text-muted">{item.description || "Описание не указано."}</p>
                    <p>{[item.owner && `Владелец: ${item.owner}`, `ПДн: ${item.isPd}`, `ТП: ${item.isTp}`].filter(Boolean).join(" · ")}</p>
                    {item.comment ? <p>{item.comment}</p> : null}
                    <OnAssetLinkDetails row={onAssets?.find(asset => asset.itId === item.id)} />
                    {canEdit ? (
                      <button type="button" className="justify-self-start text-muted hover:text-danger" onClick={() => stage({ op: "remove", kind: "it", linkId: item.linkId, name: item.name, subprocessId: "" })}>
                        Отвязать
                      </button>
                    ) : null}
                  </div>
                </details>
              ))}
            </div>
            <PendingLinks rows={staged} kind="it" onDrop={dropStage} />
            {localDrafts.filter((item) => item.entity === "it").map((item) => (
              <p key={item.key} className="text-sm">Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</p>
            ))}
            {canEdit && data ? (
              <>
                <PickOrCreate
                  noun="подпроцесс"
                  placeholder="Подпроцесс (необязательно): код или путь"
                  options={subs.map((item) => ({ id: item.id, name: item.name, hint: subLabel(item.id) }))}
                  onPick={(subprocessId) => setAssetSub(subprocessId)}
                  onCreate={(name) =>
                    run(async () => {
                      const saved = await saveSubprocess({
                        data: { id: "", parentId: currentId ?? "", name, description: "", owner: "", isPd: "Нет", isTp: "Не связан", comment: "" },
                      });
                      setAssetSub(saved.id);
                    }, "Подпроцесс создан. Это отдельная команда, не часть отмены карточки.")
                  }
                />
                <p className="text-sm text-muted">{assetSub ? `Новые связи пойдут в «${subLabel(assetSub) || "подпроцесс"}».` : "Новые связи пойдут на весь процесс."}</p>
                {assetSub ? <Button variant="ghost" onClick={() => setAssetSub("")}>На весь процесс</Button> : null}
              </>
            ) : null}
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <LinkExisting
                  placeholder="Привязать существующую ИТ-систему"
                  options={catalogs.data?.it ?? []}
                  onPick={(assetId) => {
                    const row = (catalogs.data?.it ?? []).find((item) => item.id === assetId);
                    stage({ op: "add", kind: "it", id: assetId, name: row?.name || assetId, subprocessId: assetSub });
                  }}
                />
                <CreateNamed noun="ИТ-систему" options={catalogs.data?.it ?? []} onOpen={(name) => openLinked("it", name)} />
              </div>
            ) : null}
          </LinkSection>
          <LinkSection
            title="Аутсорс"
            can="Укажите внешнего исполнителя процесса. Связь запишется вместе с карточкой. Договор передачи риска оформляется в карточке риска."
            total={(data?.os.length ?? 0) + staged.filter((item) => item.kind === "os" && item.op !== "remove").length}
            mine={(data?.os ?? []).filter((item) => item.createdBy === userId).length}
            vis={vis}
          >
            <div className="grid gap-2">
              {(data?.os ?? []).filter((item) => !staged.some((row) => row.op === "remove" && row.kind === "os" && row.linkId === item.linkId)).map((item) => (
                <details key={`os-${item.linkId}`} className="rounded-sm border border-line px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">
                    <Link data-card-navigation="related" to="/assets" search={{ card: `os:${item.id}` }} className="underline-offset-2 hover:underline">{item.name}</Link>{item.subprocessName ? <span className="font-normal text-muted"> · {item.subprocessName}</span> : null}
                  </summary>
                  <div className="mt-2 grid gap-1 text-sm">
                    <p className="text-muted">{item.description || "Описание не указано."}</p>
                    <p>{[item.owner && `Владелец: ${item.owner}`, `ПДн: ${item.isPd}`, `ТП: ${item.isTp}`].filter(Boolean).join(" · ")}</p>
                    {item.comment ? <p>{item.comment}</p> : null}
                    <p className="text-xs text-muted">Карточка общая. Отвязка не удаляет исполнителя.</p>
                    {canEdit ? (
                      <button type="button" className="justify-self-start text-muted hover:text-danger" onClick={() => stage({ op: "remove", kind: "os", linkId: item.linkId, name: item.name, subprocessId: "" })}>
                        Отвязать
                      </button>
                    ) : null}
                  </div>
                </details>
              ))}
            </div>
            <PendingLinks rows={staged} kind="os" onDrop={dropStage} />
            {localDrafts.filter((item) => item.entity === "os").map((item) => (
              <p key={item.key} className="text-sm">Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</p>
            ))}
            {canEdit ? (
              <div className="flex flex-wrap gap-2">
                <LinkExisting
                  placeholder="Привязать существующего внешнего исполнителя"
                  options={catalogs.data?.os ?? []}
                  onPick={(assetId) => {
                    const row = (catalogs.data?.os ?? []).find((item) => item.id === assetId);
                    stage({ op: "add", kind: "os", id: assetId, name: row?.name || assetId, subprocessId: assetSub });
                  }}
                />
                <CreateNamed noun="внешнего исполнителя" options={catalogs.data?.os ?? []} onOpen={(name) => openLinked("os", name)} />
              </div>
            ) : null}
          </LinkSection>
        </Block>
      ) : null}

      {!isNew && data ? (
        <Block title="Использование ИИ">
          <p className="text-sm text-muted">Укажите, как ИИ используется в этом процессе.</p>
          <ul className="grid gap-2 text-sm">
            {data.ai.map((item) => (
              <li key={item.id} className="grid gap-1 rounded-sm border border-line px-3 py-2">
                <span className="font-medium">{item.name}</span>
                <span className="text-muted">{item.goal || "Цель не указана."}</span>
                <span className="flex gap-3">
                  {canArchive ? (
                    <ArchiveButton
                      title="Убрать запись об ИИ в архив?"
                      onConfirm={() => run(() => archiveRecord({ data: { kind: "ai", id: item.id } }), "Запись в архиве")}
                    />
                  ) : null}
                  {isAdmin ? (
                    <button type="button" className="text-danger" onClick={() => run(() => removeAi({ data: item.id }), "Запись удалена")}>Удалить</button>
                  ) : null}
                </span>
              </li>
            ))}
            {data.ai.length === 0 ? <li className="text-muted">Пока не отмечено</li> : null}
          </ul>
          <Field label="Название"><TextInput value={aiName} onChange={(event) => setAiName(event.target.value)} /></Field>
          <Field label="Зачем здесь ИИ"><TextArea value={aiGoal} onChange={(event) => setAiGoal(event.target.value)} /></Field>
          <Button
            variant="secondary"
            onClick={() =>
              run(async () => {
                await saveAi({ data: { id: "", name: aiName, goal: aiGoal, processId: currentId ?? "" } });
                setAiName("");
                setAiGoal("");
              }, "Использование ИИ сохранено")
            }
          >
            Сохранить
          </Button>
        </Block>
      ) : null}

      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Убрать процесс в архив?">
        <p className="text-sm text-muted">Процесс будет перемещён в архив. Восстановить его сможет администратор.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            variant="danger"
            onClick={() =>
              run(async () => {
                await archiveRecord({ data: { kind: "process", id: currentId ?? "" } });
                setConfirmDelete(false);
                if (closeCard) closeCard();
                else await navigate({ to: "/processes" });
              }, "Процесс в архиве")
            }
          >
            В архив
          </Button>
          {isAdmin ? (
            <Button
              variant="secondary"
              onClick={() =>
                run(async () => {
                  await removeProcess({ data: currentId ?? "" });
                  if (closeCard) closeCard();
                else await navigate({ to: "/processes" });
                }, "Процесс удалён")
              }
            >
              Удалить навсегда
            </Button>
          ) : null}
          <Button variant="secondary" onClick={() => setConfirmDelete(false)}>Отмена</Button>
        </div>
      </Modal>
    </div>
  );
}

function PendingLinks({ rows, kind, onDrop }: { rows: StageItem[]; kind: StageKind; onDrop: (key: string) => void }) {
  const mine = rows.filter((item) => item.kind === kind);
  if (!mine.length) return null;
  return (
    <ul className="grid gap-1 text-sm">
      {mine.map((item) => (
        <li key={item.key} className="flex items-center justify-between gap-2">
          <span>
            {item.op === "remove" ? "Снимем при сохранении" : item.op === "create" ? "Создастся при сохранении" : "Свяжем при сохранении"}
            {": "}
            {item.name}
          </span>
          <button type="button" className="text-muted hover:text-ink" onClick={() => onDrop(item.key)}>Вернуть</button>
        </li>
      ))}
    </ul>
  );
}


