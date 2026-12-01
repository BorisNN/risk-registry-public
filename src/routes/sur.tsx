import { DueAlerts } from "@/components/due-alerts";
import { AppetiteSignals } from "@/components/appetite-signals";
import { ControlAttestationQueue } from "@/components/control-attestation";
import { CoverageGapsWidget } from "@/components/coverage-summary";
import { Link, createFileRoute, useNavigate } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, LevelBadge, PageHeader, PageSkeleton, Panel, StatusBadge, TableWrap, Td, Th } from "@/components/ui";
import { getSurDashboard } from "@/lib/registry/api";
import { SIGNAL_DECISION_LABEL } from "@/lib/registry/audit-view";
import { monthRange } from "@/lib/registry/audit/progress";
import { LineProgressBadge } from "@/components/plan-lines";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/sur")({
  validateSearch: (search: Record<string, unknown>): { program?: string } => ({
    program: typeof search.program === "string" ? search.program : undefined,
  }),
  component: () => (
    <Shell>
      <SurDashboardScreen />
    </Shell>
  ),
});

function Stat({ label, value, tone }: { label: string; value: number; tone?: "danger" }) {
  return (
    <Panel>
      <p className="text-sm text-muted">{label}</p>
      <p className={`mt-2 font-display text-3xl tabular-nums${tone && value > 0 ? " text-danger" : ""}`}>{value}</p>
    </Panel>
  );
}

const linkClass = "underline-offset-2 hover:underline";

