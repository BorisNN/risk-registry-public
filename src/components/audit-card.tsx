import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { ArchiveButton } from "@/components/archive-button";
import { Button, Field, SelectInput, TextArea, TextInput } from "@/components/ui";
import { approveAuditPlan, archiveRecord, changeAuditPlan, getAuditTestOptions, recordPlanCheck, refillPlanControls, startAuditPlan } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import type { AuditPlan, AuditPlanItem, UniverseRow } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";
import { formatDateTime, isTest, processScore, todayMsk } from "@/lib/registry/audit-view";

const CHECKS = ["", "Проверен", "Не проверялся"];
const SCORES = [{ value: "0", label: "0 — работает" }, { value: "1", label: "1 — работает частично" }, { value: "2", label: "2 — не работает" }];

/** Карточка одной проверки: сроки, жизненный цикл, тесты и результаты. Используется на карте проверок и на странице проверки. */
export function AuditCard({ plan, universe, canPlan, canReview, link = true }: { plan: AuditPlan; universe: UniverseRow[]; canPlan: boolean; canReview: boolean; link?: boolean }) {
  const refresh = useRefresh();
  const today = todayMsk();
  return (
    <article className="grid gap-3 border-t border-line pt-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg">{link ? <Link data-card-navigation="related" to="/audits/$id" params={{ id: plan.id }} className="underline-offset-2 hover:underline">{plan.name}</Link> : plan.name}</h3>
        <span className="text-sm text-muted">{plan.status} · {plan.period}</span>
      </div>
      <p className="text-sm">
        {plan.isUnplanned ? "Внеплановая проверка" : plan.programId ? "Плановая проверка" : "Проверка вне годового плана"}{plan.programId ? <> · <Link to="/plan" search={{ id: plan.programId }} className="underline-offset-2 hover:underline">годовой план {plan.programId}</Link></> : null}{(plan.lines ?? []).length ? <> · из плана: {(plan.lines ?? []).map((line, index) => <span key={line.id}>{index ? ", " : ""}<Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(line.id) }} className="underline-offset-2 hover:underline">{line.code ? `${line.code} · ` : ""}{line.name}</Link></span>)}</> : null} · Плановое начало {plan.plannedStartOn ?? "не задан"} · {plan.startedOn ? `Начата ${plan.startedOn}` : plan.plannedStartOn && plan.plannedStartOn < today ? "Начало просрочено" : "Не начата"}
      </p>
      <p className="text-sm">Срок завершения {plan.dueOn ?? "не задан"} · {plan.completedOn ? `Завершена ${plan.completedOn}` : plan.dueOn && plan.dueOn < today ? "Завершение просрочено" : "Открыта"}</p>
      <PlanLifecycle plan={plan} canPlan={canPlan} canReview={canReview} />
      {canPlan && plan.status === "Утверждён" && !plan.startedOn ? (
        <Button variant="secondary" onClick={async () => {
          try {
            await startAuditPlan({ data: plan.id });
            await refresh();
          } catch (error) {
            toast.error(messageOf(error));
          }
        }}>Начать проверку</Button>
      ) : null}
      <StageBar plan={plan} />
      <TestPlanSection plan={plan} universe={universe} canPlan={canPlan} />
      {plan.startedOn ? <ResultsSection plan={plan} canPlan={canPlan} /> : null}
      <div className="flex flex-wrap gap-2">
        {canReview && plan.status !== "Утверждён" ? (
          <Button
            variant="secondary"
            onClick={async () => {
              try {
                await approveAuditPlan({ data: plan.id });
                await refresh();
                toast.success("План тестирования утверждён руководителем СУРиВК.");
              } catch (error) {
                toast.error(messageOf(error));
              }
            }}
          >
            Утвердить план тестирования
          </Button>
        ) : null}
        {canPlan && plan.status !== "Утверждён" ? (
          <ArchiveButton
            title={`Убрать в архив план «${plan.name}»?`}
            onConfirm={async () => {
              await archiveRecord({ data: { kind: "plan", id: plan.id } });
              await refresh();
              toast.success("Черновик в архиве. Вернуть его можно в разделе «Роли».");
            }}
          />
        ) : null}
      </div>
    </article>
  );
}

