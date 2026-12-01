import { useLeaveGuard } from "@/components/card-draft";
import { CoverageChips } from "@/components/coverage-chips";
import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { OnChoices } from "@/components/on-infra-fields";
import { RoutePanel } from "@/components/route-panel";
import { NumberField, RecordForm, WorkflowActions, useResilienceEditor, type Action } from "@/components/resilience-form";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { resilienceAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { changeBia, getBia, putBia } from "@/lib/registry/on/resilience-api";
import { biaGate } from "@/lib/registry/bia-gate";
import { canViewBiaDependency, CRITICALITY, STATUS, type BiaInput, type BiaRow, type Dependency } from "@/lib/registry/on/resilience";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/bia")({
  validateSearch: (search: Record<string, unknown>): { process?: string; id?: number } => ({ id: Number(search.id) || undefined, process: typeof search.process === "string" ? search.process.slice(0, 80) : undefined }),
  component: () => <Shell><Bia /></Shell>,
});

type Data = Awaited<ReturnType<typeof getBia>>;
type Rights = ReturnType<typeof resilienceAccess>;
const REMOVE = { key: "delete", label: "Удалить черновик", confirm: "Удалить черновик оценки?" };

export function Bia({ linkedProcess, linkedVersion }: { linkedProcess?: string; linkedVersion?: number }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = resilienceAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const query = useAuthedQuery(["bia", userId], () => getBia(), rights.view);
  const routeSearch = Route.useSearch({ shouldThrow: false });
  const process = linkedProcess ?? routeSearch?.process;
  const [picked, setEditor] = useState<BiaInput | null | undefined>(undefined);
  const version = linkedVersion ?? routeSearch?.id;
  const versionRow = query.data?.rows.find(row => row.id === version);
  const editor = picked === undefined ? versionRow : picked;
  const data = query.data;
  const selected = data?.processes.find(p => p.id === process);
  const rows = data?.rows.filter(row => !process || row.processId === process) ?? [];
  const newChoices = data?.processes.filter(item => item.code && (!process || item.id === process) &&
    !data.rows.some(row => row.processId === item.id && row.status !== "approved")) ?? [];
  const gate = data ? biaGate({
    canAuthor: rights.author,
    selectedId: process,
    processes: data.processes.map((item) => ({ id: item.id, name: item.name, code: item.code ?? "" })),
    rows: data.rows,
  }) : null;

  const banner = gate?.banner;
  const draft = banner?.draftId === undefined ? undefined : rows.find(row => row.id === banner.draftId);
  const openDraft = draft ? <Button variant="secondary" onClick={() => setEditor(draft)}>Открыть незавершённую оценку</Button> : null;

  const reopenVersion = versionRow && !editor
    ? <Button variant="secondary" onClick={() => setEditor(undefined)}>Открыть оценку</Button> : null;

  return <div className="grid gap-5">
    {!(linkedVersion || (linkedProcess && editor)) ? <>
    <PageHeader kicker="Операционная надёжность" title="Оценка влияния на бизнес (BIA)"
      lede={selected?.name ?? "Определите критичность процессов, сроки восстановления и зависимости."}
      actions={<>
        {process && !linkedProcess ? <Link to="/bia" className="self-center text-sm underline underline-offset-2">Все оценки</Link> : null}
        {rights.author && data && newChoices.length ? <Button onClick={() => setEditor({
          processId: newChoices.length === 1 ? newChoices[0].id : "", criticality: "med", dependencies: [], mtpd: 60, rto: 30,
          rpo: 0, degradationPct: 0, notes: "", assessedOn: data.today,
        })}>Создать оценку</Button> : null}
      </>} />
    {reopenVersion}
    {query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data && !rows.length && gate?.banner ? <EmptyState
      title={gate.banner.title}
      body={gate.banner.body}
      action={gate.banner.processId && gate.banner.code !== "open-draft" ? <Link data-card-navigation="related" to="/processes/$id" params={{ id: gate.banner.processId }} className="text-sm underline underline-offset-2">Открыть процесс{gate.banner.processName ? ` «${gate.banner.processName}»` : ""}</Link> : undefined}
    /> : null}
    {data && !rows.length && !gate?.banner ? <EmptyState title="Оценок пока нет" body="Создайте оценку для процесса, у которого назначен код технологического процесса." /> : null}
    {rows.length && banner ? <div className="grid justify-items-start gap-2">
      <p className="text-sm">{banner.title}. {banner.body} {!openDraft && banner.processId ? <Link data-card-navigation="related" to="/processes/$id" params={{ id: banner.processId }} className="underline underline-offset-2">Открыть процесс</Link> : null}</p>
      {openDraft}
    </div> : null}
    {rows.length && gate && !gate.banner && gate.foreignMissing.length ? <p className="text-sm text-muted">У других процессов нет кода технологического процесса: {gate.foreignMissing.map((item) => item.name).join(", ")}. Этот список выбранную оценку не блокирует.</p> : null}
    {rows.length ? <TableWrap><thead><tr><Th>Процесс</Th><Th>Версия</Th><Th>Критичность</Th><Th>ЦВВ</Th><Th>Статус</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.id}><Td>
        <button className="text-left underline underline-offset-2" type="button" onClick={() => setEditor(row)}>{row.processName}</button>
        <span className="block text-xs text-muted">{row.code}</span>
      </Td><Td>{row.version}</Td><Td>{CRITICALITY[row.criticality]}</Td><Td>{row.rto} мин</Td><Td>{STATUS[row.status]}</Td></tr>)}</tbody>
    </TableWrap> : null}
    </> : query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} /> : !editor ? reopenVersion ?? <p>Оценка отсутствует или недоступна.</p> : null}
    {linkedProcess && editor ? <Button variant="ghost" className="justify-self-start" onClick={() => setEditor(null)}>К оценкам процесса</Button> : null}
    {editor && data ? <BiaEditor initial={editor} data={data} rights={rights} choices={newChoices} close={() => setEditor(null)} /> : null}
  </div>;
}

