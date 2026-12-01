import { useEffect, useRef, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useCardClose } from "@/components/card-navigation";
import { useLeaveGuard } from "@/components/card-draft";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th, recordLinkClass } from "@/components/ui";
import { RoutePanel } from "@/components/route-panel";
import { adoptAcceptanceForm, closeAcceptanceReview, getAccess, getCatalogs, listAcceptanceRegistry, openAcceptanceReview, recordAcceptanceLinkCheck, saveAcceptanceDocument, saveAcceptanceTemplateVersion } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { linkCheckLabel, acceptanceGaps } from "@/lib/registry/route";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/acceptances")({
  validateSearch: (search: Record<string, unknown>): { card?: string } => ({
    card: typeof search.card === "string" ? search.card.slice(0, 80) : undefined,
  }),
  component: () => (
    <Shell>
      <AcceptanceRegistry />
    </Shell>
  ),
});

type FormRow = {
  id: string;
  riskId: string;
  riskName: string;
  compiledOn: string;
  reviewOn: string;
  owner: string;
  initiator: string;
  justification: string;
};

type DocumentRow = {
  id: string;
  number: string;
  version: number;
  title: string;
  origin: string;
  templateTitle: string;
  templateVersion: number;
  fileUrl: string;
  decidedOn: string;
  registeredOn: string;
  reviewOn: string;
  reviewer: string;
  conditions: string;
  registrationStatus: string;
  risks: string;
  riskIds: string[];
  justification: string;
  linkKind?: string;
  linkCheck?: string;
  linkCheckNote?: string;
  validFrom?: string;
  validTo?: string;
  indefinite?: boolean;
  externalState?: string;
  reviewerEmployeeId?: string;
  gaps?: string[];
  directLinks?: { kind: string; targetId: string; label: string }[];
  derivedLinks?: { kind: string; targetId: string; label: string }[];
  signers?: { name: string; authority: string }[];
  riskTerms?: { conditions?: string }[];
};

const blank = () => ({
  id: "",
  title: "",
  number: "",
  version: "1",
  origin: "external",
  fileUrl: "",
  decidedOn: "",
  reviewOn: "",
  reviewer: "",
  conditions: "",
  justification: "",
  riskIds: [] as string[],
  validFrom: "",
  validTo: "",
  indefinite: false,
  reviewerEmployeeId: "",
  externalState: "",
  signerName: "",
  signerAuthority: "",
  signers: [] as { name: string; authority: string }[],
  links: [] as { kind: string; targetId: string }[],
});

const LINK_KINDS = [
  { kind: "process", label: "Процесс" },
  { kind: "subprocess", label: "Подпроцесс" },
  { kind: "tech", label: "Код ТПр" },
  { kind: "it", label: "ИТ-система" },
  { kind: "control", label: "Контроль" },
  { kind: "counterparty", label: "Контрагент" },
  { kind: "contract", label: "Договор" },
];

function linkLabel(kind: string) {
  return LINK_KINDS.find((item) => item.kind === kind)?.label || kind;
}

function linkChoices(catalogs: {
  processes?: { id: string; name: string }[];
  subprocesses?: { id: string; name: string; code?: string }[];
  controls?: { id: string; name: string }[];
  it?: { id: string; name: string }[];
  counterparties?: { id: string; name: string }[];
  contracts?: { id: string; number: string }[];
} | undefined, kind: string, query: string) {
  const source = kind === "process" ? catalogs?.processes?.map((item) => ({ id: item.id, label: item.name }))
    : kind === "subprocess" ? catalogs?.subprocesses?.map((item) => ({ id: item.id, label: item.name }))
    : kind === "tech" ? catalogs?.subprocesses?.filter((item) => item.code).map((item) => ({ id: item.code || "", label: `${item.code} · ${item.name}` }))
    : kind === "it" ? catalogs?.it?.map((item) => ({ id: item.id, label: item.name }))
    : kind === "control" ? catalogs?.controls?.map((item) => ({ id: item.id, label: item.name }))
    : kind === "counterparty" ? catalogs?.counterparties?.map((item) => ({ id: item.id, label: item.name }))
    : kind === "contract" ? catalogs?.contracts?.map((item) => ({ id: item.id, label: item.number }))
    : [];
  const words = query.trim().toLowerCase();
  return (source ?? []).filter((item) => item.id && (!words || `${item.id} ${item.label}`.toLowerCase().includes(words))).slice(0, 8);
}

