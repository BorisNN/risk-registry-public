import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { useState, type ReactNode } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import { getLevels, getLevelExport, putLevelAction } from "@/lib/registry/levels/api";
import { BASIS, COMPANY_LEVEL_PROFILES, COMPANY_LEVEL_SCOPE, LEVELS, PROFILES, type Activity, type Determination, type LevelInput, type LevelSnapshot, type Profile, type Proposal } from "@/lib/registry/levels/model";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/compliance/level-determination")({
  validateSearch: (search: Record<string, unknown>) => ({ process: typeof search.process === "string" ? search.process.slice(0, 80) : undefined }),
  component: () => <Shell><LevelsPage /></Shell>,
});
type Data = Awaited<ReturnType<typeof getLevels>>;
type Run = <T = unknown>(data: object) => Promise<T | undefined>;
const STATES = { draft: "Черновик", needs_info: "Требует уточнения", review: "На согласовании", approved: "Утверждено",
  superseded: "Заменено", scenario: "Сценарий" };
const RESULTS = { ok: "Расчёт выполнен", insufficient_data: "Недостаточно фактов", needs_legal_review: "Нужна правовая проверка",
  needs_info: "Нужно уточнение", scenario_only: "Сценарий", not_applicable: "Неприменимо" };
const REPORT = { applicable: "Применима", not_applicable: "Неприменима", unknown: "Не определено" };
const CAP = { numeric: "Числовой предел", not_applicable: "Явная отметка X", no_row: "Строки приложения нет", unresolved: "Предел не определён" };
const REGIME: Record<string, string> = { full_779_1_1_15: "Полный режим 779-П · пп. 1.1–1.15", light_779_1_16: "Пункт 1.16 779-П",
  applicant_890_ch2: "Заявитель · гл. 2 890-П" };
const REC = { enhanced_on: "Усиленный", standard_on: "Стандартный", minimal_on: "Минимальный", n_a: "Неприменима", unknown: "Не определена" };
const LEGAL: Record<string, string> = { in_force: "Действующий акт", published_future: "Опубликованный будущий акт", draft_project: "Проект",
  recommendation: "Рекомендация", publication_unverified: "Публикация не подтверждена", not_verified: "Пункт не проверен" };
const OUTCOME: Record<string, string> = { matched: "Применено", unmatched: "Не применено", unknown: "Не подтверждено", scenario: "Сценарий" };
const activity = (profile: Activity["profile"] = "OIS_CFA"): Activity => ({
  profile, refs: [], clientCount: null, countingMethodology: "", methodologyRef: "", periodRef: null,
  in779Scope: null, assessment15: null, noThresholds: false,
});
const emptyProposal = (scope = ""): Proposal => ({ scope, code: "", downtime: 0, degradationPct: 0, total: 0, reason: "", signalValue: null, controlValue: null });
const emptyInput = (date: string): LevelInput => ({
  organization: "", scope: COMPANY_LEVEL_SCOPE, asOf: date, decisionPeriod: Number(date.slice(0, 4)),
  profile: "COMBINED", activities: COMPANY_LEVEL_PROFILES.map(profile => activity(profile)), processIds: [], bases: [],
  sharedInfrastructure: false, adopted: null, scenario: false, recommendation: "unknown", recommendationRef: "",
  proposals: [], techEvidence: { oud4Ref: "", hsmRef: "", cryptoClass: "" },
});
const lines = (value: string) => value.split(/\r?\n/).map(part => part.trim()).filter(Boolean);

