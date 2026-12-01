import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, Field, PageHeader, PageSkeleton, TableWrap, Td, Th } from "@/components/ui";
import { roleTitle } from "@/lib/registry/access";
import { messageOf } from "@/lib/registry/format";
import { JOURNAL_FILTERS, type JournalFilter } from "@/lib/registry/on/journal-data";
import { getOnJournal } from "@/lib/registry/on/resilience-api";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/on/journal")({ component: () => <Shell><Journal /></Shell> });

function Journal() {
  const [filter, setFilter] = useState<JournalFilter>("all");
  const [cursors, setCursors] = useState<number[]>([]);
  const before = cursors.at(-1) ?? null;
  const query = useAuthedQuery(["on-journal", filter, before], () => getOnJournal({ data: { filter, before } }));
  const next = query.data?.next;
  return <div className="grid gap-4">
    <PageHeader title="Журнал ОН и стандартов" lede="Утверждения, выгрузки и изменения данных операционной надёжности и покрытия стандартов." />
    <Field label="Тип действия">
      <select className="rounded-md border border-line bg-surface px-3 py-2 text-sm" value={filter}
        onChange={event => { setFilter(event.target.value as JournalFilter); setCursors([]); }}>
        {Object.entries(JOURNAL_FILTERS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </select>
    </Field>
    {query.isPending ? <PageSkeleton /> : query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />
      : !query.data?.rows.length ? <p className="text-sm text-muted">Записей с таким фильтром нет.</p>
      : <TableWrap>
        <thead><tr><Th>Время</Th><Th>Действие</Th><Th>Объект</Th><Th>Автор</Th></tr></thead>
        <tbody>{query.data.rows.map(row => <tr key={row.id}>
          <Td>{new Date(row.createdAt).toLocaleString("ru-RU", { timeZone: "Europe/Moscow" })}</Td>
          <Td>{row.summary}{row.detail ? <details className="mt-1">
            <summary className="cursor-pointer text-xs text-muted">Детали записи</summary>
            <pre className="mt-1 max-w-xl whitespace-pre-wrap break-all text-xs">{row.detail}</pre>
          </details> : null}</Td>
          <Td>{row.entityId}</Td>
          <Td>{row.actorLabel || "—"}{row.actorRole ? <span className="block text-xs text-muted">
            {row.actorRole === "admin" ? "Администратор" : roleTitle(row.actorRole)}
          </span> : null}</Td>
        </tr>)}</tbody>
      </TableWrap>}
    <div className="flex flex-wrap gap-2">
      {cursors.length ? <Button type="button" variant="secondary" onClick={() => setCursors(cursors.slice(0, -1))}>Новые записи</Button> : null}
      {next ? <Button type="button" variant="secondary" onClick={() => setCursors([...cursors, next])}>Более ранние записи</Button> : null}
    </div>
  </div>;
}
