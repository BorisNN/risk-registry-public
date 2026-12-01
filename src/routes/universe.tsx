import { ExerciseCalendar } from "@/components/continuity-exercise";
import { Link, Navigate, createFileRoute, useRouterState } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorNote, PageHeader, PageSkeleton, Panel, TableWrap, Td, Th } from "@/components/ui";
import { getLatestProcessScores, getUniverse } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/universe")({
  validateSearch: (search: Record<string, unknown>): { signal?: number; program?: string } => ({
    signal: Number.isInteger(Number(search.signal)) && Number(search.signal) > 0 ? Number(search.signal) : undefined,
    program: typeof search.program === "string" ? search.program : undefined,
  }),
  component: () => (
    <Shell>
      <UniverseScreen />
    </Shell>
  ),
});

function UniverseScreen() {
  const hash = useRouterState({ select: (state) => state.location.hash }).replace(/^#/, "");
  const { program, signal } = Route.useSearch();
  if (hash === "plan") return <Navigate to="/plan" search={{ id: program, signal }} replace />;
  return <MonitorScreen />;
}

function MonitorScreen() {
  const scores = useAuthedQuery(["latest-scores"], () => getLatestProcessScores());
  const universe = useAuthedQuery(["universe"], () => getUniverse());
  if (universe.isPending) return <PageSkeleton />;
  if (universe.isError) return <ErrorNote message={messageOf(universe.error)} onRetry={() => universe.refetch()} />;
  const rows = universe.data ?? [];
  const levels = ["Высокий", "Средний", "Низкий", "Нет оценки"];
  const bars = levels.map((level) => ({
    level,
    n: rows.filter((row) => (row.residual || "Нет оценки") === level).length,
  }));
  const max = Math.max(1, ...bars.map((item) => item.n));
  const openRecs = rows.reduce((sum, row) => sum + row.openRecommendations, 0);
  const openIncidents = new Set(rows.flatMap((row) => row.openIncidentIds ?? []));
  const bare = rows.filter((row) => row.controlCount === 0);

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="Мониторинг"
        title="Мониторинг процессов и контролей"
        lede="Состояние процессов, рисков, контролей, инцидентов и покрытия. Это не очередь работы службы."
        actions={<Link to="/kri" className="inline-flex h-11 items-center rounded-sm border border-line-strong bg-surface px-4 text-sm font-medium">Индикаторы</Link>}
      />
      <details className="rounded-lg border border-line bg-surface px-4 py-3">
        <summary className="cursor-pointer text-sm font-medium">Испытания непрерывности</summary>
        <div className="mt-3"><ExerciseCalendar /></div>
      </details>
      {rows.length === 0 ? <EmptyState title="Процессов нет" body="Добавьте процессы, чтобы увидеть результаты мониторинга." /> : null}
      <div className="grid gap-4 lg:grid-cols-3">
        <Panel>
          <p className="text-sm text-muted">Процессы без контролей</p>
          <p className="mt-2 font-display text-3xl tabular-nums">{bare.length}</p>
          <p className="mt-1 text-xs text-muted">{bare.length === 0 ? "Нет такого отклонения" : "процессов"}</p>
        </Panel>
        <Panel>
          <p className="text-sm text-muted">Открытые инциденты</p>
          <p className="mt-2 font-display text-3xl tabular-nums">{openIncidents.size}</p>
          <p className="mt-1 text-xs text-muted">{openIncidents.size === 0 ? "Нет открытых сигналов" : "событий"}</p>
        </Panel>
        <Panel>
          <p className="text-sm text-muted">Открытые рекомендации</p>
          <p className="mt-2 font-display text-3xl tabular-nums">{openRecs}</p>
          <p className="mt-1 text-xs text-muted">{openRecs === 0 ? "Нет незавершённых решений" : "рекомендаций"}</p>
        </Panel>
      </div>
      {rows.length > 0 ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">Остаточный риск</h2>
          <ul className="grid gap-2">
            {bars.map((item) => (
              <li key={item.level} className="grid grid-cols-[7.5rem_minmax(0,1fr)_2rem] items-center gap-3 text-sm">
                <span>{item.level}</span>
                <span className="h-3 rounded-sm bg-accent-soft">
                  <span className="block h-3 rounded-sm bg-accent" style={{ width: `${Math.round((item.n / max) * 100)}%` }} />
                </span>
                <span className="tabular-nums">{item.n}</span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th>Процесс</Th>
              <Th>Подразделения</Th>
              <Th>Остаточный</Th>
              <Th>Основание</Th>
              <Th>Риски</Th>
              <Th>Контроли</Th>
              <Th>Эффективность</Th>
              <Th>Риск контрольной среды</Th>
              <Th>Инциденты</Th>
              <Th>План</Th>
              <Th>Рекомендации</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.processId} className={row.controlCount === 0 ? "bg-danger-soft" : undefined}>
                <Td>
                  <Link data-card-navigation="related" to="/processes/$id" params={{ id: row.processId }} className="font-medium underline-offset-2 hover:underline">{row.processName}</Link>
                </Td>
                <Td>{row.units || "—"}</Td>
                <Td>{row.residual || "—"}</Td>
                <Td>{row.source}</Td>
                <Td>{row.riskCount}</Td>
                <Td>{row.controlCount}</Td>
                <Td>{row.works || row.partial || row.failed ? `результативных: ${row.works} · частично: ${row.partial} · нерезультативных: ${row.failed}` : "не оценены"}</Td>
                <Td>{(() => {
                  const score = (scores.data ?? []).find((item) => item.processId === row.processId);
                  if (!score) return <span className="text-muted">Нет согласованной проверки</span>;
                  return (
                    <>
                      {score.criticalFailure ? <span className="block text-danger">Высокий риск · отказ критичного контроля</span> : null}
                      {score.score === null ? `Недостаточно данных · 0 из ${score.tests} тестов` : `${score.score} из 100 · оценено ${score.scored} из ${score.tests}`}
                      <Link data-card-navigation="related" to="/audits/$id" params={{ id: score.auditId }} className="block text-xs text-muted underline-offset-2 hover:underline">{score.auditName}{score.completedOn ? ` · ${score.completedOn}` : ""}</Link>
                    </>
                  );
                })()}</Td>
                <Td>{row.openIncidentCount} откр. / {row.incidentCount}</Td>
                <Td>{row.planName || "—"}</Td>
                <Td>{row.openRecommendations}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      ) : null}
      {bare.length > 0 ? <p className="text-sm text-muted">Подсвечены процессы, у которых на рисках нет ни одного контроля.</p> : null}
    </div>
  );
}
