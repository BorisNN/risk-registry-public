import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useCardClose, useOpenRelated } from "@/components/card-navigation";
import { CoverageChips } from "@/components/coverage-chips";
import { changedCount, confirmDiscard, useLeaveGuard, useSaveGuard } from "@/components/card-draft";
import { EmployeePicker } from "@/components/employee-picker";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import {
  addDictionary,
  archiveRecord,
  getAccess,
  getCatalogs,
  getRisk,
  removeRisk,
  saveAnchoredCard,
  saveControlMarks,
  saveRiskCard,
} from "@/lib/registry/api";
import { dictValues, formatWhen, messageOf, assessedLine, subprocessPath } from "@/lib/registry/format";
import type { LinkedProcess, RiskInput } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";
import { anchorPayload } from "@/lib/registry/related-card";
import {
  Button,
  CardActions,
  DictInput,
  ErrorNote,
  Field,
  LevelBadge,
  Modal,
  PageHeader,
  PageSkeleton,
  Panel,
  RequiredNote,
  SelectInput,
  TextArea,
  TextInput,
} from "@/components/ui";
import { CreateNamed, LinkExisting, LinkSection, LinkVisibilityBar, PickOrCreate, RelatedRecordLink, useLinkVisibility } from "@/components/linker";
import { createEntityDraft, draftsForOwner, dropDraftsForOwner, dropEntityDraft, patchEntityDraft, useEntityDraft, useOwnerDrafts } from "@/components/related-drafts";
import { ReassessmentPanel } from "@/components/reassessment-panel";
import { AcceptancePanel, TransferEditor, TreatmentChoice } from "@/components/treatment-panels";
import { EFFECTIVENESS } from "@/lib/registry/access";
import { parseTreatments } from "@/lib/registry/treatment";

function splitRiskType(value: string) {
  const parts = value.split(";").map((item) => item.trim()).filter(Boolean);
  const otherPart = parts.find((item) => item.toLowerCase().startsWith("прочее:"));
  return {
    chosen: parts.filter((item) => item !== otherPart),
    otherOn: Boolean(otherPart),
    other: otherPart ? otherPart.slice(otherPart.indexOf(":") + 1).trim() : "",
  };
}

function joinRiskType(chosen: string[], otherOn: boolean, other: string) {
  const bits = [...chosen];
  if (otherOn) bits.push(`Прочее: ${other.trim()}`);
  return bits.join("; ");
}

function RiskTypePicker({
  value,
  types,
  subtypes,
  canManage,
  onChange,
  onCatalog,
}: {
  value: string;
  types: string[];
  subtypes: string[];
  canManage: boolean;
  onChange: (value: string) => void;
  onCatalog: () => Promise<void>;
}) {
  const { chosen, other, otherOn } = splitRiskType(value);
  const [freshType, setFreshType] = useState("");
  const [freshSub, setFreshSub] = useState<Record<string, string>>({});
  const knownTypes = [...new Set([...types, ...chosen.map((item) => item.split("›")[0]?.trim() || "").filter(Boolean)])];

  function setChosen(next: string[], keepOther = otherOn, otherText = other) {
    onChange(joinRiskType(next, keepOther, otherText));
  }

  function toggleType(type: string) {
    const on = chosen.some((item) => (item.split("›")[0]?.trim() || item) === type);
    setChosen(on ? chosen.filter((item) => (item.split("›")[0]?.trim() || item) !== type) : [...chosen, type]);
  }

  function toggleSub(type: string, sub: string) {
    const token = `${type} › ${sub}`;
    const on = chosen.includes(token);
    const without = chosen.filter((item) => item !== type && item !== token);
    setChosen(on ? without : [...without, token]);
  }

  return (
    <div className="grid gap-3 sm:col-span-2">
      <span className="text-sm font-medium">Типы риска</span>
      <p className="text-sm text-muted">Выберите один или несколько типов и при необходимости подтипы. Для «Прочее» укажите описание.</p>
      {knownTypes.length === 0 ? <p className="text-sm text-muted">Справочник типов пуст. Его ведут СУР и администратор.</p> : null}
      <ul className="grid gap-2">
        {knownTypes.map((type) => {
          const on = chosen.some((item) => (item.split("›")[0]?.trim() || item) === type);
          const subs = subtypes
            .filter((item) => item.startsWith(`${type}|`))
            .map((item) => item.slice(type.length + 1))
            .filter(Boolean);
          return (
            <li key={type} className="grid gap-2 rounded-sm border border-line px-3 py-2">
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" className="size-4" checked={on} onChange={() => toggleType(type)} />
                {type}
              </label>
              {on && subs.length > 0 ? (
                <div className="flex flex-wrap gap-2 pl-6">
                  {subs.map((sub) => (
                    <label key={sub} className="flex items-center gap-2 text-sm">
                      <input type="checkbox" className="size-4" checked={chosen.includes(`${type} › ${sub}`)} onChange={() => toggleSub(type, sub)} />
                      {sub}
                    </label>
                  ))}
                </div>
              ) : null}
              {on && canManage ? (
                <div className="flex flex-wrap gap-2 pl-6">
                  <TextInput
                    value={freshSub[type] ?? ""}
                    placeholder="Новый подтип"
                    onChange={(event) => setFreshSub({ ...freshSub, [type]: event.target.value })}
                  />
                  <Button
                    variant="secondary"
                    onClick={async () => {
                      const sub = (freshSub[type] ?? "").trim();
                      if (!sub) return;
                      try {
                        await addDictionary({ data: { kind: "risk_subtype", value: `${type}|${sub}` } });
                        toggleSub(type, sub);
                        setFreshSub({ ...freshSub, [type]: "" });
                        await onCatalog();
                        toast.success("Подтип в справочнике");
                      } catch (error) {
                        toast.error(messageOf(error));
                      }
                    }}
                  >
                    Добавить подтип
                  </Button>
                </div>
              ) : null}
            </li>
          );
        })}
      </ul>
      {canManage ? (
        <div className="flex flex-wrap gap-2">
          <TextInput value={freshType} placeholder="Новый тип" onChange={(event) => setFreshType(event.target.value)} />
          <Button
            variant="secondary"
            onClick={async () => {
              const type = freshType.trim();
              if (!type) return;
              try {
                await addDictionary({ data: { kind: "risk_type", value: type } });
                setChosen(chosen.includes(type) ? chosen : [...chosen, type]);
                setFreshType("");
                await onCatalog();
                toast.success("Тип в справочнике");
              } catch (error) {
                toast.error(messageOf(error));
              }
            }}
          >
            Добавить тип
          </Button>
        </div>
      ) : null}
      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          className="size-4"
          checked={otherOn}
          onChange={() => setChosen(chosen, !otherOn, other)}
        />
        Прочее
      </label>
      {otherOn ? (
        <Field label="Описание прочего">
          <TextArea value={other} onChange={(event) => setChosen(chosen, true, event.target.value)} />
        </Field>
      ) : null}
    </div>
  );
}

