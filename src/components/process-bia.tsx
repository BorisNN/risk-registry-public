import { Link } from "@tanstack/react-router";
import { ErrorNote } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { messageOf } from "@/lib/registry/format";
import { getProcessBia } from "@/lib/registry/on/resilience-api";
import { CRITICALITY, STATUS } from "@/lib/registry/on/resilience";
import { useAuthedQuery } from "@/lib/registry/use-data";

export function ProcessBia({ id }: { id: string }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["process-bia", userId, id], () => getProcessBia({ data: id }));
  const approved = query.data?.find(row => row.status === "approved");
  const inProgress = query.data?.find(row => row.status !== "approved");
  return <details className="grid gap-2 rounded-sm border border-line p-3">
    <summary className="cursor-pointer font-medium">Оценка влияния на бизнес (BIA)</summary>
    <div className="mt-3 grid gap-2 text-sm">
      {query.isPending ? <p role="status" className="text-muted">Загружаем оценки</p> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {approved ? <p>Действующая версия {approved.version} · {CRITICALITY[approved.criticality]} критичность · ЦВВ {approved.rto} мин</p> : null}
      {inProgress ? <p>Версия {inProgress.version} · {STATUS[inProgress.status]}</p> : null}
      {query.data?.length === 0 ? <p className="text-muted">Доступных оценок пока нет.</p> : null}
      <Link data-card-navigation="related" to="/bia" search={{ process: id }} className="justify-self-start underline underline-offset-2">Открыть оценки процесса</Link>
    </div>
  </details>;
}
