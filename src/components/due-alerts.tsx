import { Link } from "@tanstack/react-router";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { ErrorNote, Panel } from "@/components/ui";
import { getIntegrationBrief } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

type Alert = {
  entity: string;
  id: string;
  title: string;
  due: string;
  overdue: boolean;
  purpose: string;
  hrefId?: string;
};

function DueLink({ item }: { item: Alert }) {
  const text = `${item.overdue ? "Просрочен срок" : "Срок близко"} · ${item.purpose} · ${item.title} · ${item.due}`;
  const className = "underline underline-offset-2";
  if (item.entity === "incident") return <Link data-card-navigation="related" to="/incidents" search={{ card: item.id }} className={className}>{text}</Link>;
  if (item.entity === "recommendation") return <Link data-card-navigation="related" to="/recommendations/$id" params={{ id: item.id }} className={className}>{text}</Link>;
  if (item.entity === "transfer" && item.hrefId) return <Link data-card-navigation="related" to="/risks/$id" params={{ id: item.hrefId }} className={className}>{text}</Link>;
  return <span>{text}</span>;
}

export function DueAlerts({ only, title, note }: { only?: string; title: string; note: string }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const brief = useAuthedQuery(["integration-brief", userId], () => getIntegrationBrief());
  const rows = ((brief.data?.alerts ?? []) as Alert[]).filter((item) => !only || item.purpose === only);
  return (
    <Panel className="grid gap-2">
      <h2 className="text-xl">{title}</h2>
      <p className="text-sm text-muted">{note}</p>
      {brief.isPending ? <p className="text-sm text-muted">Загружаем сроки</p> : null}
      {brief.isError ? <ErrorNote message={messageOf(brief.error)} onRetry={() => brief.refetch()} /> : null}
      <ul className="grid gap-1 text-sm">
        {rows.map((item) => (
          <li key={`${item.entity}-${item.id}`}><DueLink item={item} /></li>
        ))}
        {!brief.isPending && !rows.length ? <li className="text-muted">Таких сроков нет.</li> : null}
      </ul>
    </Panel>
  );
}
