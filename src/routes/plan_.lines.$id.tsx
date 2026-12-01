import { ExerciseCard } from "@/components/continuity-exercise";
import { canAccessAuditPlan } from "@/lib/registry/access";
import { Link, createFileRoute } from "@tanstack/react-router";
import { LineProgressBadge, LineScope, lineMonths, linkClass } from "@/components/plan-lines";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorNote, PageHeader, PageSkeleton, Panel, StatusBadge, TableWrap, Td, Th } from "@/components/ui";
import { getAccess, getPlanLine } from "@/lib/registry/api";
import { formatDateTime } from "@/lib/registry/audit-view";
import { diffLines } from "@/lib/registry/audit/progress";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/plan_/lines/$id")({
  component: LineRoute,
});

function LineRoute() {
  const { id } = Route.useParams();
  return (
    <Shell>
      <LineScreen id={id} />
    </Shell>
  );
}

export function LineScreen({ id }: { id: string }) {
  const detail = useAuthedQuery(["plan-line", id], () => getPlanLine({ data: Number(id) }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const canPlan = canAccessAuditPlan(access.data, "act.plan");
  if (detail.isPending) return <PageSkeleton />;
  if (detail.isError) return <ErrorNote message={messageOf(detail.error)} onRetry={() => detail.refetch()} />;
  const data = detail.data;
  if (!data) return <EmptyState title="Строка плана не найдена" body="Проверьте ссылку или откройте годовой план." action={<Link to="/plan">Годовой план</Link>} />;
  const { line, progress } = data;
  const pending = data.approvedLine && !data.archivedAt ? diffLines([data.approvedLine], [line]).filter((row) => !row.startsWith("Изменена очерёдность")) : [];
  return (
    <div className="grid gap-6">
      <PageHeader
        kicker={`${data.programTitle} · ${line.continuityPlanId ? "испытание" : "проверка в плане"}`}
        title={`${line.code ? `${line.code} · ` : ""}${line.name}`}
        lede={line.continuityPlanId ? "Календарная строка, ход и результат испытания утверждённой версии плана непрерывности." : "Область и сроки проверки, связанные тематические проверки и исполнение."}
        actions={<Link to="/plan" search={{ id: data.programId }} className={`text-sm ${linkClass}`}>К годовому плану</Link>}
      />
      <Panel className="grid gap-2 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={data.archivedAt ? "В архиве" : data.approved ? "Утверждена" : "Не утверждена"} />
          <span>{line.continuityPlanId ? "Испытание непрерывности" : line.kind === "unplanned" ? "Внеплановая" : "Плановая"} · {lineMonths(line, data.year)} · номер {line.code || line.position}</span>
        </div>
        <p><span className="text-muted">Причина включения:</span> {line.reason || "—"}</p>
        <p className="text-muted">Добавил {data.createdLabel || "—"} {formatDateTime(data.createdAt)} в версии {data.addedVersion}. План: {data.programStatus.toLowerCase()}.</p>
        {data.signalId ? <p><Link to="/plan" search={{ id: data.programId }} hash={`signal-${data.signalId}`} className={linkClass}>Добавлена по сигналу по инцидентам</Link></p> : null}
        {data.archivedAt ? <p className="text-danger">Строка исключена из плана {formatDateTime(data.archivedAt)}.</p> : null}
        {pending.length ? (
          <div className="rounded-lg border border-line p-3">
            <p className="font-medium">Изменения, ждущие утверждения</p>
            <ul className="list-disc pl-5">{pending.map((row, index) => <li key={index}>{row}</li>)}</ul>
          </div>
        ) : null}
        {!line.continuityPlanId && !data.approved && !data.archivedAt ? <p className="text-muted">Тематическую проверку по строке можно планировать после утверждения плана руководителем СУРиВК.</p> : null}
      </Panel>
      <Panel className="grid gap-2">
        <h2 className="text-xl">Область: процессов {line.processes.length}</h2>
        <LineScope line={line} />
      </Panel>
      {line.continuityPlanId ? <>
        <Panel><LineProgressBadge progress={progress} exercise /></Panel>
        <ExerciseCard lineId={line.id} planId={line.continuityPlanId} editable={canPlan && data.approved && !data.archivedAt} processIds={line.processes.map(item => item.id)} />
      </> : <Panel className="grid gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl">Исполнение</h2>
          {canPlan && data.approved && !data.archivedAt && progress.state !== "Выполнена" ? (
            <Link to="/audits/new" search={{ lines: String(line.id) }} className="inline-flex h-11 items-center rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg">Запланировать тематическую проверку</Link>
          ) : null}
        </div>
        <LineProgressBadge progress={progress} />
        {progress.uncovered.length ? <p className="text-sm">Ещё не взяты в проверки: {progress.uncovered.join(", ")}</p> : null}
        {progress.audits.length ? (
          <TableWrap>
            <thead><tr><Th>Тематическая проверка</Th><Th>Даты</Th><Th>Этап</Th></tr></thead>
            <tbody>
              {progress.audits.map((audit) => (
                <tr key={audit.id}>
                  <Td><Link data-card-navigation="related" to="/audits/$id" params={{ id: audit.id }} className={`font-medium ${linkClass}`}>{audit.name}</Link></Td>
                  <Td>{audit.plannedStartOn ?? "—"} — {audit.dueOn ?? "—"}{audit.startedOn ? <span className="block text-xs text-muted">Начата {audit.startedOn}</span> : null}</Td>
                  <Td>{audit.stage}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : <p className="text-sm text-muted">Тематических проверок по строке пока нет.</p>}
      </Panel>}
      <Panel className="grid gap-2">
        <h2 className="text-xl">Журнал строки</h2>
        {data.log.length ? (
          <ul className="grid gap-2 text-sm">
            {data.log.map((entry) => (
              <li key={entry.id} className="border-t border-line pt-2">
                <span className="text-muted">{formatDateTime(entry.createdAt)} · {entry.actorLabel}</span>
                <span className="block">{entry.summary}</span>
              </li>
            ))}
          </ul>
        ) : <p className="text-sm text-muted">Записей пока нет.</p>}
      </Panel>
    </div>
  );
}