function LevelsPage() {
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["levels", userId], () => getLevels());
  const [selected, setSelected] = useState<number | "new" | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const { process } = Route.useSearch();
  const data = query.data;
  const row = data?.rows.find(item => item.id === selected);
  const run: Run = async payload => {
    setBusy(true); setError("");
    try {
      const result = JSON.parse(await putLevelAction({ data: JSON.stringify(payload) }));
      if ((payload as { action: string }).action !== "evaluate") await query.refetch();
      return result;
    } catch (err) { setError(messageOf(err)); return undefined; }
    finally { setBusy(false); }
  };
  async function download(format: "html" | "docx", id: number) {
    setBusy(true); setError("");
    try {
      const file = await getLevelExport({ data: { id, format } });
      downloadBase64(file.filename, file.contentBase64, file.mime);
    } catch (err) { setError(messageOf(err)); }
    finally { setBusy(false); }
  }
  return <div className="grid gap-4">
    <PageHeader kicker="Операционная надёжность" title="Определение уровня защиты информации"
      lede="Единый уровень защиты информации компании по основаниям ОИС и цифрового депозитария."
      actions={data?.rights.edit ? <Button disabled={busy} onClick={() => { setError(""); setSelected("new"); }}>Новое заключение</Button> : null} />
    {query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {error && selected === null ? <ErrorNote message={error} /> : null}
    {data?.rights.owner ? <OwnerFacts data={data} initialProcess={process} run={run} busy={busy} /> : null}
    {data && !data.rights.owner ? <>
      <Panel className="grid gap-2 text-sm">
        <p>Единый уровень определяется по более строгому из двух подтверждённых результатов.</p>
        <p>Уровень соответствия, рекомендация 7-МР и режим ОН показываются отдельно.</p>
        <Link to="/on/thresholds" className="underline">Пороги ОН</Link>
      </Panel>
      {data.rows.length ? <TableWrap><thead><tr><Th>Заключение</Th><Th>Дата оценки</Th><Th>Статус</Th><Th>Переоценка</Th></tr></thead>
        <tbody>{data.rows.map(item => <tr key={item.id}><Td>
          <button type="button" className="underline text-left" onClick={() => { setError(""); setSelected(item.id); }}>
            №{item.id} · {item.snapshot.input.organization} · {item.snapshot.input.decisionPeriod ?? item.snapshot.input.scope}
          </button></Td><Td>{item.snapshot.input.asOf}</Td><Td>{STATES[item.state]}</Td>
          <Td>{item.snapshot.input.decisionPeriod !== undefined ? "—" : item.snapshot.evaluation.cadence.map(c => c.due ? `${c.due}${item.state === "approved" && c.due < data.today ? " · просрочено" : ""}` : "Нужен календарь").join(", ") || "—"}</Td>
        </tr>)}</tbody></TableWrap> : <p className="text-sm text-muted">Заключений пока нет.</p>}
      {data.facts.length && data.rights.edit ? <Panel><details>
        <summary className="cursor-pointer">Факты владельцев · {data.facts.length}</summary>
        {data.facts.map(fact => <div key={fact.processId} className="mt-2 text-sm">
          <p className="font-medium">{data.processes.find(p => p.id === fact.processId)?.name ?? fact.processId}</p>
          <p>{PROFILES[fact.evidence.activity.profile]} · Число лиц {fact.evidence.activity.clientCount ?? "—"}</p>
          <p>{fact.evidence.activity.countingMethodology}</p>
          {fact.evidence.activity.refs.map(ref => <p key={ref}><a href={ref} rel="noreferrer" target="_blank" className="underline">Документ владельца</a></p>)}
          {fact.evidence.proposal ? <p>Предложение · {fact.evidence.proposal.downtime} мин · {fact.evidence.proposal.reason}</p> : null}
        </div>)}
      </details></Panel> : null}
      <PackSettings data={data} run={run} busy={busy} />
    </> : null}
    {data && selected !== null ? <Modal open wide title={row ? `Заключение №${row.id} · ${STATES[row.state]}` : "Новое заключение"}
      onClose={() => { if (!busy) setSelected(null); }}>
      {error ? <ErrorNote message={error} /> : null}
      {data.rights.edit && (!row || ["draft", "needs_info", "scenario"].includes(row.state))
        ? <Wizard key={row ? `${row.id}:${row.revision}` : "new"} data={data} row={row} run={run} busy={busy} saved={setSelected} />
        : row ? <Preview snapshot={row.snapshot} /> : null}
      {row ? <DecisionActions row={row} data={data} run={run} busy={busy} download={format => void download(format, row.id)} /> : null}
    </Modal> : null}
  </div>;
}