function SurDashboardScreen() {
  const search = Route.useSearch();
  const navigate = useNavigate();
  const board = useAuthedQuery(["sur-dashboard", search.program ?? ""], () => getSurDashboard({ data: { programId: search.program } }));
  if (board.isPending) return <PageSkeleton />;
  if (board.isError) return <ErrorNote message={messageOf(board.error)} onRetry={() => board.refetch()} />;
  const data = board.data;
  const { execution, recommendations } = data;

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="СУРиВК"
        title="Обзор работы СУР"
        lede="Общая картина работы: исполнение годового плана, этапы проверок, рекомендации на мониторинге, сигналы к обновлению плана и слабые места контрольной среды. Каждая строка открывает свою карточку."
        actions={data.program ? <Link to="/plan" search={{ id: data.program.id }} className={`text-sm ${linkClass}`}>Открыть годовой план</Link> : undefined}
      />
      <CoverageGapsWidget />
      <AppetiteSignals />
      <DueAlerts title="Мониторинг исполнения" note="Договоры, инциденты и мероприятия со сроком исполнения в ближайшие две недели или с просроченным сроком." />
      <ControlAttestationQueue scope="oversight" />
      {data.programs.length > 1 ? (
        <div className="flex flex-wrap gap-2" role="tablist" aria-label="Годы">
          {data.programs.map((row) => (
            <Button key={row.id} variant={row.id === data.program?.id ? "primary" : "secondary"} onClick={() => void navigate({ to: "/sur", search: { program: row.id } })}>
              {row.year} · {row.status}
            </Button>
          ))}
        </div>
      ) : null}
      {!data.program ? (
        <EmptyState title="Годового плана на этот год нет" body="Создайте план и заполните таблицу проверок." action={<Link to="/plan">Годовой план</Link>} />
      ) : (
        <>
          <Panel className="grid gap-2">
            <div className="flex flex-wrap items-baseline justify-between gap-2">
              <h2 className="text-xl">Исполнение плана · {data.program.title}</h2>
              <StatusBadge status={data.program.status} />
            </div>
            {data.planUpdate ? <p className="text-sm text-danger">{data.planUpdate}</p> : null}
          </Panel>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-7">
            <Stat label="Проверок в плане" value={execution.total} />
            {execution.byState.map((row) => <Stat key={row.state} label={row.state} value={row.count} />)}
            <Stat label="Просрочено начало" value={execution.overdueStart} tone="danger" />
          </div>
          <div className="grid gap-2">
            <h2 className="text-xl">Исполнение плана проверок</h2>
            {!data.linesApproved && data.lines.length ? <p className="text-sm text-muted">План ещё не утверждён — показан проект.</p> : null}
            {data.lines.length ? (
              <TableWrap>
                <thead><tr><Th>№</Th><Th>Проверка</Th><Th>Месяцы</Th><Th>Исполнение</Th><Th>Тематические проверки</Th></tr></thead>
                <tbody>
                  {data.lines.map((line, index) => (
                    <tr key={line.id} className={line.progress.overdueStart || line.progress.overdueEnd ? "bg-danger-soft" : undefined}>
                      <Td className="whitespace-nowrap tabular-nums">{line.code || index + 1}</Td>
                      <Td>
                        <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(line.id) }} className={`font-medium ${linkClass}`}>{line.name}</Link>
                        <span className="block text-xs text-muted">{line.continuityPlanId ? "Испытание непрерывности" : line.kind === "unplanned" ? "Внеплановая" : "Плановая"} · процессов: {line.processes.length}</span>
                      </Td>
                      <Td className="whitespace-nowrap">{monthRange(line.startMonth, line.endMonth)} {data.program?.year}</Td>
                      <Td><LineProgressBadge progress={line.progress} exercise={Boolean(line.continuityPlanId)} /></Td>
                      <Td>
                        {line.progress.audits.length ? line.progress.audits.map((audit) => (
                          <Link data-card-navigation="related" key={audit.id} to="/audits/$id" params={{ id: audit.id }} className={`block text-sm ${linkClass}`}>{audit.name} · {audit.stage}</Link>
                        )) : <span className="text-sm text-muted">Тематическая проверка не создана</span>}
                      </Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            ) : <p className="text-sm text-muted">В плане пока нет строк.</p>}
          </div>
          <div className="grid gap-4 sm:grid-cols-3 lg:grid-cols-6">
            <Stat label="Тематических проверок" value={data.auditExecution.total} />
            <Stat label="Завершено" value={data.auditExecution.done} />
            <Stat label="Идут" value={data.auditExecution.inProgress} />
            <Stat label="Не начаты" value={data.auditExecution.notStarted} />
            <Stat label="Просрочено начало" value={data.auditExecution.overdueStart} tone="danger" />
            <Stat label="Просрочено завершение" value={data.auditExecution.overdueDue} tone="danger" />
          </div>
          <div className="grid gap-2">
            <h2 className="text-xl">Тематические проверки: план и факт начала</h2>
            {data.audits.length ? (
              <TableWrap>
                <thead><tr><Th>Проверка</Th><Th>Этап</Th><Th>Плановое начало</Th><Th>Фактическое начало</Th><Th>Отклонение</Th><Th>Срок завершения</Th></tr></thead>
                <tbody>
                  {data.audits.map((audit) => (
                    <tr key={audit.id} className={audit.overdueStart || audit.overdueDue ? "bg-danger-soft" : undefined}>
                      <Td>
                        <Link data-card-navigation="related" to="/audits/$id" params={{ id: audit.id }} className={`font-medium ${linkClass}`}>{audit.name}</Link>
                        <span className="block text-xs text-muted">{audit.kind === "unplanned" ? "Внеплановая" : "Плановая"}</span>
                      </Td>
                      <Td>{audit.stage}</Td>
                      <Td>{audit.plannedStartOn ?? "—"}</Td>
                      <Td>{audit.startedOn ?? (audit.overdueStart ? <span className="text-danger">Не начата</span> : "—")}</Td>
                      <Td>{audit.startDelayDays === null ? "—" : audit.startDelayDays > 0 ? <span className="text-danger">+{audit.startDelayDays} дн.</span> : audit.startDelayDays < 0 ? `${audit.startDelayDays} дн.` : "в срок"}</Td>
                      <Td>{audit.dueOn ?? "—"}{audit.overdueDue ? <span className="block text-xs text-danger">Срок прошёл</span> : null}{audit.completedOn ? <span className="block text-xs text-muted">Завершена {audit.completedOn}</span> : null}</Td>
                    </tr>
                  ))}
                </tbody>
              </TableWrap>
            ) : <p className="text-sm text-muted">Тематических проверок пока нет.</p>}
          </div>
          <Panel className="grid gap-3">
            <h2 className="text-xl">Проверки по этапам</h2>
            <ul className="grid gap-3 sm:grid-cols-2 lg:grid-cols-5">
              {data.stages.map((stage) => (
                <li key={stage.stage} className="grid content-start gap-1 rounded-lg border border-line p-3">
                  <p className="text-sm text-muted">{stage.stage}</p>
                  <p className="font-display text-2xl tabular-nums">{stage.audits.length}</p>
                  <ul className="grid gap-1 text-sm">
                    {stage.audits.map((audit) => (
                      <li key={audit.id}><Link data-card-navigation="related" to="/audits/$id" params={{ id: audit.id }} className={linkClass}>{audit.name}</Link></li>
                    ))}
                  </ul>
                </li>
              ))}
            </ul>
          </Panel>
          <Panel className="grid gap-3">
            <h2 className="text-xl">Сигналы к обновлению плана</h2>
            {data.signals.length ? (
              <ul className="grid gap-2 text-sm">
                {data.signals.map((signal) => (
                  <li key={signal.id} className="flex flex-wrap items-center gap-2 border-t border-line pt-2">
                    <LevelBadge level={signal.severity} />
                    <Link to="/plan" search={{ id: signal.programId }} hash={`signal-${signal.id}`} className={linkClass}>{signal.summary}</Link>
                    <span className="text-muted">
                      {signal.status === "new" ? "· ждёт решения руководителя СУРиВК" : `· принят: ${SIGNAL_DECISION_LABEL[signal.decision] ?? ""}, ждёт исполнения`}
                    </span>
                  </li>
                ))}
              </ul>
            ) : <p className="text-sm text-muted">Новых сигналов нет.</p>}
          </Panel>
        </>
      )}
      <div className="grid gap-2">
        <h2 className="text-xl">Рекомендации на мониторинге</h2>
        <TableWrap>
          <thead><tr><Th>Уровень риска</Th><Th>Открыто</Th><Th>Просрочено</Th><Th>Эскалация руководителю</Th></tr></thead>
          <tbody>
            {recommendations.byLevel.map((row) => (
              <tr key={row.level}>
                <Td><LevelBadge level={row.level} /></Td>
                <Td>{row.open}</Td>
                <Td>{row.overdue ? <span className="text-danger">{row.overdue}</span> : 0}</Td>
                <Td>{row.escalated ? <span className="text-danger">{row.escalated}</span> : 0}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
        {recommendations.attention.length ? (
          <TableWrap>
            <thead><tr><Th>Требуют внимания</Th><Th>Уровень</Th><Th>Срок</Th><Th>Статус</Th><Th>Почему</Th></tr></thead>
            <tbody>
              {recommendations.attention.map((row) => (
                <tr key={row.id}>
                  <Td>
                    <Link data-card-navigation="related" to="/recommendations/$id" params={{ id: row.id }} className={`font-medium ${linkClass}`}>{row.title}</Link>
                    {row.auditId ? <Link data-card-navigation="related" to="/audits/$id" params={{ id: row.auditId }} className={`block text-xs text-muted ${linkClass}`}>{row.auditName || row.auditId}</Link> : null}
                  </Td>
                  <Td><LevelBadge level={row.riskLevel} /></Td>
                  <Td>{row.dueOn}{row.overdueDays ? <span className="block text-xs text-danger">просрочка {row.overdueDays} дн.</span> : null}</Td>
                  <Td>{row.status}</Td>
                  <Td>{row.escalationReasons.length ? row.escalationReasons.join("; ") : "Просрочена"}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : <p className="text-sm text-muted">Просроченных и эскалированных рекомендаций нет.</p>}
      </div>
      <div className="grid gap-2">
        <h2 className="text-xl">Худшие оценки контрольной среды</h2>
        <p className="text-sm text-muted">Последняя согласованная оценка процесса: 0 — контроли работают, 100 — не работают.</p>
        {data.scores.length ? (
          <TableWrap>
            <thead><tr><Th>Процесс</Th><Th>Оценка</Th><Th>Проверка</Th></tr></thead>
            <tbody>
              {data.scores.map((row) => (
                <tr key={row.processId}>
                  <Td><Link data-card-navigation="related" to="/processes/$id" params={{ id: row.processId }} className={`font-medium ${linkClass}`}>{row.processName || row.processId}</Link></Td>
                  <Td>{row.criticalFailure ? <span className="block text-danger">Высокий риск · отказ критичного контроля</span> : null}{row.score} из 100 · оценено {row.scored} из {row.tests}</Td>
                  <Td><Link data-card-navigation="related" to="/audits/$id" params={{ id: row.auditId }} className={linkClass}>{row.auditName}</Link>{row.completedOn ? <span className="block text-xs text-muted">{row.completedOn}</span> : null}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : <p className="text-sm text-muted">Оценок пока нет: они появляются, когда руководитель СУРиВК согласует итоги проверки.</p>}
      </div>
    </div>
  );
}