function BiaEditor({ initial, data, rights, choices, close }: {
  initial: BiaInput; data: Data; rights: Rights; choices: Data["processes"]; close: () => void;
}) {
  const [row, setRow] = useState(initial);
  useLeaveGuard(row !== initial && JSON.stringify(row) !== JSON.stringify(initial));
  const existing: BiaRow | undefined = data.rows.find(item => item.id === initial.id);
  const { busy, error, run } = useResilienceEditor(close);
  const editable = rights.author && (!existing || (existing.authorId === data.actorId && ["draft", "challenge"].includes(existing.status)));
  const actions: Action[] = [];
  if (existing && editable) actions.push({ key: "submit", label: "Передать в СУРиВК" }, REMOVE);
  if (existing?.status === "pending_sur") {
    if (rights.author && existing.authorId === data.actorId) actions.push({ key: "withdraw", label: "Отозвать" });
    if (rights.challenge) actions.push({ key: "review", label: ["high", "critical"].includes(existing.criticality) ? "Передать ЕИО" : "Согласовать" }, { key: "challenge", label: "Вернуть на доработку" });
  }
  if (existing && rights.challenge && ["draft", "challenge"].includes(existing.status) &&
      data.processes.some(process => process.id === existing.processId && process.reporter !== existing.authorId)) actions.push(REMOVE);
  if (existing?.status === "pending_eio" && rights.approveBia) actions.push({ key: "approve", label: "Утвердить" }, { key: "challenge", label: "Вернуть на доработку" });
  function patch<K extends keyof BiaInput>(key: K, value: BiaInput[K]) { setRow({ ...row, [key]: value }); }
  return <Modal inlineCard open onClose={() => { if (!busy) close(); }} wide title={existing ? `BIA · версия ${existing.version}` : "Новая оценка BIA"}>
    {existing ? <p className="mb-3 text-sm text-muted">{STATUS[existing.status]} · Автор {existing.author}{existing.comment ? ` · ${existing.comment}` : ""}</p> : null}
    {existing?.approvedAt ? <p className="mb-3 text-sm text-muted">Утвердил {existing.approvedBy} · {existing.approvedAt.slice(0, 10)}</p> : null}
    {existing ? <Link data-card-navigation="related" to="/processes/$id" params={{ id: existing.processId }} className="mb-3 inline-block text-sm underline underline-offset-2">Открыть процесс</Link> : null}
    {existing && !rights.owner ? <CoverageChips target={{ entityKind: "bia", entityId: String(existing.id) }} /> : null}
    <RecordForm busy={busy} error={error} editable={editable} save={() => void run(() => putBia({ data: {
      ...row, dependencies: row.dependencies.filter(dependency => canViewBiaDependency(data.dependencyAccess, dependency.kind)),
    } }))}>
      <Field label="Процесс"><SelectInput required disabled={!!existing} value={row.processId} onChange={e => patch("processId", e.target.value)}>
        <option value="">Выберите процесс</option>
        {(existing ? [{ id: existing.processId, name: existing.processName, code: existing.code }] : choices)
          .map(item => <option key={item.id} value={item.id}>{item.name} · {item.code}</option>)}
      </SelectInput></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Критичность"><SelectInput value={row.criticality} onChange={e => patch("criticality", e.target.value as BiaInput["criticality"])}>
          {Object.entries(CRITICALITY).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectInput></Field>
        <Field label="Дата оценки"><TextInput type="date" max={data.today} required value={row.assessedOn} onChange={e => patch("assessedOn", e.target.value)} /></Field>
        <NumberField label="Допустимый период нарушения (MTPD), мин" value={row.mtpd} change={n => patch("mtpd", n)} min={1} />
        <NumberField label="Целевое время восстановления (ЦВВ), мин" value={row.rto} change={n => patch("rto", n)} min={1} max={row.mtpd} />
        <NumberField label="Целевая точка восстановления данных (ЦТВД), мин" value={row.rpo} change={n => patch("rpo", n)} />
        <NumberField label="Максимальная доля деградации, %" value={row.degradationPct} change={n => patch("degradationPct", n)} max={100} step={0.0001} />
      </div>
      {([["upstream", "Входящие зависимости"], ["downstream", "Зависящие процессы"], ["asset", "ИТ-системы"]] as const).map(([kind, title]) => {
        if (!canViewBiaDependency(data.dependencyAccess, kind)) return null;
        const ids = row.dependencies.filter(dep => dep.kind === kind).map(dep => dep.id);
        const values = (kind === "asset" ? data.assets : data.dependencies).filter(item => item.id !== row.processId);
        const missing = ids.filter(id => !values.some(item => item.id === id));
        return <OnChoices key={kind} title={title} value={ids}
          options={[...values.map(item => ({ key: item.id, label: item.name })), ...missing.map(id => ({ key: id, label: id }))]}
          change={next => patch("dependencies", [...row.dependencies.filter(dep => dep.kind !== kind), ...next.map(id => ({ kind, id } satisfies Dependency))])} />;
      })}
      <Field label="Примечание"><TextArea maxLength={4000} value={row.notes} onChange={e => patch("notes", e.target.value)} /></Field>
    </RecordForm>
    {existing ? <WorkflowActions id={existing.id} busy={busy} actions={row === initial ? actions : []} change={input => void run(() => changeBia({ data: input }))} /> : null}
    {existing ? <RoutePanel subjectKind="bia" subjectId={String(existing.id)} note="Передача в СУР, согласование и утверждение BIA остаются кнопками этой карточки. Маршрут их не заменяет и статус оценки не меняет." /> : null}
  </Modal>;
}