function SelectValue({ label, value, change, options }: { label: string; value: string; change: (value: string) => void; options: Record<string, string> }) {
  return <Field label={label}><SelectInput value={value} onChange={e => change(e.target.value)}>
    {Object.entries(options).map(([key, title]) => <option key={key} value={key}>{title}</option>)}
  </SelectInput></Field>;
}
function TriState({ label, value, change }: { label: string; value: boolean | null; change: (value: boolean | null) => void }) {
  return <SelectValue label={label} value={String(value)} change={v => change(v === "null" ? null : v === "true")}
    options={{ null: "Неизвестно", true: "Да", false: "Нет" }} />;
}
function Minutes({ label, value, change, max = 527040, step = 1 }: {
  label: string; value: number | null; change: (value: number | null) => void; max?: number; step?: number;
}) {
  return <Field label={label}><TextInput type="number" min={0} max={max} step={step} value={value ?? ""}
    onChange={e => change(e.target.value === "" ? null : Number(e.target.value))} /></Field>;
}
function Check({ children, value, change }: { children: ReactNode; value: boolean; change: (value: boolean) => void }) {
  return <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={value} onChange={e => change(e.target.checked)} />{children}</label>;
}
function ActivityForm({ row, asOf, change }: { row: Activity; asOf: string; change: (value: Activity) => void }) {
  const patch = <K extends keyof Activity>(key: K, value: Activity[K]) => change({ ...row, [key]: value });
  const year = Number(asOf.slice(0, 4)) - 1;
  return <div className="grid gap-2 rounded border border-line p-3">
    <p className="font-medium">{PROFILES[row.profile]}</p>
    <Field label="Документы о виде деятельности" hint="Ссылки на реестр или лицензию, по одной в строке.">
      <TextArea key={row.profile} defaultValue={row.refs.join("\n")} onChange={e => patch("refs", lines(e.target.value))} />
    </Field>
    {["OIS_CFA", "OOCFA"].includes(row.profile) ? <>
      <Minutes label={`Число лиц с договорами · II–IV кварталы ${year} года`} value={row.clientCount} max={1e9} change={v => patch("clientCount", v)} />
      <Field label="Дата среза числа лиц" hint={`Для этой оценки укажите 31.12.${year}.`}>
        <TextInput type="date" value={row.periodRef ?? ""} onChange={e => patch("periodRef", e.target.value || null)} />
      </Field>
      {row.clientCount === 25000 ? <p className="text-sm text-muted">25 000 не превышает установленный порог.</p> : null}
      <Field label="Методика уникального подсчёта"><TextArea value={row.countingMethodology} onChange={e => patch("countingMethodology", e.target.value)} /></Field>
      <Field label="Ссылка на методику"><TextInput type="url" value={row.methodologyRef} onChange={e => patch("methodologyRef", e.target.value)} /></Field>
    </> : null}
    {row.profile === "OTHER_NFO" ? <>
      <TriState label="Входит в перечень абз. 1 п. 1.2 779-П" value={row.in779Scope} change={v => patch("in779Scope", v)} />
      <Check value={row.noThresholds} change={v => patch("noThresholds", v)}>Есть мотивированное решение об отсутствии необходимости в порогах</Check>
    </> : null}
    {REPORT_FORMS_VISIBLE && ["OIS_CFA", "OOCFA"].includes(row.profile) ? <TriState label="Проведена оценка по п. 1.5 для формы 0420722"
      value={row.assessment15} change={v => patch("assessment15", v)} /> : null}
  </div>;
}
function ProposalFields({ row, change }: { row: Proposal; change: (row: Proposal) => void }) {
  return <div className="grid gap-2 sm:grid-cols-2">
    <Minutes label="Одно событие, мин" value={row.downtime} change={v => change({ ...row, downtime: v ?? 0 })} />
    <Minutes label="Суммарное время, мин" value={row.total} change={v => change({ ...row, total: v ?? 0 })} />
    <Minutes label="Доля деградации, %" value={row.degradationPct} max={100} step={0.0001} change={v => change({ ...row, degradationPct: v ?? 0 })} />
    <Minutes label="Сигнальное значение, мин" value={row.signalValue} change={v => change({ ...row, signalValue: v })} />
    <Minutes label="Контрольное значение, мин" value={row.controlValue} change={v => change({ ...row, controlValue: v })} />
    <Field label="Обоснование корпоративных порогов"><TextArea value={row.reason} onChange={e => change({ ...row, reason: e.target.value })} /></Field>
  </div>;
}
function Wizard({ data, row, run, busy, saved }: { data: Data; row?: Determination; run: Run; busy: boolean; saved: (id: number) => void }) {
  const [input, setInput] = useState(row?.snapshot.input ?? emptyInput(data.today));
  const [version, setVersion] = useState(row?.snapshot.packVersion ?? data.packs.find(pack => pack.verifiedAt)?.version ?? "");
  const companyDecision = input.decisionPeriod !== undefined;
  const resultStep = companyDecision ? 1 : 2;
  const [step, setStep] = useState(row ? resultStep : 0);
  const [preview, setPreview] = useState<LevelSnapshot | null>(row?.snapshot ?? null);
  const patch = <K extends keyof LevelInput>(key: K, value: LevelInput[K]) => { setInput({ ...input, [key]: value }); setPreview(null); };
  function selectProfile(profile: Profile) {
    setInput({ ...input, profile, activities: profile === "COMBINED" ? [activity(), activity("OOCFA")] : [activity(profile)] });
    setPreview(null);
  }
  async function evaluate() { const result = await run<LevelSnapshot>({ action: "evaluate", input, version }); if (result) { setPreview(result); setStep(resultStep); } }
  async function save() { const result = await run<Determination>({ action: "save", input, version, id: row?.id, revision: row?.revision }); if (result) saved(result.id); }
  const availableCodes = [...new Set(data.processes.filter(p => input.processIds.includes(p.id)).flatMap(p => p.code ? [p.code] : []))];
  return <div className="grid gap-4">
    <nav className="flex flex-wrap gap-2" aria-label="Шаги определения уровня">
      {(companyDecision ? ["Данные и подтверждения", "Расчёт"] : ["Профиль и факты", "Основания и пороги", "Расчёт"]).map((title, index) => <Button key={title} disabled={busy}
        variant={step === index ? "primary" : "secondary"} onClick={() => setStep(index)}>{index + 1}. {title}</Button>)}
    </nav>
    {companyDecision ? <p className="text-sm text-muted">
      {[input.organization, input.decisionPeriod && String(input.decisionPeriod), "ОИС", "Цифровой депозитарий"].filter(Boolean).join(" · ")}
    </p> : null}
    {step === 0 ? <>
      <div className="grid gap-2 sm:grid-cols-2">
        <Field label="Организация"><TextInput value={input.organization} onChange={e => patch("organization", e.target.value)} /></Field>
        {companyDecision ? <Field label="Период определения"><TextInput type="number" min={2000} max={2100}
          value={input.decisionPeriod || ""} onChange={e => patch("decisionPeriod", Number(e.target.value))} /></Field>
          : <Field label="Контур"><TextInput value={input.scope} onChange={e => patch("scope", e.target.value)} /></Field>}
        <Field label="Дата оценки"><TextInput type="date" value={input.asOf} onChange={e => patch("asOf", e.target.value)} /></Field>
        {!companyDecision ? <SelectValue label="Профиль" value={input.profile} change={v => selectProfile(v as Profile)} options={PROFILES} /> : null}
        <SelectValue label="Пакет правил" value={version} change={v => { setVersion(v); setPreview(null); }}
          options={Object.fromEntries(data.packs.filter(p => p.verifiedAt || input.scenario).map(p => [p.version, p.version + (p.verifiedAt ? "" : " · без проверки")]))} />
      </div>
      {!companyDecision ? <Check value={input.scenario} change={v => patch("scenario", v)}>Сценарий. Результат не передаётся на утверждение.</Check> : null}
      {!companyDecision && input.profile === "COMBINED" ? <>
        <Check value={input.sharedInfrastructure} change={v => patch("sharedInfrastructure", v)}>Виды деятельности используют общую информационную инфраструктуру</Check>
        <div className="grid gap-1">{Object.entries(PROFILES).filter(([key]) => key !== "COMBINED").map(([key, label]) => <Check key={key}
          value={input.activities.some(a => a.profile === key)} change={v => patch("activities", v ? [...input.activities, activity(key as Activity["profile"])] : input.activities.filter(a => a.profile !== key))}>{label}</Check>)}</div>
      </> : null}
      {input.activities.map((item, i) => <ActivityForm key={item.profile} row={item} asOf={input.asOf}
        change={v => patch("activities", input.activities.map((a, j) => j === i ? v : a))} />)}
      {!companyDecision ? <Field label="Процессы контура" hint="Выберите процессы, для которых нужны пороги и снимок BIA.">
        <SelectInput multiple size={Math.min(6, Math.max(2, data.processes.length))} value={input.processIds}
          onChange={e => patch("processIds", Array.from(e.target.selectedOptions, item => item.value))}>
          {data.processes.map(p => <option key={p.id} value={p.id}>{p.name} · {p.code ?? p.id}</option>)}
        </SelectInput>
      </Field> : null}
    </> : null}
    {!companyDecision && step === 1 ? <>
      <SelectValue label="Утверждаемый уровень" value={input.adopted ?? ""} change={v => patch("adopted", v ? v as LevelInput["adopted"] : null)}
        options={{ "": "По рассчитанному минимуму", ...LEVELS }} />
      {input.bases.map((basis, i) => {
        const change = (next: typeof basis) => patch("bases", input.bases.map((b, j) => j === i ? next : b));
        return <Panel key={i} className="grid gap-2">
          <SelectValue label="Вид основания" value={basis.kind} change={v => change({ ...basis, kind: v as typeof basis.kind })} options={BASIS} />
          <Field label="Факты и применимый пункт"><TextArea value={basis.facts} onChange={e => change({ ...basis, facts: e.target.value })} /></Field>
          <Field label="Период"><TextInput value={basis.period} onChange={e => change({ ...basis, period: e.target.value })} /></Field>
          <Field label="Подтверждающие ссылки"><TextArea defaultValue={basis.refs.join("\n")} onChange={e => change({ ...basis, refs: lines(e.target.value) })} /></Field>
          <Button variant="secondary" onClick={() => patch("bases", input.bases.filter((_, j) => j !== i))}>Убрать основание</Button>
        </Panel>;
      })}
      <Button variant="secondary" onClick={() => patch("bases", [...input.bases, { kind: "activity_type", period: "", facts: "", refs: [] }])}>Добавить основание</Button>
      {input.proposals.map((item, i) => {
        const change = (next: Proposal) => patch("proposals", input.proposals.map((p, j) => j === i ? next : p));
        return <Panel key={i} className="grid gap-2">
          <SelectValue label="Код ТПр" value={item.code} change={v => change({ ...item, code: v })} options={{ "": "Выберите код", ...Object.fromEntries(availableCodes.map(code => [code, code])) }} />
          <ProposalFields row={item} change={change} />
          <Button variant="secondary" onClick={() => patch("proposals", input.proposals.filter((_, j) => i !== j))}>Убрать предложение</Button>
        </Panel>;
      })}
      <Button variant="secondary" disabled={!availableCodes.length} onClick={() => patch("proposals", [...input.proposals, emptyProposal(input.scope)])}>Добавить пороги</Button>
      <SelectValue label="7-МР · рекомендация" value={input.recommendation} options={REC} change={v => patch("recommendation", v as LevelInput["recommendation"])} />
      <Field label="Ссылка на обоснование рекомендации"><TextInput value={input.recommendationRef} onChange={e => patch("recommendationRef", e.target.value)} /></Field>
      <div className="grid gap-2 sm:grid-cols-3">
        {([["oud4Ref", "Ссылка на ОУД4"], ["hsmRef", "Ссылка на аттестацию HSM"], ["cryptoClass", "Класс СКЗИ"]] as const).map(([key, label]) =>
          <Field key={key} label={label}><TextInput value={input.techEvidence[key]} onChange={e => patch("techEvidence", { ...input.techEvidence, [key]: e.target.value })} /></Field>)}
      </div>
    </> : null}
    {step === resultStep && preview ? <Preview snapshot={preview} /> : null}
    {step === resultStep && !preview ? <p className="text-sm text-muted">Рассчитайте применимость и проверьте выводы перед сохранением.</p> : null}
    <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => void evaluate()}>Рассчитать</Button>
      <Button disabled={busy} onClick={() => void save()}>{busy ? "Выполняем…" : "Сохранить"}</Button>
    </div>
  </div>;
}