function ControlMarks({
  item,
  canEdit,
  onSaved,
}: {
  item: { id: string; name: string; surResult: string; auditResult: string };
  canEdit: boolean;
  onSaved: () => Promise<void>;
}) {
  const [sur, setSur] = useState(item.surResult || "");
  const [audit, setAudit] = useState(item.auditResult || "");
  useEffect(() => {
    setSur(item.surResult || "");
    setAudit(item.auditResult || "");
  }, [item.surResult, item.auditResult]);
  return (
    <div className="mt-2 grid gap-2">
      <p className="text-xs text-muted">Ручное изменение оценок доступно при наличии права оценки контролей. Оценка СУР также обновляется после согласования результатов проверки.</p>
      <Field label="Оценка СУР">
        {canEdit ? (
          <SelectInput aria-label="Оценка СУР" value={sur} onChange={(event) => setSur(event.target.value)}>
            <option value="">Пока не оценён</option>
            {EFFECTIVENESS.map((option) => <option key={option}>{option}</option>)}
          </SelectInput>
        ) : <p className="text-sm">{sur || "Пока не оценён"}</p>}
      </Field>
      <Field label="Оценка аудита">
        {canEdit ? (
          <SelectInput aria-label="Оценка аудита" value={audit} onChange={(event) => setAudit(event.target.value)}>
            <option value="">Пока не оценён</option>
            {EFFECTIVENESS.map((option) => <option key={option}>{option}</option>)}
          </SelectInput>
        ) : <p className="text-sm">{audit || "Пока не оценён"}</p>}
      </Field>
      {canEdit ? (
        <Button
          variant="secondary"
          onClick={async () => {
            try {
              await saveControlMarks({ data: { id: item.id, surResult: sur, auditResult: audit } });
              await onSaved();
              toast.success("Оценка контроля записана");
            } catch (error) {
              toast.error(messageOf(error));
            }
          }}
        >
          Записать оценки
        </Button>
      ) : null}
    </div>
  );
}

function groupProcessLinks(rows: LinkedProcess[]) {
  const map = new Map<string, { processId: string; name: string; links: LinkedProcess[] }>();
  for (const row of rows) {
    const name = row.label.split(" › ")[0] || row.label;
    const group = map.get(row.processId) ?? { processId: row.processId, name, links: [] };
    group.links.push(row);
    map.set(row.processId, group);
  }
  return [...map.values()];
}