function PlanLifecycle({ plan, canPlan, canReview }: { plan: AuditPlan; canPlan: boolean; canReview: boolean }) {
  const change = usePlanChange();
  const [start, setStart] = useState(plan.plannedStartOn ?? "");
  const [due, setDue] = useState(plan.dueOn ?? "");
  const [note, setNote] = useState("");
  return <>
    {canPlan && !plan.completedOn ? <details className="grid gap-2">
      <summary>Перенести сроки</summary>
      <Field label="Новая дата начала"><TextInput type="date" value={start} onChange={(event) => setStart(event.target.value)} /></Field>
      <Field label="Новый срок"><TextInput type="date" value={due} min={start} onChange={(event) => setDue(event.target.value)} /></Field>
      <Field label="Причина"><TextInput value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <Button disabled={!start || !due || due < start || !note.trim()} onClick={async () => {
        if (await change({ planId: plan.id, action: "reschedule", start, due, note })) setNote("");
      }}>Записать перенос</Button>
    </details> : null}
    {plan.scheduleHistory.length ? <details><summary>История переносов</summary><ul>
      {plan.scheduleHistory.map((entry, index) => <li key={index}>{entry.start ?? "—"} / {entry.due ?? "—"} → {entry.newStart} / {entry.newDue} · {entry.note} · {entry.actor}</li>)}
    </ul></details> : null}
    {plan.reviewNote ? <p className="text-sm text-danger">Возвращено на доработку: {plan.reviewNote}</p> : null}
    {plan.submittedOn && !plan.completedOn ? <p className="text-sm">Результаты на согласовании у руководителя СУРиВК. Редактирование приостановлено.</p> : null}
    {canPlan && plan.startedOn && !plan.completedOn && !plan.submittedOn ? <Button variant="secondary" onClick={() => {
      void change({ planId: plan.id, action: "submit" });
    }}>Передать результаты на согласование</Button> : null}
    {canReview && plan.submittedOn && !plan.completedOn ? <div className="grid gap-2">
      <Button onClick={() => { void change({ planId: plan.id, action: "complete" }); }}>Согласовать результаты и завершить проверку</Button>
      <Field label="Замечания руководителя"><TextArea value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <Button variant="secondary" disabled={!note.trim()} onClick={() => { void change({ planId: plan.id, action: "return", note }); }}>Вернуть на доработку</Button>
    </div> : null}
  </>;
}

/** Этапы тематической проверки: план тестирования → утверждение → результаты → согласование итогов. */
function StageBar({ plan }: { plan: AuditPlan }) {
  const stage = plan.completedOn ? 4 : plan.submittedOn ? 3 : plan.startedOn ? 2 : plan.status === "Утверждён" ? 1 : 0;
  const steps = ["План тестирования", "Утверждён, можно начинать", "Внесение результатов и рекомендаций", "Итоги у руководителя", "Завершена"];
  const hints = [
    "По каждому процессу выберите тестируемые контроли из базы или добавьте произвольные тесты, опишите задачу, методы, источники, выборку и исполнителя. Затем руководитель СУРиВК утверждает план тестирования.",
    "План тестирования утверждён. Начните проверку — откроется шаг внесения результатов.",
    "Внесите результаты по каждому тесту (кто и когда внёс — запоминается) и создайте рекомендации по замечаниям. Затем передайте итоги на согласование.",
    "Итоги у руководителя СУРиВК. Редактирование приостановлено.",
    "Проверка завершена, оценка контрольной среды зафиксирована.",
  ];
  return (
    <div className="grid gap-1">
      <ol className="flex flex-wrap gap-2 text-xs" aria-label="Этапы проверки">
        {steps.map((step, index) => (
          <li key={step} className={`rounded-sm border px-2 py-1 ${index === stage ? "border-accent bg-accent-soft font-medium" : index < stage ? "border-line text-muted" : "border-line"}`}>
            {index + 1}. {step}
          </li>
        ))}
      </ol>
      <p className="text-sm text-muted">{hints[stage]}</p>
    </div>
  );
}

function usePlanChange() {
  const refresh = useRefresh();
  return async (data: Parameters<typeof changeAuditPlan>[0]["data"], done?: string) => {
    try {
      await changeAuditPlan({ data });
      await refresh();
      if (done) toast.success(done);
      return true;
    } catch (error) {
      toast.error(messageOf(error));
      return false;
    }
  };
}

function missingDesign(item: AuditPlanItem) {
  return [
    item.objective?.trim() ? "" : "задача",
    (item.methods ?? []).length ? "" : "метод",
    item.performerId ? "" : "исполнитель",
  ].filter(Boolean);
}

