import { Fragment, useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, DiscloseButton, EmptyState, ErrorNote, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, Th, recordLinkClass } from "@/components/ui";
import { listTransfers } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useMemoryState } from "@/lib/registry/registry-memory";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/transfers")({
  component: () => (
    <Shell>
      <TransfersScreen />
    </Shell>
  ),
});

function TransfersScreen() {
  const query = useAuthedQuery(["transfers"], () => listTransfers());
  const [q, setQ] = useMemoryState("transfers.q", "");
  const [kind, setKind] = useMemoryState("transfers.kind", "");
  const [from, setFrom] = useMemoryState("transfers.from", "");
  const [to, setTo] = useMemoryState("transfers.to", "");
  const [open, setOpen] = useState("");
  const rows = (query.data ?? []).filter((row) => {
    const words = q.trim().toLowerCase();
    if (words && !`${row.riskName} ${row.counterparty} ${row.contract}`.toLowerCase().includes(words)) return false;
    if (kind && row.kind !== kind) return false;
    if (from && (!row.dueOn || row.dueOn < from)) return false;
    if (to && (!row.dueOn || row.dueOn > to)) return false;
    return true;
  });
  const kinds = [...new Set((query.data ?? []).map((row) => row.kind).filter(Boolean))];
  const filtered = Boolean(q || kind || from || to);
  const create = <Link to="/risks" className="inline-flex h-11 items-center rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg">Оформить передачу</Link>;

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Передача рисков"
        lede="Название риска открывает риск. «Открыть передачу» открывает именно эту запись."
        actions={create}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input aria-label="Поиск передачи" value={q} onChange={(event) => setQ(event.target.value)} placeholder="Риск, контрагент или договор" className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" />
        <SelectInput aria-label="Вид передачи" value={kind} onChange={(event) => setKind(event.target.value)}>
          <option value="">Все виды</option>
          {kinds.map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
        <input aria-label="Срок с" type="date" value={from} onChange={(event) => setFrom(event.target.value)} className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" />
        <input aria-label="Срок по" type="date" value={to} onChange={(event) => setTo(event.target.value)} className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" />
      </div>
      {filtered ? <Button variant="ghost" className="w-fit" onClick={() => { setQ(""); setKind(""); setFrom(""); setTo(""); }}>Сбросить фильтры</Button> : null}
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {query.data ? <p className="text-sm text-muted">Найдено {rows.length}{query.data.length !== rows.length ? ` из ${query.data.length}` : ""}</p> : null}
      {query.data && rows.length === 0 ? (
        <EmptyState title={filtered ? "Ничего не найдено" : "Передач ещё нет"} body={filtered ? "Измените поиск или сбросьте фильтры." : "Запись создаётся из карточки риска."} action={filtered ? undefined : create} />
      ) : null}
      {rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th className="w-12"><span className="sr-only">Раскрытие</span></Th>
              <Th>Риск</Th>
              <Th>Вид</Th>
              <Th>Контрагент</Th>
              <Th>Договор</Th>
              <Th>Срок</Th>
              <Th>Запись</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <Fragment key={row.id}>
                <tr>
                  <Td><DiscloseButton open={open === row.id} label={row.riskName} onClick={() => setOpen(open === row.id ? "" : row.id)} /></Td>
                  <Td>
                    <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.riskId }} className={recordLinkClass}>{row.riskName}</Link>
                  </Td>
                  <Td>{row.kind}</Td>
                  <Td>{row.counterparty || "—"}</Td>
                  <Td>{row.contract || "—"}{row.pyrusTaskId ? ` · Pyrus ${row.pyrusTaskId}` : ""}</Td>
                  <Td>{row.dueOn || "—"}</Td>
                  <Td>
                    <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.riskId }} search={{ transfer: row.id }} className={recordLinkClass}>Открыть передачу</Link>
                  </Td>
                </tr>
                {open === row.id ? (
                  <tr>
                    <Td colSpan={7} className="bg-accent-soft/30">{row.description || "Описание не указано. Наличие договора или наступление срока не означает, что передача завершена."}</Td>
                  </tr>
                ) : null}
              </Fragment>
            ))}
          </tbody>
        </TableWrap>
      ) : null}
    </div>
  );
}
