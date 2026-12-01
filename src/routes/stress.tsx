import { useLeaveGuard } from "@/components/card-draft";
import { useState } from "react";
import { toast } from "sonner";
import { Link, createFileRoute } from "@tanstack/react-router";
import { OnChoices } from "@/components/on-infra-fields";
import { RoutePanel } from "@/components/route-panel";
import { RecordForm, WorkflowActions, useResilienceEditor } from "@/components/resilience-form";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { onAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import { getStress, getStressExport, getStressProtocolPdf, putStress, putStressFinding, putStressProtocol, putStressRun } from "@/lib/registry/reporting/api";
import { SCENARIO_TYPES, type StressInput } from "@/lib/registry/reporting/stress-model";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/stress")({
  validateSearch: (search: Record<string, unknown>): { card?: number; run?: number } => ({
    card: Number(search.card) || undefined, run: Number(search.run) || undefined,
  }),
  component: () => <Shell><Stress /></Shell> });
type Data = Awaited<ReturnType<typeof getStress>>;

const blank: StressInput = { title: "", type: "ops", assumptions: "", processIds: [], codes: [], result: "", breach: null, date: "", complete: false, threat: "", severity: "", methodNote: "", successCriteria: "" };

export function Stress({ linkedScenario, linkedRun }: { linkedScenario?: number; linkedRun?: number }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = useAuthedQuery(["access"], () => getAccess());
  const rights = onAccess(access.data);
  const query = useAuthedQuery(["stress", userId], () => getStress(), rights.read);
  const [picked, setEditor] = useState<StressInput | null | undefined>(undefined);
  const routeSearch = Route.useSearch({ shouldThrow: false });
  const run = linkedRun ?? routeSearch?.run;
  const scenario = linkedScenario ?? routeSearch?.card ?? query.data?.runs.find((item) => item.id === run)?.scenarioId;
  const editor = picked === undefined ? query.data?.rows.find((row) => row.id === scenario) : picked;
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const data = query.data;
  async function download() {
    setBusy(true);
    setError("");
    try {
      const file = await getStressExport();
      downloadBase64(file.filename, file.contentBase64, file.mime);
    } catch (failure) { setError(messageOf(failure)); }
    finally { setBusy(false); }
  }
  return <div className="grid gap-5">
    {!linkedScenario && !linkedRun ? <>
    <PageHeader kicker="Управление рисками" title="Стресс-сценарии"
      lede="Сценарий хранится отдельно от прогонов. Нет действующего лимита — «Сравнение не выполнено», не «В пределах»."
      actions={<>
        {rights.write && data ? <Button onClick={() => setEditor(blank)}>Создать сценарий</Button> : null}
        {data?.rows.length ? <Button variant="secondary" disabled={busy} onClick={() => void download()}>{busy ? "Готовим…" : "Скачать отчёт XLSX"}</Button> : null}
      </>} />
    {rights.read && query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {error ? <ErrorNote message={error} /> : null}
    {data?.rows.length === 0 ? <EmptyState title="Сценариев пока нет" body="Здесь появятся сценарии и результаты оценки." /> : null}
    {data?.rows.length ? <TableWrap><thead><tr><Th>Сценарий</Th><Th>Тип</Th><Th>Дата проведения</Th><Th>Статус</Th><Th>Риск-аппетит</Th></tr></thead>
      <tbody>{data.rows.map(row => <tr key={row.id}>
        <Td><button className="text-left underline underline-offset-2" type="button" onClick={() => setEditor(row)}>{row.title}</button></Td>
        <Td>{SCENARIO_TYPES[row.type]}</Td><Td>{row.date || "—"}</Td><Td>{row.complete ? (row.protocolApproved ? "Протокол утверждён" : "Карточка заполнена, протокол не утверждён") : "Черновик"}</Td>
        <Td>{!row.hasAppetiteVersion || row.breach === null ? "Сравнение не выполнено" : row.breach ? "Лимит нарушен" : "В пределах лимита"}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    </> : query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} /> : !editor ? data?.rows.some((row) => row.id === scenario)
      ? <Button variant="secondary" onClick={() => setEditor(undefined)}>Открыть сценарий</Button>
      : <p>Сценарий отсутствует или недоступен.</p> : null}
    {editor && data ? <StressEditor initial={editor} data={data} editable={rights.write}
      archive={Boolean(access.data?.isAdmin || access.data?.allows["act.archive"])} close={() => setEditor(null)} /> : null}
  </div>;
}

function RunSection({ scenarioId, scenarioTitle, data, editable }: { scenarioId: number; scenarioTitle: string; data: Data; editable: boolean }) {
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [draft, setDraft] = useState({ conductedOn: "", kind: "expert", perimeter: "", downtime: "", recovery: "", lossNote: "", methodNote: "", uncertainty: "", result: "", breach: "", exerciseLineId: "" });
  const [picked, setPicked] = useState<number | null>(null);
  const runs = (data.runs ?? []).filter((item) => item.scenarioId === scenarioId);
  const protocols = data.protocols ?? [];
  const selected = runs.find((item) => item.id === picked) ?? runs[runs.length - 1];
  async function run(action: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await refresh();
      toast.success(ok);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return <section className="mt-4 grid gap-3 border-t border-line pt-4">
    <h3 className="text-lg">Прогоны и протоколы</h3>
    <p className="text-sm text-muted">Новый прогон не перезаписывает старый. Сравнение с лимитом считает сервер: если на дату прогона нет действующего лимита, будет «Сравнение не выполнено», а не «В пределах». Отметка «карточка заполнена» протокол не утверждает.</p>
    {runs.map((item) => {
      const protocol = protocols.find((row) => row.runId === item.id);
      return <div key={item.id} className="grid gap-1 text-sm">
        <button type="button" className="text-left font-medium underline underline-offset-2" onClick={() => setPicked(item.id)}>Прогон №{item.id} · {item.conductedOn || "дата не указана"} · {item.kind === "calc" ? "Расчёт" : item.kind === "tabletop" ? "Настольное испытание" : "Экспертная оценка"}</button>
        <span>{item.comparison}</span>
        {item.perimeter ? <span>Периметр: {item.perimeter}</span> : null}
        <span>Простой: {item.downtimeMinutes ?? "—"} мин · восстановление: {item.recoveryMinutes ?? "—"} мин</span>
        {item.lossNote ? <span>Потери: {item.lossNote}</span> : null}
        {item.uncertainty ? <span>Неопределённость: {item.uncertainty}</span> : null}
        {item.result ? <span>{item.result}</span> : null}
        {protocol ? <span>Протокол {protocol.number || "без номера"} · {protocol.status === "approved" ? "утверждён маршрутом" : protocol.status === "registered" ? "внешняя ссылка, без акцепта" : "черновик"}</span> : <span className="text-muted">Протокола ещё нет.</span>}
        <RoutePanel subjectKind="stress_run" subjectId={String(item.id)} note="Решение маршрута не подменяет результат и не создаёт акцепт внешней подписи." />
      </div>;
    })}
    {editable ? <div className="grid gap-2">
      <div className="grid gap-2 sm:grid-cols-2">
        <TextInput aria-label="Дата прогона" type="date" max={data.today} value={draft.conductedOn} onChange={(event) => setDraft({ ...draft, conductedOn: event.target.value })} />
        <SelectInput aria-label="Вид прогона" value={draft.kind} onChange={(event) => setDraft({ ...draft, kind: event.target.value })}>
          <option value="expert">Экспертная оценка</option>
          <option value="calc">Расчётный анализ</option>
          <option value="tabletop">Настольное испытание</option>
        </SelectInput>
        <TextInput aria-label="Простой, минуты" inputMode="numeric" value={draft.downtime} placeholder="Простой, минуты" onChange={(event) => setDraft({ ...draft, downtime: event.target.value })} />
        <TextInput aria-label="Восстановление, минуты" inputMode="numeric" value={draft.recovery} placeholder="Восстановление, минуты" onChange={(event) => setDraft({ ...draft, recovery: event.target.value })} />
      </div>
      <TextInput aria-label="Периметр" value={draft.perimeter} placeholder="Периметр прогона" onChange={(event) => setDraft({ ...draft, perimeter: event.target.value })} />
      <TextArea aria-label="Потери и ресурсы" value={draft.lossNote} placeholder="Потери и потребность в ресурсах" onChange={(event) => setDraft({ ...draft, lossNote: event.target.value })} />
      <TextArea aria-label="Метод" value={draft.methodNote} placeholder="Метод расчёта или основание экспертной оценки" onChange={(event) => setDraft({ ...draft, methodNote: event.target.value })} />
      <TextArea aria-label="Неопределённость" value={draft.uncertainty} placeholder="Что осталось неопределённым" onChange={(event) => setDraft({ ...draft, uncertainty: event.target.value })} />
      <TextArea aria-label="Результат прогона" value={draft.result} placeholder="Результат этого прогона" onChange={(event) => setDraft({ ...draft, result: event.target.value })} />
      {data.canViewExercises ? <TextInput aria-label="Строка плана испытаний" inputMode="numeric" value={draft.exerciseLineId} placeholder="Номер уже существующей строки плана испытаний" onChange={(event) => setDraft({ ...draft, exerciseLineId: event.target.value })} /> : null}
      <SelectInput aria-label="Сравнение с лимитом" value={draft.breach} onChange={(event) => setDraft({ ...draft, breach: event.target.value })}>
        <option value="">Сравнение не выполнено</option>
        <option value="no">В пределах, если лимит действует</option>
        <option value="yes">Лимит нарушен</option>
      </SelectInput>
      <Button variant="secondary" disabled={busy} onClick={() => void run(() => putStressRun({ data: {
        scenarioId, conductedOn: draft.conductedOn, kind: draft.kind, result: draft.result, expert: draft.kind === "expert",
        breach: draft.breach === "" ? null : draft.breach === "yes", perimeter: draft.perimeter, lossNote: draft.lossNote,
        methodNote: draft.methodNote, uncertainty: draft.uncertainty, downtimeMinutes: draft.downtime, recoveryMinutes: draft.recovery,
        exerciseLineId: data.canViewExercises ? draft.exerciseLineId : "",
      } }), "Прогон добавлен. Старые прогоны сохранены.")}>Добавить прогон</Button>
    </div> : null}
    {selected ? <ProtocolForm key={selected.id} run={selected} protocol={protocols.find((row) => row.runId === selected.id)} scenarioTitle={scenarioTitle} editable={editable} busy={busy} send={run} links={data.links} processes={data.processes} findings={data.findings ?? []} /> : null}
  </section>;
}

function ProtocolForm({ run, protocol, scenarioTitle, editable, busy, send, links, processes, findings }: {
  run: Data["runs"][number];
  protocol: Data["protocols"][number] | undefined;
  scenarioTitle: string;
  editable: boolean;
  busy: boolean;
  send: (action: () => Promise<unknown>, ok: string) => Promise<void>;
  links: Data["links"];
  processes: Data["processes"];
  findings: Data["findings"];
}) {
  const [number, setNumber] = useState(protocol?.number ?? "");
  const [decidedOn, setDecidedOn] = useState(protocol?.decidedOn ?? run.conductedOn);
  const [participants, setParticipants] = useState(protocol?.participants ?? "");
  const [course, setCourse] = useState(protocol?.course ?? "");
  const [evidence, setEvidence] = useState((protocol?.evidence ?? []).join("\n"));
  const [itNote, setItNote] = useState(protocol?.itNote ?? "");
  const [isNote, setIsNote] = useState(protocol?.isNote ?? "");
  const [surNote, setSurNote] = useState(protocol?.surNote ?? "");
  const [decisions, setDecisions] = useState(protocol?.decisions ?? "");
  const [reviewOn, setReviewOn] = useState(protocol?.reviewOn ?? "");
  const [fileUrl, setFileUrl] = useState(protocol?.fileUrl ?? "");
  const locked = Boolean(protocol && protocol.status !== "draft");
  const sheet = () => protocolHtml({
    scenarioTitle, run, number, decidedOn, participants, course, evidence, itNote, isNote, surNote, decisions, reviewOn, fileUrl,
    status: protocol?.status ?? "preview",
  });
  function payload(origin: "system" | "external", approve: boolean) {
    return {
      runId: run.id, number, decidedOn, participants, course, evidence: evidence.split("\n").map((line) => line.trim()).filter(Boolean),
      itNote, isNote, surNote, decisions, reviewOn, origin, fileUrl, approve,
    };
  }
  return <div className="grid gap-2 border-t border-line pt-3">
    <h3 className="text-lg">Протокол прогона №{run.id}</h3>
    {locked ? <p className="text-sm text-muted">Этот протокол уже зафиксирован. Повторный прогон — новая запись, старая не перезаписывается. Внешняя ссылка акцептом не становится.</p> : <p className="text-sm text-muted">Черновик можно править. Утверждение требует пройденный маршрут этого прогона и фиксирует версию лимита и методику. PDF строится по сохранённому протоколу.</p>}
    {protocol?.appetiteLabel ? <p className="text-sm">Версия лимита на дату прогона: {protocol.appetiteLabel}</p> : null}
    {protocol?.comparisonSnapshot ? <p className="text-sm">Зафиксированное сравнение: {protocol.comparisonSnapshot}</p> : null}
    {protocol?.methodSnapshot ? <p className="text-sm">Методика на момент утверждения: {protocol.methodSnapshot}</p> : null}
    <div className="grid gap-2 sm:grid-cols-2">
      <TextInput aria-label="Номер протокола" value={number} disabled={locked} placeholder="Номер" onChange={(event) => setNumber(event.target.value)} />
      <TextInput aria-label="Дата протокола" type="date" value={decidedOn} disabled={locked} onChange={(event) => setDecidedOn(event.target.value)} />
    </div>
    <TextArea aria-label="Участники и роли" value={participants} disabled={locked} placeholder="Участники и роли" onChange={(event) => setParticipants(event.target.value)} />
    <TextArea aria-label="Ход испытания" value={course} disabled={locked} placeholder="Ход испытания" onChange={(event) => setCourse(event.target.value)} />
    <TextArea aria-label="Ссылки на материалы" value={evidence} disabled={locked} placeholder="Ссылки на материалы, по одной в строке" onChange={(event) => setEvidence(event.target.value)} />
    <TextArea aria-label="Заключение ИТ" value={itNote} disabled={locked} placeholder="Заключение ИТ" onChange={(event) => setItNote(event.target.value)} />
    <TextArea aria-label="Заключение ИБ" value={isNote} disabled={locked} placeholder="Заключение ИБ" onChange={(event) => setIsNote(event.target.value)} />
    <TextArea aria-label="Вывод СУР" value={surNote} disabled={locked} placeholder="Вывод СУР" onChange={(event) => setSurNote(event.target.value)} />
    <TextArea aria-label="Решения и мероприятия" value={decisions} disabled={locked} placeholder="Решения и мероприятия" onChange={(event) => setDecisions(event.target.value)} />
    <TextInput aria-label="Дата пересмотра" value={reviewOn} disabled={locked} placeholder="Следующая дата пересмотра" onChange={(event) => setReviewOn(event.target.value)} />
    <TextInput aria-label="Ссылка на внешний файл" value={fileUrl} disabled={locked} placeholder="https-ссылка на внешний файл" onChange={(event) => setFileUrl(event.target.value)} />
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="secondary" onClick={() => downloadHtml(`protokol-${number || run.id}.html`, sheet())}>Скачать печатную форму HTML</Button>
      {protocol ? <Button type="button" variant="secondary" disabled={busy} onClick={() => void send(async () => {
        const file = await getStressProtocolPdf({ data: protocol.id });
        downloadBase64(file.filename, file.contentBase64, file.mime);
      }, "PDF протокола скачан. Это не акцепт.")}>Скачать PDF</Button> : null}
      {editable && !locked ? <>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void send(() => putStressProtocol({ data: payload("system", false) }), "Черновик протокола записан.")}>Сохранить черновик</Button>
        <Button type="button" variant="secondary" disabled={busy} onClick={() => void send(() => putStressProtocol({ data: payload("external", false) }), "Внешний протокол учтён ссылкой. Акцепт не создан.")}>Учесть внешнюю ссылку</Button>
        <Button type="button" disabled={busy} onClick={() => void send(() => putStressProtocol({ data: payload("system", true) }), "Протокол утверждён маршрутом прогона.")}>Утвердить протоколом маршрута</Button>
      </> : null}
    </div>
    {protocol ? <FindingForm protocolId={protocol.id} links={links} processes={processes} findings={findings.filter((item) => item.protocolId === protocol.id)} editable={editable} busy={busy} send={send} /> : null}
  </div>;
}

function FindingForm({ protocolId, links, processes, findings, editable, busy, send }: {
  protocolId: number;
  links: Data["links"];
  processes: Data["processes"];
  findings: Data["findings"];
  editable: boolean;
  busy: boolean;
  send: (action: () => Promise<unknown>, ok: string) => Promise<void>;
}) {
  const [note, setNote] = useState("");
  const [recommendationId, setRecommendationId] = useState("");
  const [planId, setPlanId] = useState("");
  const [riskId, setRiskId] = useState("");
  const [documentId, setDocumentId] = useState("");
  const [appetiteVersionId, setAppetiteVersionId] = useState("");
  const [processId, setProcessId] = useState("");
  const [systemId, setSystemId] = useState("");
  return <div className="grid gap-2 border-t border-line pt-3">
    <h3 className="text-lg">Недостаток</h3>
    <p className="text-sm text-muted">Связь ставится только на уже существующие записи. Мероприятие, план, риск, документ принятия, версия аппетита, процесс и система отсюда не создаются. Сигнал пересмотра не продлевает принятие.</p>
    {findings.map((item) => <p key={item.id} className="text-sm">{item.note}. {item.reviewNote}</p>)}
    {editable ? <>
      <TextArea aria-label="Описание недостатка" value={note} placeholder="В чём недостаток этого прогона" onChange={(event) => setNote(event.target.value)} />
      <div className="grid gap-2 sm:grid-cols-2">
        <Choice label="Мероприятие" value={recommendationId} options={links.recommendations} change={setRecommendationId} />
        <Choice label="План непрерывности" value={planId} options={links.plans} change={setPlanId} />
        <Choice label="Риск" value={riskId} options={links.risks} change={setRiskId} />
        <Choice label="Документ принятия" value={documentId} options={links.documents} change={setDocumentId} />
        <Choice label="Версия риск-аппетита" value={appetiteVersionId} options={links.appetites} change={setAppetiteVersionId} />
        <Choice label="Процесс" value={processId} options={processes} change={setProcessId} />
        <Choice label="Система" value={systemId} options={links.systems} change={setSystemId} />
      </div>
      <Button type="button" variant="secondary" disabled={busy || note.trim().length < 3} onClick={() => void send(() => putStressFinding({ data: {
        protocolId, note, recommendationId: recommendationId || null, planId: planId ? Number(planId) : null, riskId: riskId || null,
        documentId: documentId || null, appetiteVersionId: appetiteVersionId ? Number(appetiteVersionId) : null,
        processId: processId || null, systemId: systemId || null,
      } }), "Недостаток связан. Новые записи и акцепт не созданы.")}>Связать недостаток</Button>
    </> : null}
  </div>;
}

function Choice({ label, value, options, change }: { label: string; value: string; options: { id: string | number; name: string }[]; change: (value: string) => void }) {
  return <Field label={label}><SelectInput aria-label={label} value={value} onChange={(event) => change(event.target.value)}>
    <option value="">Не связывать</option>
    {options.map((option) => <option key={option.id} value={option.id}>{option.name}</option>)}
  </SelectInput></Field>;
}

function downloadHtml(filename: string, html: string) {
  const blob = new Blob([html], { type: "text/html;charset=utf-8" });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

function escapeHtml(value: string) {
  return value.replace(/[&<>"]/g, (char) => {
    if (char === "&") return "&" + "amp;";
    if (char === "<") return "&" + "lt;";
    if (char === ">") return "&" + "gt;";
    return "&" + "quot;";
  });
}

function protocolHtml(sheet: {
  scenarioTitle: string; run: Data["runs"][number]; number: string; decidedOn: string; participants: string; course: string;
  evidence: string; itNote: string; isNote: string; surNote: string; decisions: string; reviewOn: string; fileUrl: string; status: string;
}) {
  const row = (label: string, value: string) => `<tr><th>${escapeHtml(label)}</th><td>${escapeHtml(value || "—")}</td></tr>`;
  const status = sheet.status === "approved" ? "утверждён маршрутом" : sheet.status === "registered" ? "внешняя ссылка, не акцепт" : sheet.status === "draft" ? "черновик" : "предпросмотр, может быть не сохранён";
  return `<!DOCTYPE html><html lang="ru"><head><meta charset="utf-8"><title>Протокол ${escapeHtml(sheet.number || String(sheet.run.id))}</title>
<style>body{font-family:Georgia,serif;max-width:800px;margin:2rem auto;color:#111;padding:0 1rem}h1{font-size:1.4rem}table{border-collapse:collapse;width:100%}td,th{border:1px solid #999;padding:.4rem;text-align:left;vertical-align:top}th{width:34%}p{color:#333}</style></head><body>
<h1>Протокол стресс-прогона ${escapeHtml(sheet.number || "без номера")}</h1>
<p>Печатная форма HTML. Сохранённый протокол можно отдельно скачать как PDF. Форма не является акцептом и не заменяет маршрут.</p>
<table>
${row("Состояние формы", status)}
${row("Сценарий", sheet.scenarioTitle)}
${row("Прогон", `№${sheet.run.id}, ${sheet.run.conductedOn || "дата не указана"}, ${sheet.run.kind}`)}
${row("Сравнение с лимитом", sheet.run.comparison)}
${row("Дата протокола", sheet.decidedOn)}
${row("Участники", sheet.participants)}
${row("Ход", sheet.course)}
${row("Результат прогона", sheet.run.result)}
${row("Простой, мин", sheet.run.downtimeMinutes == null ? "" : String(sheet.run.downtimeMinutes))}
${row("Восстановление, мин", sheet.run.recoveryMinutes == null ? "" : String(sheet.run.recoveryMinutes))}
${row("Потери", sheet.run.lossNote)}
${row("Метод", sheet.run.methodNote)}
${row("Неопределённость", sheet.run.uncertainty)}
${row("Периметр", sheet.run.perimeter)}
${row("Материалы", sheet.evidence)}
${row("Заключение ИТ", sheet.itNote)}
${row("Заключение ИБ", sheet.isNote)}
${row("Вывод СУР", sheet.surNote)}
${row("Решения", sheet.decisions)}
${row("Пересмотр", sheet.reviewOn)}
${row("Внешний файл", sheet.fileUrl)}
</table></body></html>`;
}

function StressEditor({ initial, data, editable, archive, close }: { initial: StressInput; data: Data; editable: boolean; archive: boolean; close: () => void }) {
  const [row, setRow] = useState(initial);
  useLeaveGuard(row !== initial && JSON.stringify(row) !== JSON.stringify(initial));
  const { busy, error, run } = useResilienceEditor(close);
  const existing = data.rows.find(item => item.id === row.id);
  function patch<K extends keyof StressInput>(key: K, value: StressInput[K]) { setRow({ ...row, [key]: value }); }
  const processes = data.processes.map(item => ({ key: item.id, label: item.name }));
  const codes = data.codes.filter(item => item.active || row.codes.includes(item.code)).map(item => ({ key: item.code, label: `${item.code} · ${item.title}` }));
  return <Modal inlineCard open wide onClose={() => { if (!busy) close(); }} title={existing ? "Карточка стресс-сценария" : "Новый стресс-сценарий"}>
    {existing?.appetiteVersion ? <p className="mb-3 text-sm text-muted">Оценка по версии риск-аппетита «{existing.appetiteVersion}»</p> : null}
    <RecordForm editable={editable} busy={busy} error={error} saveLabel={row.complete ? "Сохранить результат" : "Сохранить черновик"} save={() => void run(() => putStress({ data: data.canViewProcesses ? row : { ...row, processIds: [] } }))}>
      <Field label="Название"><TextInput required maxLength={300} value={row.title} onChange={e => patch("title", e.target.value)} /></Field>
      <Field label="Тип сценария"><SelectInput value={row.type} onChange={e => patch("type", e.target.value as StressInput["type"])}>
        {Object.entries(SCENARIO_TYPES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectInput></Field>
      <Field label="Допущения"><TextArea required maxLength={8000} value={row.assumptions} onChange={e => patch("assumptions", e.target.value)} /></Field>
      <Field label="Источник угрозы"><TextArea maxLength={1000} value={row.threat ?? ""} onChange={e => patch("threat", e.target.value)} /></Field>
      <Field label="Тяжесть и длительность"><TextArea maxLength={500} value={row.severity ?? ""} onChange={e => patch("severity", e.target.value)} /></Field>
      <Field label="Методика сценария"><TextArea maxLength={2000} value={row.methodNote ?? ""} onChange={e => patch("methodNote", e.target.value)} /></Field>
      <Field label="Критерий успеха"><TextArea maxLength={2000} value={row.successCriteria ?? ""} onChange={e => patch("successCriteria", e.target.value)} /></Field>
      {data.canViewProcesses ? <>
        <OnChoices title="Затронутые процессы" options={[...processes, ...row.processIds.filter(id => !processes.some(item => item.key === id)).map(id => ({ key: id, label: id }))]}
          value={row.processIds} change={ids => patch("processIds", ids)} />
        {row.processIds.length ? <div className="flex flex-wrap gap-2 text-sm">{row.processIds.map(id => <Link data-card-navigation="related" key={id} to="/processes/$id" params={{ id }} className="underline underline-offset-2">{processes.find(item => item.key === id)?.label ?? id}</Link>)}</div> : null}
      </> : null}
      <OnChoices title="Коды ТПр" options={codes} value={row.codes} change={ids => patch("codes", ids)} />
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Дата проведения"><TextInput type="date" required={row.complete} max={data.today} value={row.date} onChange={e => patch("date", e.target.value)} /></Field>
        <Field label="Риск-аппетит" hint="Пусто — «Сравнение не выполнено». «В пределах» сохраняется только если на дату есть действующий лимит."><SelectInput required={row.complete} value={row.breach === null ? "" : row.breach ? "yes" : "no"}
          onChange={e => patch("breach", e.target.value ? e.target.value === "yes" : null)}>
          <option value="">Сравнение не выполнено</option><option value="no">В пределах, если лимит действует</option><option value="yes">Лимит нарушен</option>
        </SelectInput></Field>
      </div>
      <Field label="Итоги"><TextArea required={row.complete} maxLength={8000} value={row.result} onChange={e => patch("result", e.target.value)} /></Field>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.complete} onChange={e => patch("complete", e.target.checked)} />Карточка заполнена. Это не протокол и не утверждение прогона.</label>
    </RecordForm>
    {existing ? <RunSection scenarioId={existing.id} scenarioTitle={existing.title} data={data} editable={editable} /> : null}
    {existing && editable && archive ? <WorkflowActions id={existing.id} busy={busy} actions={[{ key: "delete", label: "В архив", confirm: "Переместить сценарий в архив?" }]}
      change={() => void run(() => putStress({ data: { id: existing.id, archive: true } }))} /> : null}
    {existing ? <RoutePanel subjectKind="stress" subjectId={String(existing.id)} note="Завершение сценария остаётся флажком карточки. Маршрут статус сценария не меняет." /> : null}
  </Modal>;
}
