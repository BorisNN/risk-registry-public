import { canAccessAuditPlan } from "@/lib/registry/access";
import { useEffect, useMemo, useRef, useState } from "react";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { toast } from "sonner";
import { LineProgressBadge, linkClass } from "@/components/plan-lines";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, PageHeader, PageSkeleton, Panel, TableWrap, Td, TextInput, Th } from "@/components/ui";
import { createAuditPlan, getAccess, listPlannableLines } from "@/lib/registry/api";
import { monthRange } from "@/lib/registry/audit/progress";
import { messageOf } from "@/lib/registry/format";
import type { PlannableProgram } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/audits/new")({
  validateSearch: (search: Record<string, unknown>): { lines?: string } => ({
    lines: typeof search.lines === "string" || typeof search.lines === "number" ? String(search.lines) : undefined,
  }),
  component: () => (
    <Shell>
      <ThematicScreen />
    </Shell>
  ),
});

function newRequestKey() {
  return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

function pad(value: number) {
  return String(value).padStart(2, "0");
}

function monthStart(year: number, month: number) {
  return `${year}-${pad(month)}-01`;
}

function monthEnd(year: number, month: number) {
  return `${year}-${pad(month)}-${pad(new Date(Date.UTC(year, month, 0)).getUTCDate())}`;
}

type Line = PlannableProgram["lines"][number];

/** Планирование тематической проверки из одной или нескольких утверждённых строк годового плана. */
function ThematicScreen() {
  const search = Route.useSearch();
  const plannable = useAuthedQuery(["plannable-lines"], () => listPlannableLines());
  const access = useAuthedQuery(["access"], () => getAccess());
  const canPlan = canAccessAuditPlan(access.data, "act.plan");
  const initial = useMemo(() => (search.lines ?? "").split(",").map(Number).filter((n) => Number.isInteger(n) && n > 0), [search.lines]);
  const [creating, setCreating] = useState(initial.length > 0);
  if (plannable.isPending) return <PageSkeleton />;
  if (plannable.isError) return <ErrorNote message={messageOf(plannable.error)} onRetry={() => plannable.refetch()} />;
  const programs = plannable.data ?? [];
  const program = programs.find((row) => row.lines.some((line) => initial.includes(Number(line.id)))) ?? programs[0];
  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="Работа СУР"
        title="Тематические проверки"
        lede="Список проверок по строкам годового плана. Новая проверка создаётся отдельно и только из утверждённого плана. Исторические проверки открываются по ссылке, даже если новый план ещё не утверждён."
        actions={
          <span className="flex flex-wrap gap-2">
            {program ? <Link to="/plan" search={{ id: program.id }} className={`inline-flex h-11 items-center text-sm ${linkClass}`}>К годовому плану</Link> : <Link to="/plan" className={`inline-flex h-11 items-center text-sm ${linkClass}`}>Годовой план</Link>}
            {program && canPlan && !creating ? <Button onClick={() => setCreating(true)}>Создать</Button> : null}
          </span>
        }
      />
      {!program ? (
        <EmptyState title="Новую проверку создать нельзя" body="Нет утверждённого годового плана. Уже созданные тематические проверки остаются в карточках и в годовом плане." action={<Link to="/plan">Годовой план</Link>} />
      ) : (
        <>
          <LinesOverview program={program} canPlan={canPlan} />
          {creating ? <ThematicForm key={`${program.id}:${initial.join(",")}`} program={program} initial={initial} canPlan={canPlan} /> : (
            <p className="text-sm text-muted">{canPlan ? "Создание не открыто. Нажмите «Создать», когда нужно запланировать проверку по строке." : "Планирует проверки сотрудник или руководитель СУРиВК."}</p>
          )}
        </>
      )}
    </div>
  );
}