/** План тестирования по каждому процессу проверки: контроли из базы, произвольные тесты и их описание. */
function TestPlanSection({ plan, universe, canPlan }: { plan: AuditPlan; universe: UniverseRow[]; canPlan: boolean }) {
  const refresh = useRefresh();
  const draft = plan.status === "Черновик";
  const options = useAuthedQuery(["audit-test-options", plan.id], () => getAuditTestOptions({ data: plan.id }));
  const heads = plan.items.filter((item) => !isTest(item));
  const tests = plan.items.filter((item) => isTest(item) && item.included);
  const incomplete = tests.filter((item) => missingDesign(item).length).length;
  return (
    <section className="grid gap-3" aria-label="План тестирования">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-lg">План тестирования по процессам</h4>
        <span className="text-sm text-muted">Тестов: {tests.length}{draft && incomplete ? ` · не заполнено: ${incomplete}` : ""}</span>
      </div>
      {heads.map((head) => {
        const rows = plan.items.filter((row) => row.processId === head.processId && isTest(row));
        const base = options.data?.processes.find((row) => row.processId === head.processId)?.controls ?? [];
        const available = base.filter((control) => !rows.some((row) => row.controlId === control.id && row.included));
        return (
          <div key={head.id} className="grid gap-2 rounded-lg border border-line p-3">
            {head.partialScope ? <p className="text-sm text-muted">Частичная проверка: {head.partialScope}</p> : null}
            <p className="font-medium">{head.processName} <span className="text-sm font-normal text-muted">· остаточный риск {head.residual || "—"} · риск контрольной среды {processScore(plan.items, head.processId)}</span></p>
            {(universe.find((row) => row.processId === head.processId)?.incidentCount ?? 0) > head.incidentCount ? (
              <p className="text-sm text-danger">Число инцидентов выросло после включения процесса в проверку. Рассмотрите пересмотр тестов.</p>
            ) : null}
            {rows.length ? rows.map((row) => (
              <TestDesign key={row.id} item={row} plan={plan} canEdit={canPlan && draft} performers={options.data?.performers ?? []} methods={options.data?.methods ?? []} />
            )) : <p className="text-sm text-muted">Тестов по процессу пока нет.</p>}
            {canPlan && draft ? (
              <div className="grid gap-2 border-t border-line pt-2">
                <p className="text-sm font-medium">Добавить тест по процессу</p>
                {available.length ? <AddBaseControl planId={plan.id} processId={head.processId} controls={available} /> : (
                  <p className="text-sm text-muted">{base.length ? "Все контроли процесса из базы уже в плане." : options.isPending ? "Загружаем контроли процесса…" : "На рисках процесса нет контролей в базе."}</p>
                )}
                <AddPlanTest planId={plan.id} processId={head.processId} />
                {available.length > 1 ? (
                  <Button variant="ghost" className="justify-self-start" onClick={async () => {
                    try {
                      const done = await refillPlanControls({ data: { planId: plan.id, processId: head.processId } });
                      await refresh();
                      toast.success(done.added ? `Добавлено контролей: ${done.added}` : "Новых контролей для этого процесса нет");
                    } catch (error) {
                      toast.error(messageOf(error));
                    }
                  }}>Добавить все контроли процесса из базы</Button>
                ) : null}
              </div>
            ) : null}
          </div>
        );
      })}
    </section>
  );
}

function AddBaseControl({ planId, processId, controls }: { planId: string; processId: string; controls: { id: string; name: string }[] }) {
  const change = usePlanChange();
  const [controlId, setControlId] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Контроль из базы">
        <SelectInput value={controlId} onChange={(event) => setControlId(event.target.value)}>
          <option value="">Выберите контроль</option>
          {controls.map((control) => <option key={control.id} value={control.id}>{control.name}</option>)}
        </SelectInput>
      </Field>
      <Button variant="secondary" disabled={!controlId} onClick={async () => {
        if (await change({ planId, processId, action: "add-control", controlId }, "Контроль добавлен в тесты")) setControlId("");
      }}>Добавить в тесты</Button>
    </div>
  );
}

function AddPlanTest({ planId, processId }: { planId: string; processId: string }) {
  const change = usePlanChange();
  const [note, setNote] = useState("");
  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field label="Произвольный тест"><TextInput placeholder="Например: сверка авансовых отчётов с первичными документами" value={note} onChange={(event) => setNote(event.target.value)} /></Field>
      <Button variant="secondary" disabled={!note.trim()} onClick={async () => {
        if (await change({ planId, processId, action: "add-test", note }, "Тест добавлен")) setNote("");
      }}>Добавить тест</Button>
    </div>
  );
}