type LinkAdd = { key: string; kind: "process" | "control" | "kri"; processId?: string; subprocessId?: string; controlId?: string; kriId?: string; label: string };
type LinkRemove = { key: string; kind: "process" | "control" | "kri"; linkId: number; label: string };
type LinkCreate = { key: string; kind: "process" | "subprocess" | "control" | "kri"; name: string; parentId?: string; description?: string; frequency?: string; executor?: string };
type LinkDraft = { add: LinkAdd[]; remove: LinkRemove[]; create: LinkCreate[] };
const emptyDraft = (): LinkDraft => ({ add: [], remove: [], create: [] });
function linkPendingKey() {
  return `pending-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

const blank = (owner = ""): RiskInput => ({
  id: "",
  name: "",
  description: "",
  owner,
  ownerEmployeeId: "",
  levelBefore: "Не оценено",
  levelAfter: "Не оценено",
  comment: "",
  riskType: "",
  status: "Черновик",
  unit: "",
  scope: "",
  causes: "",
  eventText: "",
  consequences: "",
  source: "",
  basis: "",
  nextReview: "",
  treatment: "",
});

const RISK_FIELDS = ["name", "description", "owner", "ownerEmployeeId", "levelBefore", "levelAfter", "comment", "riskType", "status", "unit", "scope", "causes", "eventText", "consequences", "source", "basis", "nextReview", "treatment"] as const;

export function blankRisk(name = ""): RiskInput {
  return { ...blank(), name };
}

export function RiskEditor({ id, initialProcessId = "", initialSubprocessId = "", mode = "page", draftKey, onSaved, focusTransfer = "" }: { id: string | null; initialProcessId?: string; initialSubprocessId?: string; mode?: "page" | "modal"; draftKey?: string; onSaved?: (id: string) => void | Promise<void>; focusTransfer?: string }) {
  const hosted = useEntityDraft(draftKey);
  const openRelated = useOpenRelated();
  const navigate = useNavigate();
  const closeCard = useCardClose();
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const serverId = hosted?.serverId || id || "";
  const isNew = !serverId;
  const cardQuery = useAuthedQuery(["risk", serverId || "draft"], () => getRisk({ data: serverId }), Boolean(serverId));
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries", "employees", "processes", "subprocesses", "controls", "kris", "counterparties", "contracts"]], () => getCatalogs({ data: ["dictionaries", "employees", "processes", "subprocesses", "controls", "kris", "counterparties", "contracts"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const canArchive = Boolean(access.data?.isAdmin || access.data?.allows["act.archive"]);
  const canReassess = Boolean(access.data?.isAdmin || access.data?.allows["act.reassess"]);
  const canMark = Boolean(access.data?.isAdmin || access.data?.allows["act.mark"]);
  const ownerRef = useRef(draftKey || id || "risk-new");
  const ownerKey = draftKey || id || ownerRef.current;
  const owned = useOwnerDrafts(ownerKey);
  const [form, setForm] = useState<RiskInput>(() => (hosted?.payload as RiskInput | undefined) ?? blank());
  const [base, setBase] = useState<RiskInput>(() => (hosted?.payload as RiskInput | undefined) ?? blank());
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [links, setLinks] = useState<LinkDraft>(emptyDraft());
  const [stamp, setStamp] = useState(hosted?.expectedUpdatedAt ?? "");
  const { vis, toggle } = useLinkVisibility();
  const localDrafts = owned.filter((item) => item.localAccepted && !item.serverId);

  useEffect(() => {
    if (!cardQuery.data) return;
    const risk = cardQuery.data.risk;
    const next: RiskInput = {
      id: risk.id,
      name: risk.name,
      description: risk.description,
      owner: risk.owner,
      ownerEmployeeId: risk.ownerEmployeeId || "",
      levelBefore: risk.levelBefore,
      levelAfter: risk.levelAfter,
      comment: risk.comment,
      riskType: risk.riskType,
      status: risk.status,
      unit: risk.unit,
      scope: risk.scope,
      causes: risk.causes,
      eventText: risk.eventText,
      consequences: risk.consequences,
      source: risk.source,
      basis: risk.basis,
      nextReview: risk.nextReview,
      treatment: risk.treatment,
    };
    setForm((current) => current.id === next.id && changedCount(base, current, RISK_FIELDS) ? current : next);
    setBase(next);
    if (changedCount(base, form, RISK_FIELDS) === 0 && links.add.length + links.remove.length + links.create.length === 0) setStamp(risk.updatedAt || "");
  }, [cardQuery.data]);

  const readOnly = Boolean(access.data && !access.data.isAdmin && !access.data.allows["act.edit"]);
  const linkEdits = links.add.length + links.remove.length + links.create.length + localDrafts.length;
  const edits = changedCount(base, form, RISK_FIELDS) + linkEdits;
  useLeaveGuard(!readOnly && (edits > 0 || localDrafts.length > 0));
  useSaveGuard(saving);

  if (!isNew && cardQuery.isPending) return <PageSkeleton />;
  if (!isNew && cardQuery.isError) return <ErrorNote message={messageOf(cardQuery.error)} onRetry={() => cardQuery.refetch()} />;
  if (!isNew && cardQuery.data === null) {
    return <ErrorNote message="Карточка риска не найдена" />;
  }

  const card = cardQuery.data;
  const dict = catalogs.data?.dictionaries;
  const levels = dictValues(dict, "level");
  const statuses = dictValues(dict, "status");
  const emptyCounts = { total: 0, mine: 0 };
  const counts = card?.counts ?? {
    processes: emptyCounts,
    controls: emptyCounts,
    kris: emptyCounts,
    systems: emptyCounts,
    transfers: emptyCounts,
  };
  const removedLinks = {
    process: new Set(links.remove.filter((item) => item.kind === "process").map((item) => item.linkId)),
    control: new Set(links.remove.filter((item) => item.kind === "control").map((item) => item.linkId)),
    kri: new Set(links.remove.filter((item) => item.kind === "kri").map((item) => item.linkId)),
  };
  const liveProcesses = (card?.processes ?? []).filter((item) => !removedLinks.process.has(item.linkId));
  const processParents = new Set<string>([
    ...liveProcesses.map((item) => item.processId),
    ...links.add.flatMap((item) => (item.kind === "process" && item.processId ? [item.processId] : [])),
  ]);

  function patch(partial: Partial<RiskInput>) {
    setForm((current) => {
      const next = { ...current, ...partial };
      if (draftKey) patchEntityDraft(draftKey, { payload: next });
      return next;
    });
  }

  function dropPending(key: string) {
    setLinks((current) => ({
      add: current.add.filter((item) => item.key !== key),
      remove: current.remove.filter((item) => item.key !== key),
      create: current.create.filter((item) => item.key !== key),
    }));
  }

  function stageAdd(item: Omit<LinkAdd, "key">) {
    setLinks((current) => {
      const same = current.add.some((row) => row.kind === item.kind && row.processId === item.processId && (row.subprocessId || "") === (item.subprocessId || "") && row.controlId === item.controlId && row.kriId === item.kriId);
      if (same) return current;
      return { ...current, add: [...current.add, { ...item, key: linkPendingKey() }] };
    });
    toast.message("Связь добавлена к изменениям. В реестр попадёт вместе с карточкой.");
  }

  function stageRemove(item: Omit<LinkRemove, "key">) {
    setLinks((current) => (current.remove.some((row) => row.linkId === item.linkId) ? current : { ...current, remove: [...current.remove, { ...item, key: linkPendingKey() }] }));
  }

  function stageCreate(item: Omit<LinkCreate, "key">) {
    setLinks((current) => ({ ...current, create: [...current.create, { ...item, key: linkPendingKey() }] }));
    toast.message("Объект создастся при сохранении карточки. Отмена его не запишет.");
  }

  function openFull(entity: "process" | "control" | "kri", name: string) {
    const payload = entity === "control"
      ? { id: "", name, description: "", frequency: "", executor: "", executorEmployeeId: "", source: "", comment: "", controlType: "", goal: "", procedureText: "", coverage: "", owner: "", ownerEmployeeId: "", reviewer: "", automation: "", actionKind: "", triggerText: "", exceptionRule: "", evidence: "", evidencePlace: "", deviationAction: "", implStatus: "", basis: "" }
      : entity === "kri"
        ? { id: "", name, metric: "", frequency: "", owner: "", ownerEmployeeId: "", source: "", indicators: "", comment: "", kriType: "" }
        : { id: "", name, description: "", owner: "", direction: "", isPd: "Нет", isTp: "Не связан", comment: "", units: [] };
    const draft = createEntityDraft({
      entity,
      sourceSaved: Boolean(serverId),
      anchor: { kind: "risk", riskId: serverId, ownerKey },
      payload,
      note: serverId ? "Будет связан с этим риском" : "Будет создано при сохранении исходной карточки",
    });
    openRelated?.({ kind: entity === "kri" ? "kri" : entity, id: "", draftKey: draft.key });
  }

  function childCreates() {
    return localDrafts.map((item) => {
      const name = String(item.payload.name ?? "");
      if (item.entity === "control") {
        const kids = draftsForOwner(item.key).filter((child) => child.localAccepted && !child.serverId);
        return {
          kind: "control" as const,
          name,
          control: item.payload,
          links: {
            createRisks: kids.filter((child) => child.entity === "risk").map((child) => ({ name: String(child.payload.name ?? ""), risk: child.payload })),
            createSystems: kids.filter((child) => child.entity === "it").map((child) => ({ name: String(child.payload.name ?? ""), asset: child.payload })),
          },
        };
      }
      if (item.entity === "kri") return { kind: "kri" as const, name, kri: item.payload };
      return { kind: "process" as const, name, process: item.payload };
    });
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
      const payloadLinks = {
        add: [...links.add],
        remove: links.remove,
        create: [...links.create.filter((item) => item.kind === "subprocess"), ...childCreates()],
      };
      if (!hosted && isNew && initialProcessId && !payloadLinks.add.some((item) => item.kind === "process" && item.processId === initialProcessId && (item.subprocessId || "") === initialSubprocessId)) {
        payloadLinks.add.push({ key: linkPendingKey(), kind: "process", processId: initialProcessId, subprocessId: initialSubprocessId, label: initialProcessId });
      }
      const saved = hosted && draftKey
        ? await saveAnchoredCard({ data: { kind: "risk", risk: { ...form, id: hosted.serverId || "" }, anchor: anchorPayload(hosted.anchor), requestKey: hosted.requestKey, expectedUpdatedAt: stamp, links: payloadLinks } })
        : await saveRiskCard({ data: { risk: { ...form, id: serverId }, links: payloadLinks, expectedUpdatedAt: stamp } as any });
      const next = { ...form, id: saved.id };
      const updatedAt = "updatedAt" in saved ? saved.updatedAt : "";
      setForm(next);
      setBase(next);
      setLinks(emptyDraft());
      setStamp(updatedAt || stamp);
      dropDraftsForOwner(ownerKey);
      if (draftKey) patchEntityDraft(draftKey, { serverId: saved.id, expectedUpdatedAt: updatedAt, payload: next, localAccepted: false });
      await refresh();
      toast.success(hosted ? "Риск сохранён и связан. Исходная карточка не записывалась." : isNew ? "Риск добавлен в реестр" : "Карточка сохранена");
      if (onSaved) {
        await onSaved(saved.id);
        return;
      }
      if (isNew && !hosted && mode !== "modal" && !closeCard) await navigate({ to: "/risks/$id", params: { id: saved.id } });
      else if (hosted) closeCard?.();
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setSaving(false);
    }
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

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker={isNew ? "Новая запись" : form.id}
        title={isNew ? "Карточка риска" : form.name || "Карточка риска"}
        lede={
          hosted && !hosted.sourceSaved
            ? "Будет создано при сохранении исходной карточки. Поля источника этой командой не записываются."
            : isNew
            ? "После сохранения риск появится в общем реестре."
            : `Автор: ${card?.risk.authorLabel || "не указан"} · обновлено ${formatWhen(card?.risk.updatedAt)}`
        }
        actions={closeCard || onSaved ? undefined : (
          <Link
            to="/risks"
            className="inline-flex h-11 items-center rounded-sm px-3 text-sm font-medium text-muted hover:bg-accent-soft"
            onClick={(event) => {
              if (!confirmDiscard(edits > 0)) event.preventDefault();
            }}
          >
            К реестру
          </Link>
        )}
      />
      {isNew && initialProcessId ? <p className="text-sm">При сохранении риск свяжется с текущим {initialSubprocessId ? "подпроцессом" : "процессом"}.</p> : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.4fr)_minmax(280px,0.8fr)]">
        <Panel className="grid gap-4 p-5">
          <RequiredNote />
          <Field label="Название · обязательно">
            <TextInput value={form.name} onChange={(event) => patch({ name: event.target.value })} />
          </Field>
          <Field label="Описание">
            <TextArea value={form.description ?? ""} onChange={(event) => patch({ description: event.target.value })} />
          </Field>
          <TreatmentChoice value={form.treatment ?? ""} onChange={(treatment) => patch({ treatment })} />
          {parseTreatments(form.treatment ?? "").includes("avoid") ? (
            <p className="text-sm text-muted">Для избежания риска укажите, от какой деятельности вы отказываетесь.</p>
          ) : null}
          {parseTreatments(form.treatment ?? "").includes("reduce") ? (
            <p className="text-sm text-muted">Добавьте контроли, обосновывающие снижение риска. Один контроль может быть связан с несколькими рисками.</p>
          ) : null}
          <div className="grid gap-4 sm:grid-cols-2">
            <EmployeePicker
              label="Владелец"
              employeeId={form.ownerEmployeeId || ""}
              name={form.owner ?? ""}
              options={catalogs.data?.employees ?? []}
              canCreate={Boolean(access.data?.isAdmin)}
              onChange={({ employeeId, name }) => patch({ owner: name, ownerEmployeeId: employeeId })}
            />
            <RiskTypePicker
              value={form.riskType ?? ""}
              types={dictValues(dict, "risk_type").filter((item) => !item.includes("|") && !item.includes("›"))}
              subtypes={dictValues(dict, "risk_subtype")}
              canManage={Boolean(access.data?.isAdmin || access.data?.role === "sur")}
              onChange={(riskType) => patch({ riskType })}
              onCatalog={async () => {
                await refresh();
              }}
            />
          </div>
          <Field label="Статус карточки" hint="Этап работы с риском: подготовка, оценка, принятие или закрытие. Оценки эффективности указываются в карточках контролей.">
            <div className="flex flex-wrap gap-2">
              {(statuses.length ? statuses : ["Черновик", "На оценке", "Принят", "Закрыт"]).map((status) => (
                <button
                  key={status}
                  type="button"
                  onClick={() => patch({ status })}
                  className={
                    form.status === status
                      ? "h-11 rounded-sm bg-accent px-3 text-sm font-medium text-accent-fg"
                      : "h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm"
                  }
                >
                  {status}
                </button>
              ))}
            </div>
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="grid gap-2">
              <span className="text-sm font-medium">Исходный уровень</span>
              <LevelBadge level={form.levelBefore || "Не оценено"} />
              <SelectInput aria-label="Исходный уровень" value={form.levelBefore || "Не оценено"} onChange={(event) => patch({ levelBefore: event.target.value })}>
                {["Не оценено", ...(levels.length ? levels : ["Высокий", "Средний", "Низкий"])].filter((level, index, all) => all.indexOf(level) === index).map((level) => (
                  <option key={level}>{level}</option>
                ))}
              </SelectInput>
            </div>
            <div className="grid gap-2">
              <span className="text-sm font-medium">Заявленный уровень после мер</span>
              <LevelBadge level={form.levelAfter || "Не оценено"} />
              <SelectInput aria-label="Заявленный уровень после мер" value={form.levelAfter || "Не оценено"} onChange={(event) => patch({ levelAfter: event.target.value })}>
                {["Не оценено", ...(levels.length ? levels : ["Высокий", "Средний", "Низкий"])].filter((level, index, all) => all.indexOf(level) === index).map((level) => (
                  <option key={level}>{level}</option>
                ))}
              </SelectInput>
            </div>
          </div>
          <p className="text-sm text-muted">«Не оценено» не означает низкий риск. Пока нет подтверждённых оценок контролей, уровень после мер остаётся заявленным, а не проверенным.</p>
          {card?.risk ? <p className="text-sm text-muted">{assessedLine("Оценка уровня", card.risk.levelAssessedOn, card.risk.levelPrevAssessedOn)}</p> : null}
          <div className="grid gap-2">
            <span className="text-sm font-medium">Контроли, связанные с риском</span>
            <ul className="grid gap-1 text-sm">
              {(card?.controls ?? []).length === 0 ? <li className="text-muted">Добавьте контроли для обоснования уровня риска после мер.</li> : null}
              {(card?.controls ?? []).map((item) => (
                <li key={item.id}>
                  {item.name}
                  {item.surResult ? ` · СУР: ${item.surResult}` : ""}
                  {item.auditResult ? ` · аудит: ${item.auditResult}` : ""}
                  {item.surAssessedOn || item.auditAssessedOn ? ` · ${assessedLine("СУР", item.surAssessedOn, item.surPrevAssessedOn)}; ${assessedLine("аудит", item.auditAssessedOn, item.auditPrevAssessedOn)}` : ""}
                </li>
              ))}
            </ul>
          </div>
          <Field label="Комментарий">
            <TextArea value={form.comment ?? ""} onChange={(event) => patch({ comment: event.target.value })} />
          </Field>
          <details className="grid gap-4">
            <summary className="cursor-pointer text-sm font-medium">Подробности карточки</summary>
            <div className="mt-3 grid gap-4">
              <div className="grid gap-4 sm:grid-cols-2">
                <DictInput label="Подразделение" value={form.unit ?? ""} onChange={(unit) => patch({ unit })} options={dictValues(dict, "unit")} />
                <Field label="Следующий пересмотр"><TextInput value={form.nextReview ?? ""} placeholder="2027-04-01" onChange={(event) => patch({ nextReview: event.target.value })} /></Field>
              </div>
              <Field label="Периметр и исключения"><TextArea value={form.scope ?? ""} onChange={(event) => patch({ scope: event.target.value })} /></Field>
              <Field label="Причины"><TextArea value={form.causes ?? ""} onChange={(event) => patch({ causes: event.target.value })} /></Field>
              <Field label="Рисковое событие"><TextArea value={form.eventText ?? ""} onChange={(event) => patch({ eventText: event.target.value })} /></Field>
              <Field label="Последствия"><TextArea value={form.consequences ?? ""} onChange={(event) => patch({ consequences: event.target.value })} /></Field>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Источник выявления"><TextInput value={form.source ?? ""} onChange={(event) => patch({ source: event.target.value })} /></Field>
                <Field label="Основание и ссылка"><TextInput value={form.basis ?? ""} onChange={(event) => patch({ basis: event.target.value })} /></Field>
              </div>
            </div>
          </details>
          <CardActions><div className="flex flex-wrap gap-2">
            {readOnly ? <p className="text-sm text-muted">Для вашей роли карточка только для чтения.</p> : (
              <>
                <Button onClick={onSave} disabled={saving || !form.name.trim() || (!hosted && !isNew && edits === 0)}>
                  {saving ? "Сохраняем…" : hosted && !hosted.serverId ? (hosted.sourceSaved ? "Сохранить и связать" : "Принять в черновик") : "Сохранить изменения"}
                </Button>
                <Button variant="secondary" onClick={() => {
                  if (localDrafts.length && !window.confirm("Отмена снимет и черновики связанных объектов. Продолжить?")) return;
                  setForm(base);
                  setLinks(emptyDraft());
                  dropDraftsForOwner(ownerKey);
                }} disabled={saving || (edits === 0 && localDrafts.length === 0)}>Отменить изменения</Button>
              </>
            )}
          </div></CardActions>
          <p className="text-sm text-muted">
            {edits > 0 ? `Не записано в реестр: ${edits}. Поля и связи этой карточки записываются вместе.` : "Изменений карточки нет."}
            {" "}Оценки контроля, принятие и передача — отдельные команды и этой отменой не откатываются.
          </p>
          {!isNew && canArchive ? (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">Если риск больше не ведётся</summary>
              <div className="mt-2">
                <Button variant="danger" onClick={() => setConfirmDelete(true)}>Убрать риск в архив</Button>
              </div>
            </details>
          ) : null}
        </Panel>

        <div className="grid content-start gap-4">
          <LinkVisibilityBar vis={vis} toggle={toggle} />
          {isNew ? <p className="text-sm text-muted">Сохраните риск, чтобы добавить связанные процессы, контроли и индикаторы.</p> : null}
          <LinkSection
            title="Процессы"
            can="Выберите процесс. Отвязать снимает только связь, карточка процесса остаётся. Связь попадёт в реестр вместе с сохранением карточки."
            total={counts.processes.total - removedLinks.process.size + links.add.filter((item) => item.kind === "process").length + links.create.filter((item) => item.kind === "process" || item.kind === "subprocess").length}
            mine={counts.processes.mine}
            vis={vis}
            active
          >
            <div className="grid gap-2">
              {groupProcessLinks(liveProcesses).map((group) => (
                <details key={group.processId} className="rounded-sm border border-line px-3 py-2">
                  <summary className="cursor-pointer text-sm font-medium">{group.name}</summary>
                  <div className="mt-2 grid gap-2">
                    <p className="text-xs text-muted">Прямая связь с процессом. Подпроцесс указан отдельно, если связь не на весь процесс.</p>
                    <Link data-card-navigation="related" to="/processes/$id" params={{ id: group.processId }} className="text-sm underline-offset-2 hover:underline">
                      Открыть процесс
                    </Link>
                    {group.links.map((item) => (
                      <div key={item.linkId} className="flex items-start justify-between gap-2 text-sm">
                        <span>{item.subprocessId ? item.label : "На весь процесс"}</span>
                        {!readOnly ? (
                          <button type="button" className="text-muted hover:text-danger" onClick={() => stageRemove({ kind: "process", linkId: item.linkId, label: item.label })}>
                            Отвязать
                          </button>
                        ) : null}
                      </div>
                    ))}
                  </div>
                </details>
              ))}
              {links.add.filter((item) => item.kind === "process").map((item) => (
                <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                  <span>Не записано: {item.label}</span>
                  <button type="button" className="text-muted hover:text-danger" onClick={() => dropPending(item.key)}>Убрать</button>
                </p>
              ))}
              {links.create.filter((item) => item.kind === "process" || item.kind === "subprocess").map((item) => (
                <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                  <span>{item.kind === "subprocess" ? "Подпроцесс создастся при сохранении" : "Будет создано при сохранении"}: «{item.name}»</span>
                  <button type="button" className="text-muted hover:text-danger" onClick={() => dropPending(item.key)}>Убрать</button>
                </p>
              ))}
              {localDrafts.filter((item) => item.entity === "process").map((item) => (
                <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                  <button type="button" className="underline-offset-2 hover:underline" onClick={() => openRelated?.({ kind: "process", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
                  <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
                </p>
              ))}
              {links.remove.filter((item) => item.kind === "process").map((item) => (
                <p key={item.key} className="flex items-center justify-between gap-2 text-sm text-muted">
                  <span>Снимем при сохранении: {item.label}</span>
                  <button type="button" className="hover:text-ink" onClick={() => dropPending(item.key)}>Вернуть</button>
                </p>
              ))}
            </div>
            <LinkExisting
              disabled={readOnly}
              placeholder="Привязать существующий процесс"
              options={catalogs.data?.processes ?? []}
              onPick={(processId) => {
                const row = (catalogs.data?.processes ?? []).find((item) => item.id === processId);
                if (!row) return;
                if (liveProcesses.some((item) => item.processId === processId && !item.subprocessId)) return;
                stageAdd({ kind: "process", processId, subprocessId: "", label: `${row.id} · ${row.name}` });
              }}
            />
            <CreateNamed noun="процесс" options={catalogs.data?.processes ?? []} disabled={readOnly} onOpen={(name) => openFull("process", name)} />
            <PickOrCreate
              disabled={readOnly}
              noun="подпроцесс"
              placeholder="Подпроцесс: найти или создать внутри уже связанного процесса"
              options={(catalogs.data?.subprocesses ?? []).filter((item) => processParents.has(item.parentId)).map((item) => ({
                id: item.id,
                name: item.name,
                hint: subprocessPath(catalogs.data?.subprocesses ?? [], catalogs.data?.processes ?? [], item.id),
              }))}
              onPick={(subprocessId) => {
                const sub = (catalogs.data?.subprocesses ?? []).find((item) => item.id === subprocessId);
                if (!sub) return;
                if (liveProcesses.some((item) => item.subprocessId === subprocessId)) return;
                stageAdd({ kind: "process", processId: sub.parentId, subprocessId, label: subprocessPath(catalogs.data?.subprocesses ?? [], catalogs.data?.processes ?? [], sub.id) || `${sub.id} · ${sub.name}` });
              }}
              onCreate={(name) => {
                const parent = [...processParents][0];
                if (!parent) {
                  toast.error("Сначала добавьте процесс в изменения карточки");
                  return;
                }
                stageCreate({ kind: "subprocess", name, parentId: parent });
              }}
            />
          </LinkSection>
          <LinkSection
            title="Контроли"
            can="Контроль — мера управления риском. Связь записывается вместе с карточкой. Оценка контроля — отдельная команда и действует сразу."
            total={counts.controls.total - removedLinks.control.size + links.add.filter((item) => item.kind === "control").length + links.create.filter((item) => item.kind === "control").length}
            mine={counts.controls.mine}
            vis={vis}
            active={parseTreatments(form.treatment ?? "").includes("reduce") || parseTreatments(form.treatment ?? "").length === 0}
          >
            <ul className="grid gap-2 text-sm">
              {(card?.controls ?? []).filter((item) => !removedLinks.control.has(item.linkId)).map((item) => (
                <li key={item.linkId} className="grid gap-1 border-t border-line pt-2">
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">
                      <RelatedRecordLink kind="control" id={item.id} className="underline-offset-2 hover:underline">{item.id} · {item.name}</RelatedRecordLink>
                    </summary>
                    <div className="mt-2 grid gap-1 text-sm text-muted">
                      <p>{item.description || "Описание не указано."}</p>
                      <p>{[item.controlType, item.frequency, item.executor].filter(Boolean).join(" · ") || "Тип, периодичность и исполнитель не заполнены."}</p>
                      {item.systems ? <p>ИТ: {item.systems}</p> : null}
                    </div>
                    <ControlMarks
                      item={item}
                      canEdit={canMark}
                      onSaved={async () => {
                        await refresh();
                      }}
                    />
                  </details>
                  {!readOnly ? (
                    <button type="button" className="justify-self-start text-muted hover:text-danger" onClick={() => stageRemove({ kind: "control", linkId: item.linkId, label: item.name })}>
                      Отвязать
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {links.add.filter((item) => item.kind === "control").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <span>Не записано: {item.label}</span>
                <button type="button" className="text-muted hover:text-danger" onClick={() => dropPending(item.key)}>Убрать</button>
              </p>
            ))}
            {links.create.filter((item) => item.kind === "control").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <span>Создастся при сохранении: контроль «{item.name}»</span>
                <button type="button" className="text-muted hover:text-danger" onClick={() => dropPending(item.key)}>Убрать</button>
              </p>
            ))}
            {localDrafts.filter((item) => item.entity === "control").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => openRelated?.({ kind: "control", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
                <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
              </p>
            ))}
            {links.remove.filter((item) => item.kind === "control").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm text-muted">
                <span>Снимем при сохранении: {item.label}</span>
                <button type="button" onClick={() => dropPending(item.key)}>Вернуть</button>
              </p>
            ))}
            {vis.total || vis.mine ? (
              <p className="text-xs text-muted">ИТ через контроли: {vis.total ? `всего ${counts.systems.total}` : ""}{vis.total && vis.mine ? " · " : ""}{vis.mine ? `мои ${counts.systems.mine}` : ""}</p>
            ) : null}
            <LinkExisting
              disabled={readOnly}
              placeholder="Привязать существующий контроль"
              options={catalogs.data?.controls ?? []}
              onPick={(controlId) => {
                const row = (catalogs.data?.controls ?? []).find((item) => item.id === controlId);
                if (!row) return;
                if ((card?.controls ?? []).some((item) => item.id === controlId && !removedLinks.control.has(item.linkId))) return;
                stageAdd({ kind: "control", controlId, label: `${row.id} · ${row.name}` });
              }}
            />
            <CreateNamed noun="контроль" options={catalogs.data?.controls ?? []} disabled={readOnly} onOpen={(name) => openFull("control", name)} />
          </LinkSection>
          <LinkSection
            title="Индикаторы"
            can="Добавьте индикатор для мониторинга риска. Связь записывается вместе с карточкой."
            total={counts.kris.total - removedLinks.kri.size + links.add.filter((item) => item.kind === "kri").length + links.create.filter((item) => item.kind === "kri").length}
            mine={counts.kris.mine}
            vis={vis}
          >
            <ul className="grid gap-2 text-sm">
              {(card?.kris ?? []).filter((item) => !removedLinks.kri.has(item.linkId)).map((item) => (
                <li key={item.linkId} className="grid gap-1 border-t border-line pt-2">
                  <details>
                    <summary className="cursor-pointer text-sm font-medium">
                      <RelatedRecordLink kind="kri" id={item.id}>{item.id} · {item.name}</RelatedRecordLink>
                    </summary>
                    <p className="mt-2 text-sm text-muted">
                      {[item.metric, item.frequency, item.owner].filter(Boolean).join(" · ") || "Метрика и владелец не заполнены."}
                    </p>
                  </details>
                  {!readOnly ? (
                    <button type="button" className="justify-self-start text-muted hover:text-danger" onClick={() => stageRemove({ kind: "kri", linkId: item.linkId, label: item.name })}>
                      Отвязать
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
            {links.add.filter((item) => item.kind === "kri").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <span>Не записано: {item.label}</span>
                <button type="button" className="text-muted hover:text-danger" onClick={() => dropPending(item.key)}>Убрать</button>
              </p>
            ))}
            {links.create.filter((item) => item.kind === "kri").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <span>Создастся при сохранении: индикатор «{item.name}»</span>
                <button type="button" className="text-muted hover:text-danger" onClick={() => dropPending(item.key)}>Убрать</button>
              </p>
            ))}
            {localDrafts.filter((item) => item.entity === "kri").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm">
                <button type="button" className="underline-offset-2 hover:underline" onClick={() => openRelated?.({ kind: "kri", id: "", draftKey: item.key })}>Будет создано при сохранении исходной карточки: {String(item.payload.name ?? "")}</button>
                <button type="button" className="text-muted" onClick={() => dropEntityDraft(item.key)}>Убрать</button>
              </p>
            ))}
            {links.remove.filter((item) => item.kind === "kri").map((item) => (
              <p key={item.key} className="flex items-center justify-between gap-2 text-sm text-muted">
                <span>Снимем при сохранении: {item.label}</span>
                <button type="button" onClick={() => dropPending(item.key)}>Вернуть</button>
              </p>
            ))}
            <LinkExisting
              disabled={readOnly}
              placeholder="Привязать существующий индикатор"
              options={catalogs.data?.kris ?? []}
              onPick={(kriId) => {
                const row = (catalogs.data?.kris ?? []).find((item) => item.id === kriId);
                if (!row) return;
                if ((card?.kris ?? []).some((item) => item.id === kriId && !removedLinks.kri.has(item.linkId))) return;
                stageAdd({ kind: "kri", kriId, label: `${row.id} · ${row.name}` });
              }}
            />
            <CreateNamed noun="индикатор" options={catalogs.data?.kris ?? []} disabled={readOnly} onOpen={(name) => openFull("kri", name)} />
          </LinkSection>
          <LinkSection
            title="Передача"
            can="Если риск передаётся, нужна отдельная запись: вид, контрагент, договор и описание. Общий перечень — в разделе «Передача»."
            total={counts.transfers.total}
            mine={counts.transfers.mine}
            vis={vis}
            active={parseTreatments(form.treatment ?? "").includes("transfer")}
          >
            {isNew ? <p className="text-sm text-muted">Доступно после сохранения риска.</p> : <TransferEditor riskId={id ?? ""} focusId={focusTransfer} rows={card?.transfers ?? []} parties={catalogs.data?.counterparties ?? []} contracts={catalogs.data?.contracts ?? []} canCreateParty={Boolean(access.data?.isAdmin || access.data?.allows["act.edit"] || access.data?.allows["act.accept"])} canCreateContract={Boolean(access.data?.isAdmin || access.data?.allows["act.accept"])} onChanged={async () => { await refresh(); }} />}
          </LinkSection>

          {!isNew && (card?.audit.length ?? 0) > 0 ? (
            <Panel>
              <h2 className="text-xl">История</h2>
              <ul className="mt-3 grid gap-2">
                {card?.audit.map((item) => (
                  <li key={item.id} className="text-sm">
                    <span className="text-muted">{formatWhen(item.createdAt)} · {item.actorLabel}</span>
                    <br />
                    {item.summary}
                  </li>
                ))}
              </ul>
            </Panel>
          ) : null}
        </div>
      </div>

      {!isNew ? (
        <Panel className="grid gap-3 p-5">
          <div className="flex flex-wrap items-baseline justify-between gap-2">
            <h2 className="text-xl">Документы принятия</h2>
            <Link to="/acceptances" className="text-sm underline underline-offset-2">Реестр принятия рисков</Link>
          </div>
          <p className="text-sm text-muted">Один документ может покрывать несколько рисков. Форма согласования ниже — другой объект, без номера и файла.</p>
          {(card?.documents ?? []).length === 0 ? <p className="text-sm text-muted">К этому риску отдельные документы не привязаны.</p> : (
            <ul className="grid gap-2 text-sm">
              {(card?.documents ?? []).map((item) => (
                <li key={item.id}>
                  <span className="font-medium">{item.number || item.id} · {item.title}</span>
                  <span className="mt-1 block text-muted">
                    {item.status === "registered" ? "Зарегистрирован" : "Черновик"}
                    {item.decidedOn ? ` · решение ${item.decidedOn}` : ""}
                    {item.registeredOn ? ` · запись в реестре ${item.registeredOn}` : ""}
                    {item.reviewOn ? ` · пересмотр ${item.reviewOn}` : " · пересмотр не указан"}
                    {item.fileUrl ? "" : " · файл не указан"}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      ) : null}

      {!isNew && card?.canViewAcceptance && parseTreatments(form.treatment ?? "").includes("accept") ? (
        <Panel className="grid gap-4 p-5">
          <h2 className="text-xl">Форма согласования риска</h2>
          <AcceptancePanel
            riskId={id ?? ""}
            seed={{
              owner: form.owner ?? "",
              category: form.riskType ?? "",
              source: form.source ?? "",
              reviewOn: form.nextReview ?? "",
              affected: (card?.processes ?? []).map((item) => item.label).join("; "),
              controls: (card?.controls ?? []).map((item) => item.name).join("; "),
            }}
            acceptance={card?.acceptance ?? null}
            acts={card?.acts ?? []}
            onChanged={async () => {
              await refresh();
            }}
          />
        </Panel>
      ) : null}

      {!isNew ? (
        <Panel className="grid gap-4 p-5">
          <h2 className="text-xl">Переоценка СУР</h2>
          <ReassessmentPanel
            riskId={id ?? ""}
            before={form.levelBefore ?? ""}
            after={form.levelAfter ?? ""}
            controls={(card?.controls ?? []).map((item) => ({ id: item.id, name: item.name }))}
            current={card?.reassessment ?? null}
            canEdit={canReassess}
            onChanged={async () => {
              await refresh();
            }}
          />
        </Panel>
      ) : null}
      {!isNew ? (
        <Panel className="grid gap-3 p-5">
          <h2 className="text-xl">Инциденты</h2>
          <ul className="grid gap-2 text-sm">
            {(card?.incidents ?? []).map((item) => (
              <li key={item.id}><Link data-card-navigation="related" to="/incidents" search={{ card: item.id }} className="underline underline-offset-2">{item.name}</Link> · {item.status}{item.happenedOn ? ` · ${item.happenedOn}` : ""}</li>
            ))}
            {(card?.incidents ?? []).length === 0 ? <li className="text-muted">С этим риском инциденты не связаны.</li> : null}
          </ul>
          <Link to="/incidents" className="text-sm underline-offset-2 hover:underline">Реестр инцидентов</Link>
        </Panel>
      ) : null}

      {!isNew && id ? <CoverageChips target={{ entityKind: "risk", entityId: id }} /> : null}

      <Modal open={confirmDelete} onClose={() => setConfirmDelete(false)} title="Убрать риск в архив?">
        <p className="text-sm text-muted">Риск будет перемещён в архив. Восстановить его сможет администратор.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <Button
            variant="secondary"
            onClick={() =>
              run(async () => {
                await archiveRecord({ data: { kind: "risk", id: id ?? "" } });
                setConfirmDelete(false);
                if (closeCard) closeCard();
                else await navigate({ to: "/risks" });
              }, "Риск в архиве")
            }
          >
            В архив
          </Button>
          {access.data?.isAdmin ? (
            <Button
              variant="danger"
              onClick={() =>
                run(async () => {
                  await removeRisk({ data: id ?? "" });
                  setConfirmDelete(false);
                  if (closeCard) closeCard();
                else await navigate({ to: "/risks" });
                }, "Риск удалён")
              }
            >
              Удалить навсегда
            </Button>
          ) : null}
          <Button variant="ghost" onClick={() => setConfirmDelete(false)}>Отмена</Button>
        </div>
      </Modal>
    </div>
  );
}

