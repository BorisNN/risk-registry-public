import { useState, type FormEvent } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button, ErrorNote, Field, Panel, SelectInput, TextArea, TextInput } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getAccess } from "@/lib/registry/api";
import { formatWhen, messageOf } from "@/lib/registry/format";
import { getFrameworkMeasures } from "@/lib/registry/framework/api";
import { getCoverage, saveCoverage } from "@/lib/registry/framework/coverage-api";
import { COVERAGE_REVIEW, COVERAGE_STATUSES, requiresEvidence, type CoverageInput, type CoverageReview, type CoverageRow, type CoverageStatus, type CoverageTarget } from "@/lib/registry/framework/coverage";
import { FRAMEWORKS, measureReference } from "@/lib/registry/framework/catalog";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const TONES: Record<CoverageStatus, string> = {
  covered: "bg-emerald-100 text-emerald-900", partial: "bg-amber-100 text-amber-900",
  planned: "bg-sky-100 text-sky-900", "n/a": "bg-slate-100 text-slate-700",
};

const CARD_EXAMPLES = {
  process: { framework: "ISO_22301", clause: "8.2", purpose: "анализ влияния на деятельность (BIA)" },
  risk: { framework: "ISO_31000", clause: "6.5", purpose: "обработка риска" },
  control: { framework: "COSO_IC", clause: "16", purpose: "оценка работы внутреннего контроля" },
} as const;