/** Описание теста: задача проверки, методы (с подсказками), источники информации, выборка, исполнитель. */
function TestDesign({ item, plan, canEdit, performers, methods }: {
  item: AuditPlanItem; plan: AuditPlan; canEdit: boolean;
  performers: { id: string; label: string }[]; methods: { name: string; hint: string }[];
}) {
  const change = usePlanChange();
  const [objective, setObjective] = useState(item.objective ?? "");
  const [picked, setPicked] = useState<string[]>(item.methods ?? []);
  const [sources, setSources] = useState(item.sources ?? "");
  const [sample, setSample] = useState(item.sample ?? "");
  const [performerId, setPerformerId] = useState(item.performerId ?? "");
  const [busy, setBusy] = useState(false);
  const missing = missingDesign(item);
  const dirty = objective !== (item.objective ?? "") || picked.join("|") !== (item.methods ?? []).join("|") || sources !== (item.sources ?? "")
    || sample !== (item.sample ?? "") || performerId !== (item.performerId ?? "");
  const title = item.testName || item.controlName;
  if (!canEdit) {
    return (
      <div className={`grid gap-1 rounded-sm border border-line p-3 text-sm ${item.included ? "" : "opacity-60"}`}>
        <p className="font-medium">{title} <span className="font-normal text-muted">· {item.controlId ? "контроль из базы" : "произвольный тест"}{item.critical ? " · критичный" : ""}{item.included ? "" : " · исключён"}</span></p>
        <p><span className="text-muted">Задача проверки:</span> {item.objective || "—"}</p>
        <p><span className="text-muted">Методы:</span> {(item.methods ?? []).join(", ") || "—"}</p>
        <p><span className="text-muted">Источники информации:</span> {item.sources || "—"}</p>
        <p><span className="text-muted">Выборка:</span> {item.sample || "—"}</p>
        <p><span className="text-muted">Исполнитель:</span> {item.performerLabel || "—"}</p>
      </div>
    );
  }
  return (
    <details className="grid gap-2 rounded-sm border border-line p-3" open={item.included && missing.length > 0}>
      <summary className="cursor-pointer text-sm">
        <span className="font-medium">{title}</span>
        <span className="text-muted"> · {item.controlId ? "контроль из базы" : "произвольный тест"}{item.critical ? " · критичный" : ""}{item.included ? "" : " · исключён"}</span>
        {item.included && missing.length ? <span className="text-danger"> · не заполнено: {missing.join(", ")}</span> : null}
        {item.included && !missing.length ? <span className="text-muted"> · {(item.methods ?? []).join(", ")} · {item.performerLabel}</span> : null}
      </summary>
      <div className="mt-2 grid gap-3">
        <div className="flex flex-wrap gap-4 text-sm">
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={item.included} onChange={(event) =>
            void change({ planId: plan.id, action: "include", itemId: item.id, included: event.target.checked })} /> Включён в план тестирования</label>
          <label className="flex items-center gap-2"><input type="checkbox" className="size-4" checked={item.critical} onChange={(event) =>
            void change({ planId: plan.id, action: "critical", itemId: item.id, included: event.target.checked })} /> Критичный тест</label>
        </div>
        <Field label="Задача проверки" hint="Конкретная цель на этом участке. Например: убедиться, что выданные под отчёт суммы подтверждены первичными документами и отражены в учёте верно.">
          <TextArea value={objective} onChange={(event) => setObjective(event.target.value)} />
        </Field>
        <fieldset className="grid gap-2">
          <legend className="text-sm font-medium">Метод проверки (аудиторская процедура) — один или несколько</legend>
          {methods.map((method) => (
            <label key={method.name} className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-1 size-4" checked={picked.includes(method.name)}
                onChange={() => setPicked((current) => current.includes(method.name) ? current.filter((name) => name !== method.name) : [...current, method.name])} />
              <span>{method.name}<span className="block text-xs text-muted">{method.hint}</span></span>
            </label>
          ))}
        </fieldset>
        <Field label="Источники информации" hint="Документы, регистры, системы, сотрудники.">
          <TextArea value={sources} onChange={(event) => setSources(event.target.value)} />
        </Field>
        <Field label="Выборка" hint="Объём и принцип отбора, период.">
          <TextArea value={sample} onChange={(event) => setSample(event.target.value)} />
        </Field>
        <Field label="Исполнитель теста">
          <SelectInput value={performerId} onChange={(event) => setPerformerId(event.target.value)}>
            <option value="">Не назначен</option>
            {performers.map((performer) => <option key={performer.id} value={performer.id}>{performer.label}</option>)}
          </SelectInput>
        </Field>
        <Button variant="secondary" className="justify-self-start" disabled={busy || !dirty} onClick={async () => {
          setBusy(true);
          await change({ planId: plan.id, action: "design", itemId: item.id, objective, methods: picked, sources, sample, performerId }, "Описание теста сохранено");
          setBusy(false);
        }}>{busy ? "Сохранение…" : "Сохранить описание теста"}</Button>
      </div>
    </details>
  );
}