function Preview({ snapshot }: { snapshot: LevelSnapshot }) {
  const { input, evaluation: e, packVersion, bia } = snapshot;
  const companyDecision = input.decisionPeriod !== undefined;
  return <div className="grid gap-3">
    <Panel className="grid gap-1 text-sm">
      <strong>{RESULTS[e.status]}</strong>
      <p>{input.organization} · {input.scope} · {input.decisionPeriod !== undefined ? `Период ${input.decisionPeriod} · ` : ""}{input.asOf} · Пакет {packVersion}</p>
      {companyDecision ? <p>Единый уровень · {e.floor ? LEVELS[e.floor] : "Уровень не определён"}</p> : <>
        <p>Обязательный минимум · {e.floor ? LEVELS[e.floor] : "Не определён для общего контура"}</p>
        <p>Утверждаемый уровень · {e.adopted ? LEVELS[e.adopted] : "—"}</p>
      </>}
      {!companyDecision ? <>
        <p>{e.regimes.map(r => REGIME[r] ?? r).join(" · ") || "Режим ОН не определён"}</p>
        <p>Минимальный уровень соответствия · {e.complianceFloor ?? "—"}</p>
        <p>7-МР · {REC[e.recommendation]} · Рекомендация</p>
      </> : null}
      {REPORT_FORMS_VISIBLE ? <p>0420721 · {REPORT[e.reporting0420721]} / 0420722 · {REPORT[e.reporting0420722]}</p> : null}
      {e.problems.map((p, i) => <p key={i} className="text-danger">{p}</p>)}
      {!companyDecision && e.cadence.map(c => <p key={c.ruleId}>{c.label} · {c.due ?? "Загрузите календарь"}{c.calendarVersion ? ` · ${c.calendarVersion}` : ""}</p>)}
    </Panel>
    {e.activities.length > 1 ? <Panel className="grid gap-1 text-sm">
      {e.activities.map(a => <p key={a.profile}>{PROFILES[a.profile]} · {a.floor ? LEVELS[a.floor] : "Уровень не определён"}
        {REPORT_FORMS_VISIBLE ? <>{" · 0420721 "}{REPORT[a.reporting0420721]}{" · 0420722 "}{REPORT[a.reporting0420722]}</> : null}</p>)}
    </Panel> : null}
    {!companyDecision ? <TableWrap><thead><tr><Th>ТПр</Th><Th>Нормативный предел</Th><Th>Порог компании</Th><Th>Основание</Th><Th>BIA · ЦВВ/ЦТВД</Th></tr></thead>
      <tbody>{e.caps.map(c => <tr key={c.code}>
        <Td>{c.code}<span className="block text-xs text-muted">{c.label !== c.code ? c.label : ""}</span></Td>
        <Td>{c.value === null ? CAP[c.status] : `${c.value} мин`}</Td>
        <Td>{input.proposals.find(p => p.code === c.code)?.downtime ?? "—"}</Td>
        <Td>{c.source ? <a href={c.source} rel="noreferrer" target="_blank" className="underline">{c.clause ?? c.ruleId}</a> : "—"}</Td>
        <Td>{bia.filter(b => b.code === c.code).map(b => `${b.rto}/${b.rpo} мин · ${b.processId}`).join(", ") || "—"}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    <details><summary className="cursor-pointer font-medium">Применённые и проверенные правила</summary>
      <TableWrap><thead><tr><Th>Правило</Th><Th>Статус акта</Th><Th>Результат</Th><Th>Интервал</Th></tr></thead>
        <tbody>{e.trace.filter(r => REPORT_FORMS_VISIBLE || !r.id.startsWith("R-REP-0420")).map(r => <tr key={r.id}><Td>
          <a href={r.source} target="_blank" rel="noreferrer" className="underline">{r.id} · {r.clause}</a>
          {r.refs.map(ref => <p key={ref}><a href={ref} target="_blank" rel="noreferrer" className="underline">Подтверждение</a></p>)}
        </Td><Td>{LEGAL[r.legalStatus]}</Td><Td>{OUTCOME[r.outcome]}{r.reason ? ` · ${r.reason}` : ""}</Td><Td>{r.effectiveFrom} — {r.effectiveTo ?? "открыт"}</Td></tr>)}</tbody>
      </TableWrap>
    </details>
  </div>;
}

function DecisionActions({ row, data, run, busy, download }: {
  row: Determination; data: Data; run: Run; busy: boolean; download: (format: "html" | "docx") => void;
}) {
  const [note, setNote] = useState("");
  const [effective, setEffective] = useState(data.today);
  const [pyrusProcess, setPyrusProcess] = useState(row.snapshot.input.processIds[0] ?? "");
  const [pyrusRule, setPyrusRule] = useState(row.snapshot.evaluation.cadence.find(item => item.due)?.ruleId ?? "");
  const [pyrusTask, setPyrusTask] = useState("");
  const [code, setCode] = useState(row.snapshot.input.proposals[0]?.code ?? "");
  const id = useCurrentUserState().user?.id;
  const { rights } = data;
  const canApprove = rights.approve && row.snapshot.input.asOf <= data.today && (rights.allowSelf || !row.contributorIds.includes(id ?? ""));
  const proposal = row.snapshot.input.proposals.find(p => p.code === code);
  const previous = data.previousThresholds.find(t => t.code === code);
  const act = (action: string) => void run({ action, id: row.id, revision: row.revision, note });
  return <div className="mt-4 grid gap-2">
    <p className="text-sm text-muted">Автор · {row.authorLabel}{row.approvedLabel ? ` · Утвердил ${row.approvedLabel} · ${row.approvedAt?.slice(0, 10)}` : ""}</p>
    {row.reviewNote ? <p className="text-sm">{row.reviewNote}</p> : null}
    {row.state === "draft" && rights.edit ? <Button disabled={busy} onClick={() => act("submit")}>Передать на согласование сохранённую версию</Button> : null}
    {row.state === "review" && (rights.edit || rights.approve) ? <>
      <Field label="Комментарий к решению"><TextArea value={note} onChange={e => setNote(e.target.value)} /></Field>
      <div className="flex flex-wrap gap-2">
        {canApprove ? <Button disabled={busy} onClick={() => act("approve")}>Утвердить</Button> : null}
        <Button variant="secondary" disabled={busy || !note.trim()} onClick={() => act("return")}>Вернуть на доработку</Button>
      </div>
    </> : null}
    {row.state === "approved" && rights.edit && row.snapshot.input.proposals.length ? <Panel className="grid gap-2">
      <h3 className="font-medium">Новая версия порогов ОН</h3>
      <p className="text-sm text-muted">Будет создан черновик для отдельного согласования. Утверждённые пороги сохраняются в истории.</p>
      <SelectValue label="Код ТПр" value={code} change={setCode}
        options={Object.fromEntries(row.snapshot.input.proposals.map(p => [p.code, p.code]))} />
      {proposal ? <p className="text-sm">Одно событие: {previous ? `${previous.downtime} → ` : ""}{proposal.downtime} мин ·
        Суммарное время: {previous ? `${previous.total} → ` : ""}{proposal.total} мин ·
        Доля деградации: {previous ? `${previous.degradationPct} → ` : ""}{proposal.degradationPct}%
        {previous && !previous.determinationId ? " · Действующая версия требует сверки с заключением" : ""}
      </p> : null}
      <Field label="Дата начала действия"><TextInput type="date" min={row.snapshot.input.asOf} value={effective} onChange={e => setEffective(e.target.value)} /></Field>
      <Button disabled={busy || !code || !effective} onClick={() => void run({ action: "threshold", id: row.id, code, effective })}>Создать черновик порогов</Button>
    </Panel> : null}
    {row.state === "approved" && data.pyrusEnabled && pyrusProcess && pyrusRule ? <Panel className="grid gap-2">
      <h3 className="font-medium">Сбор фактов в Pyrus</h3>
      <SelectValue label="Процесс" value={pyrusProcess} change={setPyrusProcess} options={Object.fromEntries(data.processes
        .filter(p => row.snapshot.input.processIds.includes(p.id)).map(p => [p.id, p.name]))} />
      <SelectValue label="Срок переоценки" value={pyrusRule} change={setPyrusRule} options={Object.fromEntries(row.snapshot.evaluation.cadence
        .filter(c => c.due).map(c => [c.ruleId, `${c.label} · ${c.due}`]))} />
      <Button variant="secondary" disabled={busy} onClick={async () => {
        const result = await run<{ taskId: string }>({ action: "pyrus-facts", id: row.id, processId: pyrusProcess, ruleId: pyrusRule });
        if (result) setPyrusTask(result.taskId);
      }}>Создать задачу на сбор фактов</Button>
      {pyrusTask ? <p role="status">Задача Pyrus №{pyrusTask}</p> : null}
    </Panel> : null}
    {["approved", "superseded", "scenario"].includes(row.state) ? <div className="flex flex-wrap gap-2">
      <Button variant="secondary" disabled={busy} onClick={() => download("html")}>Заключение HTML</Button>
      <Button variant="secondary" disabled={busy} onClick={() => download("docx")}>Заключение DOCX</Button>
    </div> : null}
  </div>;
}

function OwnerFacts({ data, initialProcess, run, busy }: { data: Data; initialProcess?: string; run: Run; busy: boolean }) {
  const [process, setProcess] = useState(data.processes.some(p => p.id === initialProcess) ? initialProcess! : data.processes[0]?.id ?? "");
  return <Panel className="grid gap-3">
    <h2 className="text-lg font-medium">Факты по вашим процессам</h2>
    <SelectValue label="Процесс" value={process} change={setProcess} options={Object.fromEntries(data.processes.map(p => [p.id, p.name]))} />
    {process ? <OwnerFactForm key={process} data={data} process={process} run={run} busy={busy} /> : <p>Нет назначенных процессов.</p>}
  </Panel>;
}
function OwnerFactForm({ data, process, run, busy }: { data: Data; process: string; run: Run; busy: boolean }) {
  const fact = data.facts.find(f => f.processId === process);
  const [item, setItem] = useState(fact?.evidence.activity ?? activity());
  const [proposal, setProposal] = useState<Proposal | null>(fact?.evidence.proposal ?? null);
  const [saved, setSaved] = useState(false);
  return <div className="grid gap-3">
    <SelectValue label="Вид деятельности" value={item.profile} options={Object.fromEntries(Object.entries(PROFILES).filter(([k]) => k !== "COMBINED"))}
      change={value => { setSaved(false); setItem(activity(value as Activity["profile"])); }} />
    <ActivityForm row={item} asOf={data.today} change={value => { setSaved(false); setItem(value); }} />
    {data.processes.find(p => p.id === process)?.code ? <Check value={proposal !== null}
      change={v => { setSaved(false); setProposal(v ? emptyProposal() : null); }}>Добавить предложение по порогам</Check> : null}
    {proposal ? <ProposalFields row={proposal} change={value => { setSaved(false); setProposal(value); }} /> : null}
    <Button disabled={busy} onClick={async () => { setSaved(!!await run({ action: "facts", processId: process, activity: item, proposal })); }}>Сохранить факты</Button>
    {saved ? <p role="status">Факты сохранены.</p> : null}
  </div>;
}

function PackSettings({ data, run, busy }: { data: Data; run: Run; busy: boolean }) {
  const [json, setJson] = useState("");
  const [version, setVersion] = useState("");
  const [calendarYear, setCalendarYear] = useState(String(Number(data.today.slice(0, 4)) + 1));
  const [calendarVersion, setCalendarVersion] = useState("");
  const [calendarSource, setCalendarSource] = useState("");
  const [workingDays, setWorkingDays] = useState("");
  const [role, setRole] = useState(data.rights.approverRole);
  const [allowSelf, setAllowSelf] = useState(data.rights.allowSelf);
  const [invalid, setInvalid] = useState(false);
  return <Panel><details><summary className="cursor-pointer font-medium">Пакеты правил и производственные календари</summary>
    <div className="mt-3 grid gap-2">
      {data.packs.map(pack => <div key={pack.version} className="flex flex-wrap items-center gap-2 text-sm">
        <span>{pack.version} · {pack.verifiedAt ? `Проверен · ${pack.verifiedAt.slice(0, 10)}` : "На проверке"}</span>
        {data.rights.approve && !pack.verifiedAt ? <Button variant="secondary" disabled={busy} onClick={() => void run({ action: "verify-pack", version: pack.version })}>Подтвердить версию</Button> : null}
        {data.rights.admin ? <Button variant="secondary" onClick={() => setJson(JSON.stringify(pack.rules, null, 2))}>Скопировать правила в форму</Button> : null}
        <details><summary className="cursor-pointer underline">Правила</summary><ul className="grid gap-1">
          {pack.rules.map(r => <li key={r.id}><a href={r.source} target="_blank" rel="noreferrer" className="underline">{r.id} · {r.clause}</a>
            {" · "}{LEGAL[r.legalStatus]}{" · "}{r.effectiveFrom}{r.effectiveTo ? ` — ${r.effectiveTo}` : ""}</li>)}
        </ul></details>
      </div>)}
      {data.calendars.map(c => <p key={c.version} className="text-sm">{c.year} · {c.version} · <a href={c.source} className="underline" target="_blank" rel="noreferrer">Источник</a></p>)}
      {data.rights.admin ? <>
        <h3 className="mt-3 font-medium">Загрузить версию правил</h3>
        <Field label="Номер новой версии"><TextInput value={version} onChange={e => setVersion(e.target.value)} /></Field>
        <Field label="Правила JSON"><TextArea rows={6} value={json} onChange={e => { setInvalid(false); setJson(e.target.value); }} /></Field>
        {invalid ? <ErrorNote message="Проверьте формат JSON" /> : null}
        <Button variant="secondary" disabled={busy || !json.trim() || !version.trim()} onClick={() => {
          let rules; try { rules = JSON.parse(json); } catch { setInvalid(true); return; }
          void run({ action: "pack", pack: { version, rules } });
        }}>Загрузить на проверку</Button>
        <h3 className="mt-3 font-medium">Добавить производственный календарь РФ</h3>
        <Field label="Год"><TextInput type="number" value={calendarYear} onChange={e => setCalendarYear(e.target.value)} /></Field>
        <Field label="Версия календаря"><TextInput value={calendarVersion} onChange={e => setCalendarVersion(e.target.value)} /></Field>
        <Field label="Ссылка на источник"><TextInput type="url" value={calendarSource} onChange={e => setCalendarSource(e.target.value)} /></Field>
        <Field label="Рабочие дни" hint="Одна дата YYYY-MM-DD на строку."><TextArea rows={4} value={workingDays} onChange={e => setWorkingDays(e.target.value)} /></Field>
        <Button variant="secondary" disabled={busy} onClick={() => void run({ action: "calendar", calendar: {
          year: Number(calendarYear), version: calendarVersion, source: calendarSource, workingDays: lines(workingDays),
        } })}>Сохранить календарь</Button>
        <h3 className="mt-3 font-medium">Согласование заключений</h3>
        <SelectValue label="Утверждающая роль" value={role} change={v => setRole(v as typeof role)} options={{ eio: "ЕИО", sur_head: "Руководитель СУРиВК" }} />
        <Check value={allowSelf} change={setAllowSelf}>Разрешить утверждающему подписывать своё заключение</Check>
        <Button variant="secondary" disabled={busy} onClick={() => void run({ action: "config", role, allowSelf })}>Сохранить настройки</Button>
      </> : null}
    </div>
  </details></Panel>;
}