export function CoverageBadge({ status, label, title, review }: { status: CoverageStatus; label?: string; title?: string; review?: CoverageReview | null }) {
  const state = review ? COVERAGE_REVIEW[review] : COVERAGE_STATUSES[status];
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${TONES[review ? "partial" : status]}`}
    title={review ? state + (title ? ` · ${title}` : "") : title} aria-label={label ? `${label} · ${state}` : undefined}>
    {label ?? state}
  </span>;
}

export function CoverageChips({ target }: { target: CoverageTarget }) {
  const access = useAuthedQuery(["access"], () => getAccess());
  const userId = useCurrentUserState().user?.id;
  if (!userId || !(access.data?.isAdmin || access.data?.allows["view.framework"])) return null;
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.framework"]);
  return <CoverageBlock key={`${userId}:${target.entityKind}:${target.entityId}`} userId={userId} target={target} canEdit={canEdit} />;
}

function CoverageBlock({ userId, target, canEdit }: { userId: string; target: CoverageTarget; canEdit: boolean }) {
  const rows = useAuthedQuery(["coverage", userId, target], () => getCoverage({ data: target }));
  const refresh = useRefresh();
  const [draft, setDraft] = useState<CoverageRow | "new" | null>(null);
  const [removing, setRemoving] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const data = rows.data ?? [];
  const example = target.entityKind === "process" || target.entityKind === "risk" || target.entityKind === "control"
    ? CARD_EXAMPLES[target.entityKind] : null;

  async function remove(id: number) {
    setBusy(true);
    try {
      await saveCoverage({ data: { action: "remove", input: { ...target, id } } });
      await refresh();
      setRemoving(null);
      toast.success("Связь удалена");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <Panel>
    <details>
      <summary className="cursor-pointer font-medium">
        Покрытие стандартов
        <span className="ml-2 inline-flex flex-wrap items-center gap-1">
          {data.slice(0, 3).map(row => <CoverageBadge key={row.id} status={row.status} review={row.review}
            label={measureReference(row.frameworkCode, row.clauseCode)}
            title={`${row.measureTitle} · ${COVERAGE_STATUSES[row.status]}${row.evidenceText ? " · " + row.evidenceText.slice(0, 140) : ""}`} />)}
          {data.length > 3 ? <span className="text-xs text-muted">+{data.length - 3}</span> : null}
        </span>
      </summary>
      <div className="mt-3 grid gap-3">
        {rows.isPending ? <p role="status" className="text-sm text-muted">Загружаем покрытие</p> : null}
        {rows.isError ? <ErrorNote message={messageOf(rows.error)} onRetry={() => rows.refetch()} /> : null}
        {rows.data?.length === 0 ? <div className="grid gap-1 text-sm text-muted">
          <p>{canEdit ? "К карточке пока не привязаны меры. Выберите меру и укажите, как она покрыта." : "Для этой карточки пока нет доступных мер покрытия."}</p>
          {canEdit && example ? <p>
            Например, <Link to="/frameworks" search={{ document: example.framework, clause: example.clause }}
              className="underline underline-offset-2">{measureReference(example.framework, example.clause)}</Link> — {example.purpose}.
          </p> : null}
        </div> : null}
        {data.map(row => <article key={row.id} className="grid gap-2 rounded-lg border border-line p-3 text-sm">
          <p className="font-medium">{row.measureTitle} · {row.measureActive ?
            <Link to="/frameworks" search={{ document: row.frameworkCode, clause: row.clauseCode }} className="underline underline-offset-2">
              {measureReference(row.frameworkCode, row.clauseCode)}
            </Link> : measureReference(row.frameworkCode, row.clauseCode)}</p>
          <div><CoverageBadge status={row.status} review={row.review} />{row.measureActive ? null : <span className="ml-2 text-muted">Мера неактивна</span>}</div>
          {row.evidenceText ? <p className="whitespace-pre-wrap break-words">{row.evidenceText}</p> : null}
          {row.evidenceRefs.length ? <ul className="grid gap-1">{row.evidenceRefs.map((url, index) =>
            <li key={url}><a href={url} target="_blank" rel="noreferrer" className="underline" title={url}>Подтверждение {index + 1}</a></li>
          )}</ul> : null}
          <p className="text-xs text-muted">
            {row.assessedLabel ? `${row.assessedLabel} · ` : ""}{formatWhen(row.assessedAt)}
            {row.nextReviewOn ? ` · Пересмотр ${row.nextReviewOn.split("-").reverse().join(".")}` : ""}
          </p>
          {canEdit ? <div className="flex flex-wrap gap-2">
            <Button type="button" variant="ghost" disabled={busy} onClick={() => { setDraft(row); setRemoving(null); }}>Изменить покрытие</Button>
            {removing === row.id ? <>
              <Button type="button" variant="danger" disabled={busy} onClick={() => void remove(row.id)}>Подтвердить удаление</Button>
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setRemoving(null)}>Отмена</Button>
            </> : <Button type="button" variant="ghost" disabled={busy} onClick={() => { setRemoving(row.id); setDraft(null); }}>Отвязать</Button>}
          </div> : null}
        </article>)}
        {canEdit && !draft ? <Button type="button" variant="secondary" disabled={busy} onClick={() => { setDraft("new"); setRemoving(null); }}>Привязать меру</Button> : null}
        {canEdit && draft ? <CoverageEditor key={draft === "new" ? "new" : draft.id} target={target} row={draft === "new" ? undefined : draft}
          linked={data.map(row => row.measureId)} onClose={() => setDraft(null)} /> : null}
      </div>
    </details>
  </Panel>;
}

function CoverageEditor({ target, row, linked, onClose }: { target: CoverageTarget; row?: CoverageRow; linked: number[]; onClose: () => void }) {
  const userId = useCurrentUserState().user?.id;
  const measures = useAuthedQuery(["framework-measures", userId], () => getFrameworkMeasures());
  const refresh = useRefresh();
  const [measureId, setMeasureId] = useState(row?.measureId ?? 0);
  const [status, setStatus] = useState<CoverageStatus>(row?.status ?? "planned");
  const [evidenceText, setEvidenceText] = useState(row?.evidenceText ?? "");
  const [refs, setRefs] = useState(row?.evidenceRefs.join("\n") ?? "");
  const [nextReviewOn, setNextReviewOn] = useState(row?.nextReviewOn ?? "");
  const [busy, setBusy] = useState(false);
  const missingEvidence = requiresEvidence(status) && !evidenceText.trim() && !refs.trim();
  const available = (measures.data ?? []).filter(measure => measure.active && !linked.includes(measure.id));

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    const input: CoverageInput = {
      ...target, measureId, status, evidenceText, evidenceRefs: refs.split(/\r?\n/).map(line => line.trim()).filter(Boolean),
      nextReviewOn: nextReviewOn || null,
    };
    try {
      await saveCoverage({ data: row ? { action: "update", input: { ...input, id: row.id } } : { action: "add", input } });
      await refresh();
      onClose();
      toast.success("Покрытие сохранено");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <form onSubmit={submit} className="grid gap-3 rounded-lg border border-line p-3">
    {row ? <p className="text-sm font-medium">{row.measureTitle}</p> : <Field label="Мера">
      <SelectInput value={measureId || ""} required onChange={event => setMeasureId(Number(event.target.value))}>
        <option value="">{measures.isPending ? "Загружаем меры" : "Выберите меру"}</option>
        {available.map(measure => <option key={measure.id} value={measure.id}>{FRAMEWORKS[measure.frameworkCode].title} · {measure.clauseCode} · {measure.title}</option>)}
      </SelectInput>
    </Field>}
    {!row && measures.isError ? <ErrorNote message={messageOf(measures.error)} onRetry={() => measures.refetch()} /> : null}
    <Field label="Статус"><SelectInput value={status} onChange={event => setStatus(event.target.value as CoverageStatus)}>
      {Object.entries(COVERAGE_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
    </SelectInput></Field>
    {requiresEvidence(status) ? <p className="text-sm text-muted">Добавьте описание или ссылку, чтобы подтвердить покрытие.</p> : null}
    <Field label="Подтверждение" hint="Укажите документ, контроль или результат проверки, на котором основан статус."><TextArea value={evidenceText} maxLength={4000} onChange={event => setEvidenceText(event.target.value)} /></Field>
    <Field label="Ссылки" hint="До 10 ссылок, по одной на строку."><TextArea value={refs} maxLength={10009} onChange={event => setRefs(event.target.value)} /></Field>
    <Field label="Дата пересмотра" hint="Укажите, когда нужно проверить статус снова."><TextInput type="date" value={nextReviewOn} onChange={event => setNextReviewOn(event.target.value)} /></Field>
    <div className="flex gap-2">
      <Button type="submit" disabled={busy || !measureId || missingEvidence}>{busy ? "Сохраняем…" : "Сохранить покрытие"}</Button>
      <Button type="button" variant="ghost" disabled={busy} onClick={onClose}>Отмена</Button>
    </div>
  </form>;
}