/** Отдельный шаг после начала проверки: результаты по каждому тесту. */
function ResultsSection({ plan, canPlan }: { plan: AuditPlan; canPlan: boolean }) {
  const heads = plan.items.filter((item) => !isTest(item));
  const done = plan.items.filter((item) => isTest(item) && item.included && item.checked).length;
  const total = plan.items.filter((item) => isTest(item) && item.included).length;
  return (
    <section className="grid gap-3" aria-label="Результаты тестов">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 className="text-lg">Результаты тестов</h4>
        <span className="text-sm text-muted">Внесено: {done} из {total}</span>
      </div>
      {heads.map((head) => {
        const rows = plan.items.filter((row) => row.processId === head.processId && isTest(row) && row.included);
        if (!rows.length) return null;
        return (
          <div key={head.id} className="grid gap-2">
            <p className="font-medium">{head.processName}</p>
            {rows.map((row) => <TestResult key={row.id} item={row} plan={plan} canPlan={canPlan} />)}
          </div>
        );
      })}
    </section>
  );
}

function TestResult({ item, plan, canPlan }: { item: AuditPlanItem; plan: AuditPlan; canPlan: boolean }) {
  const refresh = useRefresh();
  const canRecord = Boolean(canPlan && plan.startedOn && !plan.completedOn && !plan.submittedOn && item.included);
  const [checked, setChecked] = useState(item.checked || "");
  const [score, setScore] = useState(item.score === null ? "" : String(item.score));
  const [method, setMethod] = useState(item.method ?? "");
  const [evidence, setEvidence] = useState(item.evidence ?? "");
  const [result, setResult] = useState(item.result ?? "");
  const [busy, setBusy] = useState(false);
  return (
    <div className="grid gap-2 rounded-sm border border-line p-3">
      <p className="text-sm font-medium">{item.testName || item.controlName}{item.critical ? <span className="font-normal text-muted"> · критичный</span> : null}</p>
      <p className="text-xs text-muted">Задача: {item.objective || "—"} · методы: {(item.methods ?? []).join(", ") || "—"} · выборка: {item.sample || "—"} · исполнитель: {item.performerLabel || "—"}</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Отметка">
          <SelectInput value={checked} disabled={!canRecord} onChange={(event) => setChecked(event.target.value)}>
            {CHECKS.map((option) => <option key={option || "empty"} value={option}>{option || "Не отмечено"}</option>)}
          </SelectInput>
        </Field>
        {checked === "Проверен" ? (
          <Field label="Оценка (шкала 0–2)">
            <SelectInput value={score} disabled={!canRecord} onChange={(event) => setScore(event.target.value)}>
              <option value="">Выберите оценку</option>
              {SCORES.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </SelectInput>
          </Field>
        ) : null}
      </div>
      {checked === "Проверен" ? (
        <>
          <Field label="Как проверяли" hint="Что сделали фактически: процедуры, объём выборки, период."><TextArea value={method} disabled={!canRecord} onChange={(event) => setMethod(event.target.value)} /></Field>
          <Field label="Доказательства" hint="Ссылки, номера документов, рабочие файлы."><TextArea value={evidence} disabled={!canRecord} onChange={(event) => setEvidence(event.target.value)} /></Field>
        </>
      ) : null}
      <Field label={checked === "Не проверялся" ? "Причина пропуска" : "Результат и комментарий"}>
        <TextArea value={result} disabled={!canRecord} onChange={(event) => setResult(event.target.value)} />
      </Field>
      {item.resultAt ? <p className="text-xs text-muted">Внёс {item.resultByLabel || "—"} {formatDateTime(item.resultAt)}</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        {canRecord ? (
          <Button variant="secondary" disabled={busy} onClick={async () => {
            setBusy(true);
            try {
              await recordPlanCheck({ data: { itemId: item.id, checked, result, method, evidence, score: score === "" ? null : Number(score) } });
              await refresh();
              toast.success("Результат записан");
            } catch (error) {
              toast.error(messageOf(error));
            } finally {
              setBusy(false);
            }
          }}>Записать результат</Button>
        ) : null}
        {canPlan && item.checked === "Проверен" && item.score !== null && item.score > 0 ? (
          <Link to="/recommendations" search={{ processId: item.processId, testId: item.id, auditId: plan.id }} className="text-sm underline-offset-2 hover:underline">Создать рекомендацию по тесту</Link>
        ) : null}
      </div>
    </div>
  );
}
