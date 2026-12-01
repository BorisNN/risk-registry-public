import { canAccessAuditPlan } from "@/lib/registry/access";
import { Link, createFileRoute } from "@tanstack/react-router";
import { AuditCard } from "@/components/audit-card";
import { AuditImportPanel } from "@/components/audit-import";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorNote, LevelBadge, PageHeader, PageSkeleton, Panel, TableWrap, Td, Th } from "@/components/ui";
import { getAccess, getAuditLog, getAuditScores, getUniverse, listAuditPlans, listRecommendations } from "@/lib/registry/api";
import { CONTROL_SCORE } from "@/lib/registry/audit/score";
import { formatWhen, messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/audits/$id")({
  component: AuditRoute,
});

function AuditRoute() {
  const { id } = Route.useParams();
  return (
    <Shell>
      <AuditScreen id={id} />
    </Shell>
  );
}

export function AuditScreen({ id }: { id: string }) {
  const plans = useAuthedQuery(["plans"], () => listAuditPlans());
  const universe = useAuthedQuery(["universe"], () => getUniverse());
  const recommendations = useAuthedQuery(["recommendations"], () => listRecommendations());
  const access = useAuthedQuery(["access"], () => getAccess());
  const scores = useAuthedQuery(["audit-scores", id], () => getAuditScores({ data: id }));
  const log = useAuthedQuery(["audit-log", id], () => getAuditLog({ data: id }));
  const canPlan = canAccessAuditPlan(access.data, "act.plan");
  const canReview = canAccessAuditPlan(access.data, "act.review");
  if (plans.isPending) return <PageSkeleton />;
  if (plans.isError) return <ErrorNote message={messageOf(plans.error)} onRetry={() => plans.refetch()} />;
  const plan = (plans.data ?? []).find((row) => row.id === id);
  if (!plan) return <EmptyState title="Проверка не найдена" body="Возможно, её переместили в архив." action={<Link to="/plan">К годовому плану</Link>} />;
  const recs = (recommendations.data ?? []).filter((row) => row.auditId === id);
  return (
    <div className="grid gap-6">
      <PageHeader
        kicker={plan.programId ? `Годовой план ${plan.programId}` : "Проверка"}
        title={plan.name}
        lede="Вся работа по одной проверке: сроки, план тестирования, результаты и рекомендации. Итоги согласует руководитель СУРиВК."
        actions={plan.programId ? <Link to="/plan" search={{ id: plan.programId }} className="text-sm underline-offset-2 hover:underline">К годовому плану</Link> : undefined}
      />
      <Panel className="grid gap-3">
        <AuditCard plan={plan} universe={universe.data ?? []} canPlan={canPlan} canReview={canReview} link={false} />
      </Panel>
      {canPlan && plan.startedOn && !plan.submittedOn && !plan.completedOn ? <AuditImportPanel auditId={plan.id} /> : null}
      <div className="grid gap-2">
        <h2 className="text-xl">Оценка контрольной среды</h2>
        <p className="text-sm text-muted">
          Фиксируется по каждому процессу, когда руководитель СУРиВК согласует итоги. Формула: среднее оценок проверенных тестов × {CONTROL_SCORE.multiplier}{" "}
          (0 — контроль работает, 2 — не работает); оценка {CONTROL_SCORE.criticalScore} у критичного контроля даёт «Высокий риск».
        </p>
        {scores.data?.length ? (
          <TableWrap>
            <thead><tr><Th>Процесс</Th><Th>Оценка из 100</Th><Th>Тестов оценено</Th><Th>Критичный отказ</Th></tr></thead>
            <tbody>
              {scores.data.map((row) => (
                <tr key={row.processId}>
                  <Td><Link data-card-navigation="related" to="/processes/$id" params={{ id: row.processId }} className="underline-offset-2 hover:underline">{row.processName || row.processId}</Link></Td>
                  <Td>{row.score ?? "Недостаточно данных"}</Td>
                  <Td>{row.scored} из {row.tests}</Td>
                  <Td>{row.criticalFailure ? <span className="text-danger">Да · высокий риск</span> : "Нет"}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : <p className="text-sm text-muted">{plan.completedOn ? "Оценок нет: в проверке не было проверенных тестов." : "Оценка появится после согласования итогов. До этого в карточке выше видна предварительная оценка."}</p>}
      </div>
      <div className="grid gap-2">
        <h2 className="text-xl">Рекомендации по проверке</h2>
        {recs.length ? (
          <TableWrap>
            <thead><tr><Th>Рекомендация</Th><Th>Уровень риска</Th><Th>Срок</Th><Th>Статус</Th></tr></thead>
            <tbody>
              {recs.map((row) => (
                <tr key={row.id}>
                  <Td><Link data-card-navigation="related" to="/recommendations/$id" params={{ id: row.id }} className="underline-offset-2 hover:underline">{row.title}</Link></Td>
                  <Td>{row.riskLevel ? <LevelBadge level={row.riskLevel} /> : "—"}</Td>
                  <Td>{row.dueOn || "—"}</Td>
                  <Td>{row.status}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : <p className="text-sm text-muted">Рекомендаций пока нет. Создайте их из теста с замечанием.</p>}
      </div>
      <div className="grid gap-2">
        <h2 className="text-xl">Журнал решений</h2>
        <p className="text-sm text-muted">Каждое действие по проверке: кто и когда. Обновляется само, если проверку меняет коллега.</p>
        {log.data?.length ? (
          <TableWrap>
            <thead><tr><Th>Когда</Th><Th>Кто</Th><Th>Что сделано</Th></tr></thead>
            <tbody>
              {log.data.map((row) => (
                <tr key={row.id}>
                  <Td className="whitespace-nowrap">{formatWhen(row.createdAt)}</Td>
                  <Td>{row.actorLabel}</Td>
                  <Td>{row.summary}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : <p className="text-sm text-muted">{log.isPending ? "Загружаем журнал…" : "Записей пока нет."}</p>}
      </div>
    </div>
  );
}