function ThematicForm({ program, initial, canPlan }: { program: PlannableProgram; initial: number[]; canPlan: boolean }) {
  const navigate = useNavigate();
  const refresh = useRefresh();
  const lines = program.lines.filter((line) => !line.removedInCorrection);
  const [chosen, setChosen] = useState<number[]>(() => initial.filter((id) => lines.some((line) => Number(line.id) === id)));
  // Выбранная область: процессы. По умолчанию — те, что ещё не взяты другими проверками строки.
  const [scope, setScope] = useState<string[]>([]);
  const [name, setName] = useState("");
  const [start, setStart] = useState("");
  const [due, setDue] = useState("");
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [requestKey, setRequestKey] = useState(newRequestKey);
  const selected = lines.filter((line) => chosen.includes(Number(line.id)));
  const processes = useMemo(() => {
    const map = new Map<string, { id: string; name: string; lines: string[]; covered: boolean }>();
    for (const line of selected) {
      for (const process of line.processes) {
        const entry = map.get(process.id) ?? { id: process.id, name: process.name, lines: [], covered: false };
        entry.lines.push(line.code || line.name);
        if (!line.progress.uncovered.includes(process.name || process.id)) entry.covered = true;
        map.set(process.id, entry);
      }
    }
    return [...map.values()];
  }, [selected]);
  const selectedKey = chosen.join(",");
  useEffect(() => {
    setScope(processes.filter((process) => !process.covered).map((process) => process.id));
    if (selected.length) {
      setName(selected.length === 1 ? `${selected[0].code ? `${selected[0].code} · ` : ""}${selected[0].name}` : selected.map((line) => line.code || line.name).join(" + "));
      setStart(monthStart(program.year, Math.min(...selected.map((line) => line.startMonth))));
      setDue(monthEnd(program.year, Math.max(...selected.map((line) => line.endMonth))));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedKey]);

  function toggleProcess(id: string) {
    setScope((current) => current.includes(id) ? current.filter((value) => value !== id) : [...current, id]);
  }

  const picked = scope;
  const emptyLines = selected.filter((line) => !line.processes.some((process) => picked.includes(process.id)));
  const ready = canPlan && selected.length && picked.length && !emptyLines.length && name.trim() && start && due && due >= start;

  async function create() {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    try {
      const created = await createAuditPlan({ data: {
        name, lineIds: chosen, plannedStartOn: start, dueOn: due, requestKey,
        scope: picked.map((processId) => ({ processId, controlIds: [] })),
      } });
      setRequestKey(newRequestKey());
      await refresh();
      toast.success("Тематическая проверка запланирована. Выберите тесты по каждому процессу и передайте план тестирования на утверждение.");
      await navigate({ to: "/audits/$id", params: { id: created.id } });
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  }

  return (
    <>
      <Panel className="grid gap-3">
        <h2 className="text-xl">1. Проверка из годового плана · {program.title}</h2>
        <p className="text-sm text-muted">Отметьте утверждённую проверку плана. Можно отметить несколько или разделить одну на несколько тематических проверок: уже взятые процессы отмечены ниже.</p>
        <ul className="grid gap-2">
          {lines.map((line: Line) => (
            <li key={line.id} className="flex flex-wrap items-start gap-3 border-t border-line pt-2">
              <label className="flex flex-1 items-start gap-2">
                <input type="checkbox" className="mt-1 size-4" aria-label={line.name} checked={chosen.includes(Number(line.id))} disabled={!canPlan}
                  onChange={() => setChosen((current) => current.includes(Number(line.id)) ? current.filter((id) => id !== Number(line.id)) : [...current, Number(line.id)])} />
                <span>
                  <span className="font-medium">{line.code || line.position} · {line.name}</span>
                  <span className="block text-xs text-muted">{monthRange(line.startMonth, line.endMonth)} {program.year} · процессов: {line.processes.length}{line.kind === "unplanned" ? " · внеплановая" : ""}</span>
                </span>
              </label>
              <LineProgressBadge progress={line.progress} />
              <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(line.id) }} className={`text-sm ${linkClass}`}>Карточка</Link>
            </li>
          ))}
        </ul>
        {!lines.length ? <p className="text-sm text-muted">В утверждённой версии нет проверок.</p> : null}
      </Panel>
      {selected.length ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">2. Процессы проверки</h2>
          <p className="text-sm text-muted">Только процессы выбранной проверки плана. Снимите отметку, чтобы оставить процесс на другую тематическую проверку. Контроли и тесты выбираются после создания — по каждому процессу.</p>
          <ul className="grid gap-3 text-sm">
            {processes.map((process) => (
              <li key={process.id}>
                <label className="flex items-start gap-2">
                  <input type="checkbox" className="mt-1 size-4" aria-label={process.name} checked={scope.includes(process.id)}
                    onChange={() => toggleProcess(process.id)} />
                  <span>
                    <span className="font-medium">{process.name}</span>
                    <span className="block text-xs text-muted">Из плана: {process.lines.join(", ")}{process.covered ? " · уже есть в другой проверке" : ""}</span>
                  </span>
                </label>
              </li>
            ))}
          </ul>
          {emptyLines.length ? <p className="text-sm text-danger">Из {emptyLines.map((line) => `${line.code} «${line.name}»`).join(", ")} не выбрано ни одного процесса — снимите отметку проверки или выберите процессы.</p> : null}
        </Panel>
      ) : null}
      {selected.length ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">3. Название и точные даты проверки</h2>
          <Field label="Название тематической проверки"><TextInput value={name} onChange={(event) => setName(event.target.value)} /></Field>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Начало"><TextInput type="date" value={start} onChange={(event) => setStart(event.target.value)} /></Field>
            <Field label="Завершение"><TextInput type="date" value={due} min={start} onChange={(event) => setDue(event.target.value)} /></Field>
          </div>
          <p className="text-sm text-muted">Даты предложены по плановым месяцам: {selected.map((line) => `${line.code || ""} «${line.name}» — ${monthRange(line.startMonth, line.endMonth)} ${program.year}`).join("; ")}.</p>
          <Button disabled={busy || !ready} onClick={() => void create()}>{busy ? "Создание…" : "Запланировать проверку"}</Button>
        </Panel>
      ) : null}
    </>
  );
}