function horizon(days: number) {
  const date = new Date();
  date.setDate(date.getDate() + days);
  return date.toISOString().slice(0, 10);
}

function due(value: string) {
  return /^\d{4}-\d{2}-\d{2}/.test(value) && value.slice(0, 10) <= horizon(30);
}

export function AcceptanceRegistry({ linkedDocId }: { linkedDocId?: string }) {
  const query = useAuthedQuery(["acceptance-registry"], () => listAcceptanceRegistry());
  const catalogs = useAuthedQuery(["catalogs"], () => getCatalogs());
  const access = useAuthedQuery(["access"], () => getAccess());
  const canRegister = Boolean(access.data?.isAdmin || access.data?.allows["act.accept"]);
  const isAdmin = Boolean(access.data?.isAdmin);
  const refresh = useRefresh();
  const [tab, setTab] = useState<"docs" | "templates" | "review">("docs");
  const [needle, setNeedle] = useState("");
  const [originFilter, setOriginFilter] = useState("");
  const [stateFilter, setStateFilter] = useState("");
  const [draft, setDraft] = useState<ReturnType<typeof blank> | null>(null);
  const [riskQuery, setRiskQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [closingId, setClosingId] = useState("");
  const [resultText, setResultText] = useState("");
  const [decisionRef, setDecisionRef] = useState("");
  const [linkNote, setLinkNote] = useState("");
  const [linkKind, setLinkKind] = useState("process");
  const [linkTarget, setLinkTarget] = useState("");
  const [templateTitle, setTemplateTitle] = useState("Форма принятия риска");
  const [templatePurpose, setTemplatePurpose] = useState("");
  const routeSearch = Route.useSearch({ shouldThrow: false });
  const closeCard = useCardClose();
  const docId = linkedDocId ?? routeSearch?.card;
  const initial = useRef<string | undefined>(undefined);
  const document = query.data?.documents.find((row) => row.id === docId) as DocumentRow | undefined;
  useEffect(() => {
    if (!document || initial.current === document.id) return;
    initial.current = document.id;
    if (canRegister) openDoc(document);
  }, [canRegister, document]);
  const baseline = useRef("");
  useLeaveGuard(Boolean(draft && JSON.stringify(draft) !== baseline.current));
  if (query.isPending) return <PageSkeleton />;
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  const forms = (query.data?.forms ?? []) as FormRow[];
  const documents = (query.data?.documents ?? []) as DocumentRow[];
  const templates = query.data?.templates ?? [];
  const words = needle.trim().toLowerCase();
  const visibleDocs = documents.filter((row) => {
    if (words && !`${row.number} ${row.title} ${row.risks} ${row.reviewer}`.toLowerCase().includes(words)) return false;
    if (originFilter && row.origin !== originFilter) return false;
    if (stateFilter === "draft" || stateFilter === "registered") return row.registrationStatus === stateFilter && row.externalState !== "superseded" && row.externalState !== "cancelled";
    if (stateFilter) return row.externalState === stateFilter;
    return true;
  });
  const visibleForms = forms.filter((row) => !words || `${row.riskName} ${row.owner} ${row.justification}`.toLowerCase().includes(words));
  const reviewDocs = visibleDocs.filter((row) => due(row.reviewOn));
  const reviewForms = visibleForms.filter((row) => due(row.reviewOn));
  const reviews = query.data?.reviews ?? [];
  const riskPool = catalogs.data?.risks ?? [];
  const riskOptions = riskPool.filter((item) => {
    const q = riskQuery.trim().toLowerCase();
    return !q || `${item.id} ${item.name}`.toLowerCase().includes(q);
  }).slice(0, 12);

  function openDoc(row: DocumentRow) {
    const next: ReturnType<typeof blank> = {
      id: row.id,
      title: row.title,
      number: row.number,
      version: String(row.version || 1),
      origin: row.origin === "system" ? "system" : "external",
      fileUrl: row.fileUrl,
      decidedOn: row.decidedOn,
      reviewOn: row.reviewOn,
      reviewer: row.reviewer,
      conditions: row.conditions,
      justification: row.justification || "",
      riskIds: row.riskIds ?? [],
      validFrom: row.validFrom || "",
      validTo: row.validTo || "",
      indefinite: Boolean(row.indefinite),
      reviewerEmployeeId: row.reviewerEmployeeId || "",
      externalState: row.externalState === "superseded" ? "superseded" : (row.externalState || ""),
      signerName: "",
      signerAuthority: "",
      signers: (row.signers ?? []).map((item) => ({ name: item.name, authority: item.authority })),
      links: (row.directLinks ?? []).map((item) => ({ kind: item.kind, targetId: item.targetId })),
    };
    baseline.current = JSON.stringify(next);
    setDraft(next);
    setTab("docs");
  }

  async function save(register: boolean, newVersion = false) {
    if (!draft || busy) return;
    setBusy(true);
    try {
      await saveAcceptanceDocument({
        data: {
          id: draft.id || undefined,
          title: draft.title,
          number: draft.number,
          version: Number(draft.version) || 1,
          origin: draft.origin,
          fileUrl: draft.fileUrl,
          decidedOn: draft.decidedOn,
          reviewOn: draft.reviewOn,
          reviewer: draft.reviewer,
          conditions: draft.conditions,
          justification: draft.justification,
          riskIds: draft.riskIds,
          validFrom: draft.validFrom,
          validTo: draft.indefinite ? "" : draft.validTo,
          indefinite: draft.indefinite,
          reviewerEmployeeId: draft.reviewerEmployeeId,
          externalState: draft.externalState === "superseded" ? "superseded" : draft.externalState,
          signers: newVersion ? undefined : draft.signers,
          links: draft.links,
          register,
          newVersion,
        },
      });
      setDraft(null);
      await refresh();
      toast.success(newVersion ? "Новая версия записана черновиком. Прежние подписи акцептом не стали." : register ? "Документ зарегистрирован. Это не акцепт подписантов." : "Черновик документа записан");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  const opened = draft ? documents.find((row) => row.id === draft.id) : undefined;
  const people = (catalogs.data?.employees ?? []).filter((item) => item.active);
  const draftGaps = draft ? acceptanceGaps({
    title: draft.title,
    number: draft.number,
    decidedOn: draft.decidedOn,
    origin: draft.origin,
    fileUrl: draft.fileUrl,
    riskIds: draft.riskIds,
    reviewerEmployeeId: draft.reviewerEmployeeId,
    reviewOn: draft.reviewOn,
    conditions: draft.conditions,
    indefinite: draft.indefinite,
    validTo: draft.validTo,
    terms: opened?.riskTerms,
  }) : [];
  const registered = opened?.registrationStatus === "registered";

  return (
    <div className="grid gap-6">
      {!linkedDocId ? <>
      <PageHeader
        title="Принятие риска"
        lede="Документ — отдельная запись с номером и версией. Форма на карточке риска сюда не копируется."
        actions={canRegister ? <Button onClick={() => { const next = blank(); baseline.current = JSON.stringify(next); setDraft(next); }}>Добавить документ</Button> : undefined}
      />
      {(tab === "docs" || tab === "review") ? (
      <div className="flex flex-wrap gap-2">
        <input
          value={needle}
          onChange={(event) => setNeedle(event.target.value)}
          placeholder="Номер, название или риск"
          aria-label="Поиск документа принятия"
          className="h-11 max-w-md rounded-sm border border-line-strong bg-surface px-3 text-sm"
        />
        <SelectInput aria-label="Источник документа" value={originFilter} onChange={(event) => setOriginFilter(event.target.value)}>
          <option value="">Все источники</option>
          <option value="external">Вне системы</option>
          <option value="system">В системе</option>
        </SelectInput>
        <SelectInput aria-label="Состояние документа" value={stateFilter} onChange={(event) => setStateFilter(event.target.value)}>
          <option value="">Все состояния</option>
          <option value="draft">Черновик</option>
          <option value="registered">Зарегистрирован</option>
          <option value="expired">Истёк</option>
          <option value="cancelled">Отменён</option>
          <option value="superseded">Заменён версией</option>
        </SelectInput>
      </div>
      ) : null}
      <div className="flex flex-wrap gap-2">
        <Button variant={tab === "docs" ? "primary" : "secondary"} onClick={() => setTab("docs")}>Документы · {documents.length}</Button>
        <Button variant={tab === "templates" ? "primary" : "secondary"} onClick={() => setTab("templates")}>Шаблоны · {templates.length}</Button>
        <Button variant={tab === "review" ? "primary" : "secondary"} onClick={() => setTab("review")}>Пересмотр · {reviewDocs.length + reviewForms.length}</Button>
      </div>
      </> : document && !draft ? <>
        <DocumentTable rows={[document]} empty="Документ недоступен" plain />
        <RoutePanel subjectKind="acceptance" subjectId={document.id} />
      </> : !document ? <p>Документ отсутствует или недоступен.</p> : null}
      {draft ? (
        <Modal wide open title={draft.id ? "Документ принятия" : "Новый документ"} onClose={() => {
          if (JSON.stringify(draft) !== baseline.current && !window.confirm("Есть несохранённые изменения. Закрыть без сохранения?")) return;
          if (linkedDocId && closeCard) closeCard();
          else setDraft(null);
        }}>
        <div className="grid gap-3">
          <h2 className="text-xl">{draft.id ? "Изменение документа" : "Ранее оформленный или новый документ"}</h2>
          <p className="text-sm text-muted">Регистрация фиксирует реквизиты и ссылку. Она не создаёт акцепт от имени людей, которые подписали бумагу, и не продлевает принятие само по себе. Доступность файла по ссылке приложение не проверяет и файл не скачивает.</p>
          {registered ? <p className="text-sm text-muted">Документ уже зарегистрирован. Название, номер, условия, даты и бессрочность меняются только новой версией. Сохранение не продлевает срок принятия.</p> : null}
          {draftGaps.length ? <p className="text-sm">Для регистрации не хватает: {draftGaps.join(", ")}.</p> : null}
          <Field label="Название · обязательно"><TextInput value={draft.title} onChange={(event) => setDraft({ ...draft, title: event.target.value })} /></Field>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Регистрационный номер"><TextInput value={draft.number} onChange={(event) => setDraft({ ...draft, number: event.target.value })} /></Field>
            <Field label="Версия документа"><TextInput type="number" min={1} value={draft.version} onChange={(event) => setDraft({ ...draft, version: event.target.value })} /></Field>
            <Field label="Источник">
              <select className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" value={draft.origin} onChange={(event) => setDraft({ ...draft, origin: event.target.value })}>
                <option value="external">Ранее оформлен вне системы</option>
                <option value="system">В системе по шаблону</option>
              </select>
            </Field>
          </div>
          <p className="text-sm text-muted">{draft.id ? "Версия шаблона, с которой документ уже записан, не подменяется." : "Будет зафиксирована версия шаблона «Форма принятия риска» №1. Позже изменение шаблона этот документ не перепишет."}</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Дата решения на документе"><TextInput type="date" value={draft.decidedOn} onChange={(event) => setDraft({ ...draft, decidedOn: event.target.value })} /></Field>
            <Field label="Дата следующего пересмотра"><TextInput type="date" value={draft.reviewOn} onChange={(event) => setDraft({ ...draft, reviewOn: event.target.value })} /></Field>
            <Field label="Начало действия"><TextInput type="date" value={draft.validFrom} onChange={(event) => setDraft({ ...draft, validFrom: event.target.value })} /></Field>
            <Field label="Окончание действия"><TextInput type="date" value={draft.validTo} disabled={draft.indefinite} onChange={(event) => setDraft({ ...draft, validTo: event.target.value })} /></Field>
          </div>
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={draft.indefinite} onChange={(event) => setDraft({ ...draft, indefinite: event.target.checked, validTo: event.target.checked ? "" : draft.validTo })} />
            Бессрочно. Без этой отметки для регистрации нужна дата окончания.
          </label>
          <Field label="Ссылка на файл" hint="https на файл или UNC-путь к файлу. Папка не принимается. Адрес сам по себе доступ не доказывает.">
            <TextInput value={draft.fileUrl} onChange={(event) => setDraft({ ...draft, fileUrl: event.target.value })} />
          </Field>
          {draft.fileUrl.startsWith("\\\\") ? <p className="text-sm">UNC не открывается ссылкой: {draft.fileUrl}</p> : null}
          {opened?.fileUrl ? <p className="text-sm text-muted">{linkCheckLabel(opened.linkCheck || "")}{opened.linkCheckNote ? ` · ${opened.linkCheckNote}` : ""}</p> : null}
          {canRegister && draft.id && draft.fileUrl ? (
            <div className="grid gap-2">
              <Field label="Чем подтверждён доступ к файлу"><TextArea value={linkNote} onChange={(event) => setLinkNote(event.target.value)} /></Field>
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={busy || linkNote.trim().length < 10} onClick={() => {
                  setBusy(true);
                  void recordAcceptanceLinkCheck({ data: { id: draft.id, result: "verified", note: linkNote } })
                    .then(async () => { await refresh(); toast.success("Доступ отмечен. Подпись файла не проверялась."); })
                    .catch((error) => toast.error(messageOf(error)))
                    .finally(() => setBusy(false));
                }}>Доступ проверен</Button>
                <Button variant="ghost" disabled={busy || linkNote.trim().length < 10} onClick={() => {
                  setBusy(true);
                  void recordAcceptanceLinkCheck({ data: { id: draft.id, result: "unavailable", note: linkNote } })
                    .then(async () => { await refresh(); toast.success("Недоступность записана."); })
                    .catch((error) => toast.error(messageOf(error)))
                    .finally(() => setBusy(false));
                }}>Недоступен</Button>
              </div>
            </div>
          ) : null}
          <Field label="Ответственный за пересмотр из каталога">
            <SelectInput value={draft.reviewerEmployeeId} onChange={(event) => setDraft({ ...draft, reviewerEmployeeId: event.target.value })}>
              <option value="">Не выбран</option>
              {people.map((item) => <option key={item.id} value={item.id}>{item.name}{item.unit ? ` · ${item.unit}` : ""}</option>)}
            </SelectInput>
          </Field>
          <Field label="Подпись в тексте, если сотрудник не из каталога"><TextInput value={draft.reviewer} onChange={(event) => setDraft({ ...draft, reviewer: event.target.value })} /></Field>
          {draft.externalState !== "superseded" ? (
            <Field label="Внешнее состояние">
              <SelectInput value={draft.externalState} onChange={(event) => setDraft({ ...draft, externalState: event.target.value })}>
                <option value="">Не указано</option>
                <option value="active">Действует</option>
                <option value="expired">Истёк</option>
                <option value="cancelled">Отменён</option>
              </SelectInput>
            </Field>
          ) : <p className="text-sm text-muted">Эта версия заменена следующей. Вернуть её в действующие нельзя.</p>}
          <Field label="Условия и границы принятия"><TextArea value={draft.conditions} onChange={(event) => setDraft({ ...draft, conditions: event.target.value })} /></Field>
          <Field label="Основание"><TextArea value={draft.justification} onChange={(event) => setDraft({ ...draft, justification: event.target.value })} /></Field>
          <Field label="Связанные риски">
            <TextInput value={riskQuery} placeholder="Код или название" onChange={(event) => setRiskQuery(event.target.value)} />
            <ul className="mt-2 grid gap-1">
              {[...riskPool.filter((item) => draft.riskIds.includes(item.id) && !riskOptions.some((row) => row.id === item.id)), ...riskOptions].map((item) => (
                <li key={item.id}>
                  <label className="flex min-h-11 items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      checked={draft.riskIds.includes(item.id)}
                      onChange={() => setDraft({
                        ...draft,
                        riskIds: draft.riskIds.includes(item.id) ? draft.riskIds.filter((id) => id !== item.id) : [...draft.riskIds, item.id],
                      })}
                    />
                    <span>{item.id} · {item.name}</span>
                  </label>
                </li>
              ))}
            </ul>
            {draft.riskIds.length > 0 ? <p className="text-xs text-muted">Выбрано рисков: {draft.riskIds.length}. Это один документ, а не копия на каждый риск.</p> : null}
          </Field>
          <Field label="Прямые связи">
            <ul className="grid gap-2">
              {draft.links.map((link, index) => (
                <li key={`${link.kind}-${link.targetId}-${index}`} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{linkLabel(link.kind)} · {link.targetId}</span>
                  <Button variant="ghost" onClick={() => setDraft({ ...draft, links: draft.links.filter((_, item) => item !== index) })}>Убрать</Button>
                </li>
              ))}
            </ul>
            <div className="mt-2 grid gap-2">
              <SelectInput aria-label="Вид связи" value={linkKind} onChange={(event) => { setLinkKind(event.target.value); setLinkTarget(""); }}>
                {LINK_KINDS.map((item) => <option key={item.kind} value={item.kind}>{item.label}</option>)}
              </SelectInput>
              <TextInput aria-label="Поиск объекта связи" value={linkTarget} placeholder="Название или код" onChange={(event) => setLinkTarget(event.target.value)} />
              <ul className="grid max-h-40 overflow-auto">
                {linkChoices(catalogs.data, linkKind, linkTarget).map((item) => (
                  <li key={item.id}>
                    <button type="button" className="flex min-h-11 w-full items-center px-2 text-left text-sm hover:bg-accent-soft" onClick={() => {
                      setLinkTarget("");
                      setDraft({ ...draft, links: [...draft.links, { kind: linkKind, targetId: item.id }] });
                    }}>{item.label}</button>
                  </li>
                ))}
              </ul>
            </div>
            <p className="mt-1 text-xs text-muted">Связь с ИТ делает заключение ИТ обязательным этапом маршрута. Процессы, выведенные из рисков, сюда не записываются.</p>
          </Field>
          {opened?.derivedLinks?.length ? <p className="text-sm text-muted">Из рисков, без отдельной записи: {opened.derivedLinks.map((item) => item.label || item.targetId).join(", ")}</p> : null}
          <Field label="Исторические подписанты">
            <p className="text-xs text-muted">Это запись о людях на бумаге, не акцепт системы. Новая версия эти имена не переносит.</p>
            <ul className="mt-2 grid gap-1">
              {draft.signers.map((item, index) => (
                <li key={`${item.name}-${index}`} className="flex flex-wrap items-center gap-2 text-sm">
                  <span>{item.name}{item.authority ? ` · ${item.authority}` : ""}</span>
                  <Button variant="ghost" onClick={() => setDraft({ ...draft, signers: draft.signers.filter((_, itemIndex) => itemIndex !== index) })}>Убрать</Button>
                </li>
              ))}
            </ul>
            <div className="mt-2 grid gap-2 sm:grid-cols-2">
              <TextInput aria-label="Имя подписанта" value={draft.signerName} placeholder="Имя на документе" onChange={(event) => setDraft({ ...draft, signerName: event.target.value })} />
              <TextInput aria-label="Полномочие подписанта" value={draft.signerAuthority} placeholder="Полномочие" onChange={(event) => setDraft({ ...draft, signerAuthority: event.target.value })} />
            </div>
            <Button variant="secondary" onClick={() => {
              const name = draft.signerName.trim();
              if (!name) return;
              setDraft({ ...draft, signerName: "", signerAuthority: "", signers: [...draft.signers, { name, authority: draft.signerAuthority.trim() }] });
            }}>Добавить подписанта</Button>
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy} onClick={() => void save(false)}>{busy ? "Записываем…" : draft.id ? "Сохранить изменения" : "Сохранить черновик"}</Button>
            <Button variant="secondary" disabled={busy || draftGaps.length > 0} onClick={() => void save(true)}>Зарегистрировать документ</Button>
            {registered && draft.externalState !== "superseded" ? <Button variant="secondary" disabled={busy} onClick={() => void save(false, true)}>Новая версия</Button> : null}
            <Button variant="ghost" disabled={busy} onClick={() => { if (linkedDocId && closeCard) closeCard(); else setDraft(null); }}>Отмена</Button>
          </div>
          {draft.id ? <RoutePanel subjectKind="acceptance" subjectId={draft.id} note="Решение по маршруту не регистрирует документ и не продлевает принятие. Внешние подписи остаются историей, а не акцептом системы." /> : null}
        </div>
        </Modal>
      ) : null}
      {!linkedDocId ? <>
      {tab === "templates" ? (
        <div className="grid gap-3">
          {isAdmin ? (
            <Panel className="grid gap-3">
              <h2 className="text-xl">Новая версия шаблона</h2>
              <p className="text-sm text-muted">Прежняя действующая версия уходит в архив. Уже выданные документы сохраняют свою зафиксированную версию.</p>
              <Field label="Название"><TextInput value={templateTitle} onChange={(event) => setTemplateTitle(event.target.value)} /></Field>
              <Field label="Назначение"><TextArea value={templatePurpose} onChange={(event) => setTemplatePurpose(event.target.value)} /></Field>
              <Button disabled={busy} onClick={() => {
                setBusy(true);
                void saveAcceptanceTemplateVersion({ data: { title: templateTitle, purpose: templatePurpose } })
                  .then(async () => { await refresh(); toast.success("Новая версия шаблона записана. Старые документы не переписаны."); })
                  .catch((error) => toast.error(messageOf(error)))
                  .finally(() => setBusy(false));
              }}>Записать версию</Button>
            </Panel>
          ) : null}
          {templates.length === 0 ? <EmptyState title="Шаблонов нет" body="Действующий шаблон появится после обновления схемы." /> : (
            <TableWrap>
              <thead><tr><Th>Шаблон</Th><Th>Версия</Th><Th>Введён</Th><Th>Состояние</Th></tr></thead>
              <tbody>
                {templates.map((row) => (
                  <tr key={row.id}>
                    <Td>
                      <span className="font-medium">{row.title}</span>
                      <span className="mt-1 block text-xs text-muted">{row.purpose}</span>
                    </Td>
                    <Td>№{row.version}</Td>
                    <Td>{row.introducedOn || "—"}</Td>
                    <Td>{row.status === "active" ? "Действует" : row.status === "archived" ? "Архив" : "Черновик"}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </div>
      ) : null}
      {tab === "docs" ? <DocumentTable rows={visibleDocs} empty="Отдельных документов нет" /> : null}
      {tab === "review" ? (
        <>
          <DocumentTable rows={reviewDocs} empty="Нет документов с близким пересмотром" />
          <Panel className="grid gap-3">
            <h2 className="text-xl">Задачи пересмотра</h2>
            <p className="text-sm text-muted">Закрытие требует итог и ссылку на решение. Отметка «выполнено» срок принятия не продлевает.</p>
            {reviews.length === 0 ? <p className="text-sm text-muted">Задач ещё нет. Назначьте пересмотр у документа со сроком.</p> : null}
            <ul className="grid gap-3">
              {reviews.map((task) => {
                const doc = documents.find((row) => row.id === task.documentId);
                return (
                  <li key={task.id} className="grid gap-2 border-t border-line pt-3 text-sm">
                    <span className="font-medium">{doc ? `${doc.number || "без номера"} · ${doc.title}` : task.documentId}</span>
                    <span className="text-muted">{task.status === "open" ? "Открыта" : "Закрыта"}{task.dueOn ? ` · срок ${task.dueOn}` : ""}{task.decisionRef ? ` · ${task.decisionRef}` : ""}</span>
                    {task.result ? <span>{task.result}</span> : null}
                    {canRegister && task.status === "open" && closingId !== task.id ? (
                      <Button variant="secondary" onClick={() => { setClosingId(task.id); setResultText(""); setDecisionRef(""); }}>Зафиксировать итог</Button>
                    ) : null}
                    {closingId === task.id ? (
                      <div className="grid gap-2">
                        <TextArea aria-label="Итог пересмотра" value={resultText} placeholder="Что решили по существу" onChange={(event) => setResultText(event.target.value)} />
                        <TextInput aria-label="Ссылка на решение" value={decisionRef} placeholder="Номер документа или https-адрес" onChange={(event) => setDecisionRef(event.target.value)} />
                        <div className="flex flex-wrap gap-2">
                          <Button disabled={busy} onClick={() => {
                            setBusy(true);
                            void closeAcceptanceReview({ data: { id: task.id, result: resultText, decisionRef } })
                              .then(async () => { setClosingId(""); await refresh(); toast.success("Задача закрыта. Срок принятия не продлён."); })
                              .catch((error) => toast.error(messageOf(error)))
                              .finally(() => setBusy(false));
                          }}>Закрыть задачу</Button>
                          <Button variant="ghost" onClick={() => setClosingId("")}>Отмена</Button>
                        </div>
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {canRegister ? (
              <div className="flex flex-wrap gap-2">
                {reviewDocs.filter((row) => !reviews.some((task) => task.documentId === row.id && task.status === "open")).map((row) => (
                  <Button key={row.id} variant="secondary" disabled={busy} onClick={() => {
                    setBusy(true);
                    void openAcceptanceReview({ data: row.id })
                      .then(async () => { await refresh(); toast.success("Пересмотр назначен"); })
                      .catch((error) => toast.error(messageOf(error)))
                      .finally(() => setBusy(false));
                  }}>Назначить пересмотр · {row.number || row.title}</Button>
                ))}
              </div>
            ) : null}
          </Panel>
        </>
      ) : null}
      {tab !== "templates" ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">Формы на карточках рисков</h2>
          <p className="text-sm text-muted">Это не документы реестра: у них нет номера, файла и версии шаблона. Перенос создаёт черновик и не копирует подписи формы как акцепт.</p>
          { (tab === "review" ? reviewForms : visibleForms).length === 0 ? <p className="text-sm text-muted">Таких форм нет.</p> : (
            <TableWrap>
              <thead><tr><Th>Риск</Th><Th>Владелец</Th><Th>Дата на форме</Th><Th>Пересмотр</Th><Th></Th></tr></thead>
              <tbody>
                {(tab === "review" ? reviewForms : visibleForms).map((row) => (
                  <tr key={row.id}>
                    <Td><Link data-card-navigation="related" to="/risks/$id" params={{ id: row.riskId }} className="underline underline-offset-2">{row.riskName || row.riskId}</Link></Td>
                    <Td>{row.owner || row.initiator || "—"}</Td>
                    <Td>{row.compiledOn || "—"}</Td>
                    <Td>{row.reviewOn || "не указан"}</Td>
                    <Td>{canRegister ? <Button variant="secondary" disabled={busy} onClick={() => {
                      setBusy(true);
                      void adoptAcceptanceForm({ data: row.id })
                        .then(async () => { await refresh(); toast.success("Форма перенесена черновиком. Подписи не стали акцептом."); })
                        .catch((error) => toast.error(messageOf(error)))
                        .finally(() => setBusy(false));
                    }}>В реестр</Button> : "—"}</Td>
                  </tr>
                ))}
              </tbody>
            </TableWrap>
          )}
        </Panel>
      ) : null}
      </> : null}
    </div>
  );
}

function documentState(row: DocumentRow) {
  if (row.externalState === "superseded") return "Заменён новой версией";
  if (row.externalState === "cancelled") return "Отменён";
  if (row.externalState === "expired") return "Истёк";
  if (row.registrationStatus === "registered") return "Зарегистрирован";
  return "Черновик";
}

function FileCell({ row }: { row: DocumentRow }) {
  if (!row.fileUrl) return <>Файл не указан</>;
  const unc = row.linkKind === "unc" || row.fileUrl.startsWith("\\\\");
  return (
    <span>
      {unc ? row.fileUrl : <a href={row.fileUrl} className="underline underline-offset-2">Ссылка</a>}
      <span className="mt-1 block text-xs text-muted">{linkCheckLabel(row.linkCheck || "")}</span>
    </span>
  );
}

function DocumentTable({ rows, empty, plain }: { rows: DocumentRow[]; empty: string; plain?: boolean }) {
  if (rows.length === 0) return <EmptyState title={empty} body="Черновик можно сохранить без файла. Регистрация требует номер, дату решения, ответственного из каталога, условия и срок либо отметку «бессрочно»." />;
  return (
    <TableWrap>
      <thead><tr><Th>Документ</Th><Th>Риски</Th><Th>Решение</Th><Th>Регистрация</Th><Th>Пересмотр</Th><Th>Файл</Th></tr></thead>
      <tbody>
        {rows.map((row) => (
          <tr key={row.id}>
            <Td>
              {plain ? <span className="font-medium">{row.title}</span> : <Link data-card-navigation="related" to="/acceptances" search={{ card: row.id }} className={recordLinkClass}>{row.number || "без номера"} · {row.title}</Link>}
              <span className="mt-1 block text-xs text-muted">{row.origin === "external" ? "Вне системы" : "В системе"} · шаблон «{row.templateTitle || "Форма принятия риска"}» №{row.templateVersion || 1} · {documentState(row)}</span>
              {row.gaps?.length ? <span className="mt-1 block text-xs">Пробелы: {row.gaps.join(", ")}</span> : null}
            </Td>
            <Td>{row.risks || "не связаны"}</Td>
            <Td>{row.decidedOn || "—"}{row.validTo ? ` · до ${row.validTo}` : row.indefinite ? " · бессрочно" : ""}</Td>
            <Td>{row.registeredOn || "ещё не зарегистрирован"}</Td>
            <Td>{row.reviewOn || "не указан"}{row.reviewer ? ` · ${row.reviewer}` : ""}</Td>
            <Td><FileCell row={row} /></Td>
          </tr>
        ))}
      </tbody>
    </TableWrap>
  );
}
