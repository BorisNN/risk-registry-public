import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { Link } from "@tanstack/react-router";
import { useState, type ReactNode } from "react";
import { ErrorNote, Modal, Panel } from "@/components/ui";
import { RoutePanel } from "@/components/route-panel";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { ownerWorkAccess } from "@/lib/registry/access";
import { getAccess, listMyRouteTasks } from "@/lib/registry/api";
import { getOwnerInbox } from "@/lib/registry/owner/api";
import { TASK_TYPES, type OwnerTask } from "@/lib/registry/owner/model";
import { mskToday } from "@/lib/registry/audit/monitoring";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

function TaskLink({ task }: { task: OwnerTask }) {
  const className = "underline underline-offset-2";
  if (task.kind === "level") return <Link to="/compliance/level-determination" search={{ process: task.target }} className={className}>{task.title}</Link>;
  if (task.kind === "bia") return <Link data-card-navigation="related" to="/bia" search={{ process: task.target }} className={className}>{task.title}</Link>;
  if (task.kind === "bcp") return <Link data-card-navigation="related" to="/bcp" search={task.due ? { id: Number(task.target) } : { process: task.target }} className={className}>{task.title}</Link>;
  if (task.kind === "recommendation") return <Link to="/me/recommendations" search={{ id: task.target }} className={className}>{task.title}</Link>;
  if (task.kind === "report") return <Link to="/me/report-rows" search={{ pack: Number(task.target) }} className={className}>{task.title}</Link>;
  return <Link data-card-navigation="related" to="/controls" search={{ card: task.target }} className={className}>{task.title}</Link>;
}

type RouteTask = Awaited<ReturnType<typeof listMyRouteTasks>>[number];

const routeSubjects = {
  acceptance: "Принятие риска",
  bia: "Оценка влияния на бизнес",
  continuity: "План непрерывности",
  common: "Общий план непрерывности",
  stress: "Стресс-сценарий",
  stress_run: "Результат стресс-теста",
} as const;

type RouteSubject = keyof typeof routeSubjects;

type Task = { key: string; link: ReactNode; detail: string; kind: string; due: string | null; overdue: boolean };

export function OwnerTasks({ compact = false }: { compact?: boolean }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = useAuthedQuery(["access"], () => getAccess()).data;
  const scope = ownerWorkAccess(access);
  const [selected, setSelected] = useState<RouteTask>();
  const owner = useAuthedQuery(["owner-inbox", userId], () => getOwnerInbox(), scope.owner);
  const workflow = useAuthedQuery(["my-route-tasks", userId], () => listMyRouteTasks(), Boolean(access));
  const today = owner.data?.today ?? mskToday();
  const all: Task[] = (scope.owner ? owner.data?.rows ?? [] : [])
    .filter(row => REPORT_FORMS_VISIBLE || row.kind !== "report").map((row) => ({
    key: row.key, link: <TaskLink task={row} />, detail: row.detail,
    kind: TASK_TYPES[row.kind], due: row.due, overdue: row.overdue,
  }));
  for (const row of workflow.data ?? []) {
    const subject = routeSubjects[row.subjectKind as RouteSubject];
    if (!subject) continue;
    all.push({
      key: `route-${row.participantId}`,
      link: <button type="button" className="text-left underline underline-offset-2" onClick={() => setSelected(row)}>
        {row.title || "Принять решение по этапу"}
      </button>,
      detail: row.subjectTitle || row.subjectId, kind: subject,
      due: row.dueOn || null, overdue: Boolean(row.dueOn && row.dueOn < today),
    });
  }
  all.sort((a, b) =>
    Number(b.overdue) - Number(a.overdue) || (a.due ?? "9999").localeCompare(b.due ?? "9999") || a.key.localeCompare(b.key),
  );
  const rows = compact ? all.slice(0, 6) : all;
  const pending = workflow.isPending || (scope.owner && owner.isPending);
  const failed = workflow.isError || (scope.owner && owner.isError);

  return (
    <Panel className="grid min-w-0 gap-3">
      {compact ? <>
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-xl">Требуют внимания</h2>
          <Link to="/me/tasks" className="text-sm underline underline-offset-2">Все задачи и сроки</Link>
        </div>
        <p className="text-sm text-muted">Здесь собраны задачи, по которым от вас требуется действие.</p>
      </> : <h2 className="text-xl">Ваши задачи</h2>}
      {pending ? <p role="status" className="text-sm text-muted">Загружаем задачи</p> : null}
      {scope.owner && owner.isError ? <ErrorNote message={messageOf(owner.error)} onRetry={() => owner.refetch()} /> : null}
      {workflow.isError ? <ErrorNote message={messageOf(workflow.error)} onRetry={() => workflow.refetch()} /> : null}
      {!pending && !failed && !rows.length ? (
        <p className="text-sm text-muted">Сейчас нет задач, требующих вашего внимания.</p>
      ) : null}
      {rows.length ? (
        <ul className="grid divide-y divide-line">
          {rows.map((row) => (
            <li key={row.key} className="grid gap-1 break-words py-3 text-sm sm:grid-cols-[minmax(0,1fr)_auto] sm:gap-3">
              <div>
                <div className="font-medium">{row.link}</div>
                <p className="mt-0.5 text-xs text-muted">{row.kind}{row.detail ? ` · ${row.detail}` : ""}</p>
              </div>
              <div className={row.overdue ? "text-danger" : "text-muted"}>
                {row.due ? `Срок: ${row.due}` : "Срок не указан"}
                {row.overdue ? <span className="ml-2 text-xs sm:ml-0 sm:block sm:text-right">Просрочено</span> : null}
              </div>
            </li>
          ))}
        </ul>
      ) : null}
      {selected ? (
        <Modal wide open title={selected.subjectTitle || routeSubjects[selected.subjectKind as RouteSubject]} onClose={() => setSelected(undefined)}>
          <RoutePanel subjectKind={selected.subjectKind as RouteSubject} subjectId={selected.subjectId} decisionFor={selected.participantId} />
        </Modal>
      ) : null}
    </Panel>
  );
}