/** Вкладка «Тематические проверки»: проверки годового плана и их тематические проверки. Обычно одна строка — одна проверка. */
function LinesOverview({ program, canPlan }: { program: PlannableProgram; canPlan: boolean }) {
  const navigate = useNavigate();
  const lines = program.lines.filter((line) => !line.removedInCorrection);
  if (!lines.length) return null;
  return (
    <Panel className="grid gap-3">
      <h2 className="text-xl">План проверок {program.year}</h2>
      <p className="text-sm text-muted">Откройте тематическую проверку, чтобы по каждому процессу выбрать тестируемые контроли или произвольные тесты, способ проверки и исполнителя, затем внести результаты и рекомендации.</p>
      <TableWrap>
        <thead><tr><Th>№</Th><Th>Проверка</Th><Th>Месяцы</Th><Th>Тематическая проверка</Th><Th>Действия</Th></tr></thead>
        <tbody>
          {lines.map((line) => (
            <tr key={line.id}>
              <Td className="whitespace-nowrap tabular-nums font-medium">{line.code || line.position}</Td>
              <Td><Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(line.id) }} className={linkClass}>{line.name}</Link></Td>
              <Td className="whitespace-nowrap">{monthRange(line.startMonth, line.endMonth)} {program.year}</Td>
              <Td>
                {line.progress.audits.length ? line.progress.audits.map((audit) => (
                  <Link key={audit.id} to="/audits/$id" params={{ id: audit.id }} className={`block text-sm ${linkClass}`}>{audit.name} · {audit.stage}</Link>
                )) : <span className="text-sm text-muted">Тематическая проверка не создана</span>}
              </Td>
              <Td>
                {canPlan && line.progress.state !== "Выполнена" && (line.progress.uncovered.length || !line.progress.audits.length) ? (
                  <Button variant="secondary" onClick={() => void navigate({ to: "/audits/new", search: { lines: String(line.id) } })}>
                    {line.progress.audits.length ? "Ещё проверка по остатку" : "Запланировать"}
                  </Button>
                ) : null}
              </Td>
            </tr>
          ))}
        </tbody>
      </TableWrap>
    </Panel>
  );
}
