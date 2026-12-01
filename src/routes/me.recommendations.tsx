import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { useResilienceEditor } from "@/components/resilience-form";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, PageHeader, PageSkeleton, Panel, SelectInput, TableWrap, Td, TextArea, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { ownerWorkAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { formatDateTime } from "@/lib/registry/audit-view";
import { messageOf } from "@/lib/registry/format";
import { getOwnerRecommendations, putOwnerRecommendation } from "@/lib/registry/owner/api";
import type { OwnerRecommendation, RemediationInput } from "@/lib/registry/owner/model";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/me/recommendations")({
  validateSearch: (search: Record<string, unknown>): { id?: string } => ({ id: typeof search.id === "string" ? search.id.slice(0, 80) : undefined }),
  component: () => <Shell><Recommendations /></Shell>,
});

function Recommendations() {
  const { id } = Route.useSearch();
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = ownerWorkAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const query = useAuthedQuery(["owner-recommendations", userId, id], () => getOwnerRecommendations({ data: id }), rights.remediate);
  const data = query.data;
  return <div className="grid gap-4">
    <PageHeader kicker="Работа владельца" title="Мои рекомендации" lede="Отметьте начало работы или передайте выполненную рекомендацию на постконтроль."
      actions={<Link to="/me/tasks" className="text-sm underline underline-offset-2">Мои задачи</Link>} />
    {rights.remediate && query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data?.selected ? <>
      <Link to="/me/recommendations" className="text-sm underline underline-offset-2">К списку рекомендаций</Link>
      <Recommendation key={data.selected.id} row={data.selected} />
    </> : data?.rows.length ? <TableWrap><thead><tr><Th>Рекомендация</Th><Th>Процесс</Th><Th>Срок</Th><Th>Статус</Th></tr></thead>
      <tbody>{data.rows.map(row => <tr key={row.id}>
        <Td><Link to="/me/recommendations" search={{ id: row.id }} className="underline underline-offset-2">{row.title}</Link></Td>
        <Td>{row.process || "—"}</Td><Td>{row.dueOn || "—"}</Td><Td>{row.status}</Td>
      </tr>)}</tbody>
    </TableWrap> : data ? <EmptyState title="Рекомендаций пока нет" body="Здесь появятся рекомендации, связанные с вашими процессами или рисками." /> : null}
  </div>;
}

function Recommendation({ row }: { row: OwnerRecommendation }) {
  const [status, setStatus] = useState<RemediationInput["status"]>("В работе");
  const [note, setNote] = useState("");
  const { busy, error, run } = useResilienceEditor(() => setNote(""));
  const canEdit = row.status === "Открыта" || row.status === "В работе";
  return <Panel className="grid gap-4">
    <div>
      <h2 className="text-xl">{row.title}</h2>
      <p className="text-sm text-muted">{row.status}{row.dueOn ? ` · срок ${row.dueOn}` : ""}{row.riskLevel ? ` · риск ${row.riskLevel.toLowerCase()}` : ""}</p>
    </div>
    {row.body ? <p className="whitespace-pre-wrap text-sm">{row.body}</p> : null}
    {row.owner ? <p className="text-sm">Ответственный · {row.owner}</p> : null}
    {row.process ? <p className="text-sm">Процесс · {row.process}</p> : null}
    {canEdit ? <form className="grid gap-3 border-t border-line pt-3" onSubmit={event => {
      event.preventDefault();
      if (!busy) void run(() => putOwnerRecommendation({ data: { id: row.id, status, note } }));
    }}>
      <Field label="Статус исполнения"><SelectInput value={status} disabled={busy} onChange={event => setStatus(event.target.value as RemediationInput["status"])}>
        <option>В работе</option><option>Выполнена</option>
      </SelectInput></Field>
      <Field label="Комментарий к исполнению" hint={status === "Выполнена" ? "Укажите, что выполнено. Можно добавить ссылку на материалы." : undefined}>
        <TextArea required={status === "Выполнена"} maxLength={2000} value={note} disabled={busy} onChange={event => setNote(event.target.value)} />
      </Field>
      {error ? <ErrorNote message={error} /> : null}
      <Button type="submit" className="justify-self-start" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить исполнение"}</Button>
    </form> : null}
    {row.history.length ? <div className="grid gap-2">
      <h3 className="font-medium">История исполнения</h3>
      {row.history.map(item => <div key={item.id} className="border-t border-line pt-2 text-sm">
        <p className="text-muted">{formatDateTime(item.createdAt)} · {item.author} · {item.status}</p>
        {item.note ? <p className="whitespace-pre-wrap">{item.note}</p> : null}
      </div>)}
    </div> : null}
  </Panel>;
}
