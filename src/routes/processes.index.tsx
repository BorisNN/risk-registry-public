import { RegistryPagination } from "@/components/registry-pagination";
import { Fragment, type ReactNode } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, DiscloseButton, EmptyState, ErrorNote, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, Th, recordLinkClass } from "@/components/ui";
import { getAccess, getCatalogs, getProcess, listProcessesPage } from "@/lib/registry/api";
import { dictValues, messageOf, assessedLine } from "@/lib/registry/format";
import { useMemoryState, useRestoreScroll } from "@/lib/registry/registry-memory";
import type { ProcessFilter, ProcessRow, SubRow } from "@/lib/registry/types";
import { useAuthedQuery, useDebouncedValue } from "@/lib/registry/use-data";

export const Route = createFileRoute("/processes/")({ component: ProcessesPage });

function ProcessesPage() {
  return (
    <Shell>
      <ProcessesScreen />
    </Shell>
  );
}

function matches(value: unknown) {
  if (!Array.isArray(value)) return [] as { id: string; name: string }[];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const row = item as { id?: string; name?: string };
    return row.id && row.name ? [{ id: row.id, name: row.name }] : [];
  });
}

function filtersOn(filter: ProcessFilter) {
  return Boolean(filter.q || filter.unit || filter.direction || filter.mine);
}

function ProcessesScreen() {
  const [filter, setFilter] = useMemoryState<ProcessFilter>("processes.filter", { q: "", unit: "", direction: "", mine: false });
  const [openIds, setOpenIds] = useMemoryState<string[]>("processes.open", []);
  useRestoreScroll("processes.scroll");
  const q = useDebouncedValue(filter.q);
  const requestFilter = { ...filter, q };
  const filterKey = JSON.stringify(requestFilter);
  const [paging, setPaging] = useMemoryState("processes.paging", { filterKey, page: 1, size: 50 });
  const page = paging.filterKey === filterKey ? paging.page : 1;
  const size = paging.size;
  const setPage = (page: number) => setPaging({ filterKey, page, size });
  const query = useAuthedQuery(["processes", "page", requestFilter, page, size], () => listProcessesPage({ data: { filter: requestFilter, page, size } }));
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries"]], () => getCatalogs({ data: ["dictionaries"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const canExchange = Boolean(access.data?.isAdmin || access.data?.allows["view.exchange"]);
  const rows = query.data?.rows ?? [];

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Процессы"
        lede="Стрелка раскрывает состав и связи. Название открывает карточку."
        actions={
          <>
            {canEdit ? (
              <Link to="/processes/new" className="inline-flex h-11 items-center rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg">Новый процесс</Link>
            ) : null}
            {canExchange ? (
              <Link to="/exchange" className="inline-flex h-11 items-center rounded-sm border border-line-strong bg-surface px-4 text-sm font-medium">
                Импорт и экспорт
              </Link>
            ) : null}
          </>
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input
          value={filter.q}
          onChange={(event) => setFilter({ ...filter, q: event.target.value })}
          placeholder="Название, код или владелец"
          aria-label="Поиск процесса"
          className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm sm:col-span-2"
        />
        <SelectInput aria-label="Направление" value={filter.direction} onChange={(event) => setFilter({ ...filter, direction: event.target.value })}>
          <option value="">Все направления</option>
          {dictValues(catalogs.data?.dictionaries, "direction").map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
        <SelectInput aria-label="Подразделение" value={filter.unit} onChange={(event) => setFilter({ ...filter, unit: event.target.value })}>
          <option value="">Все подразделения</option>
          {dictValues(catalogs.data?.dictionaries, "unit").map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant={filter.mine ? "secondary" : "primary"} onClick={() => setFilter({ ...filter, mine: false })}>Все</Button>
        <Button variant={filter.mine ? "primary" : "secondary"} onClick={() => setFilter({ ...filter, mine: true })}>Создано мной</Button>
        {filtersOn(filter) ? <Button variant="ghost" onClick={() => setFilter({ q: "", unit: "", direction: "", mine: false })}>Сбросить фильтры</Button> : null}
      </div>
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {query.data ? <RegistryPagination page={page} size={size} count={rows.length} hasNext={query.data.hasNext} busy={query.isFetching}
        onPage={setPage} onSize={size => setPaging({ filterKey, page: 1, size })} /> : null}
      {query.data && rows.length === 0 ? (
        <EmptyState title={filtersOn(filter) ? "Ничего не найдено" : "Процессов нет"} body={filtersOn(filter) ? "Измените поиск или сбросьте фильтры." : "Добавьте процесс."} />
      ) : null}
      {rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th className="w-12"><span className="sr-only">Раскрытие</span></Th>
              <Th>Процесс</Th>
              <Th>Подразделения</Th>
              <Th>Владелец</Th>
              <Th>Направление</Th>
              <Th>Риски</Th>
              <Th>Самооценка</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <ProcessRows
                key={row.id}
                row={row}
                open={openIds.includes(row.id)}
                onToggle={() => setOpenIds(openIds.includes(row.id) ? openIds.filter((id) => id !== row.id) : [...openIds, row.id])}
              />
            ))}
          </tbody>
        </TableWrap>
      ) : null}
    </div>
  );
}

function ProcessRows({ row, open, onToggle }: { row: ProcessRow; open: boolean; onToggle: () => void }) {
  const detail = useAuthedQuery(["process", row.id], () => getProcess({ data: row.id }), open);
  const found = matches(row.matchedSubs);
  const subs = detail.data?.subprocesses ?? [];
  const children = new Map<string, SubRow[]>();
  for (const sub of subs) {
    const parent = sub.parentSubId || "";
    children.set(parent, [...(children.get(parent) ?? []), sub]);
  }
  function branch(parent: string, depth: number): ReactNode[] {
    return (children.get(parent) ?? []).flatMap((sub) => [
      <tr key={sub.id} className="bg-canvas/40">
        <Td>{null}</Td>
        <Td>
          <span className="inline-flex min-w-0 items-baseline" style={{ paddingLeft: `${depth * 1.25}rem` }}>
            <Link data-card-navigation="related" to="/processes/$id" params={{ id: row.id }} search={{ sub: sub.id }} className={recordLinkClass}>{sub.name}</Link>
          </span>
          <span className="mt-1 block text-xs text-muted" style={{ paddingLeft: `${depth * 1.25}rem` }}>Подпроцесс{sub.owner ? ` · ${sub.owner}` : ""}</span>
        </Td>
        <Td>{row.units || "—"}</Td>
        <Td>{sub.owner || "—"}</Td>
        <Td>{row.direction || "—"}</Td>
        <Td>—</Td>
        <Td>—</Td>
      </tr>,
      ...branch(sub.id, depth + 1),
    ]);
  }

  return (
    <Fragment>
      <tr className="hover:bg-accent-soft/60">
        <Td>
          <DiscloseButton open={open} label={row.name} onClick={onToggle} />
        </Td>
        <Td>
          <Link data-card-navigation="related" to="/processes/$id" params={{ id: row.id }} className={recordLinkClass}>{row.name}</Link>
          <span className="mt-1 block font-mono text-xs text-muted">{row.id}</span>
          {found.length ? <span className="mt-1 block text-xs text-muted">Подпроцесс: {row.name} › {found.map((item) => item.name).join(", ")}</span> : null}
        </Td>
        <Td>{row.units || "—"}</Td>
        <Td>{row.owner || "—"}</Td>
        <Td>{row.direction || "—"}</Td>
        <Td>{row.riskCount}</Td>
        <Td>{assessedLine("самооценка", row.assessedOn, row.prevAssessedOn)}</Td>
      </tr>
      {open ? branch("", 1) : null}
      {open ? (
        <tr>
          <Td className="bg-accent-soft/30" colSpan={7}>
            {detail.isPending ? <p className="text-sm text-muted">Загрузка связанных данных…</p> : null}
            {detail.isError ? <ErrorNote message="Не удалось загрузить связанные данные" onRetry={() => detail.refetch()} /> : null}
            {detail.data ? <ProcessBrief data={detail.data} /> : null}
          </Td>
        </tr>
      ) : null}
    </Fragment>
  );
}

function ProcessBrief({ data }: { data: NonNullable<Awaited<ReturnType<typeof getProcess>>> }) {
  return (
    <div className="grid gap-3 text-sm">
      <p>{data.description || "Описание не указано."}</p>
      <div>
        <p className="font-medium">Риски</p>
        {data.risks.length === 0 ? <p className="text-muted">Нет связанных рисков.</p> : (
          <ul className="mt-1 grid gap-1">
            {data.risks.slice(0, 8).map((risk) => (
              <li key={risk.linkId}>
                <Link data-card-navigation="related" to="/risks/$id" params={{ id: risk.id }} className={recordLinkClass}>{risk.name}</Link>
                {risk.subprocessName ? <span className="text-muted"> · {risk.subprocessName}</span> : null}
              </li>
            ))}
            {data.risks.length > 8 ? <li className="text-muted">Ещё {data.risks.length - 8}</li> : null}
          </ul>
        )}
      </div>
      <div>
        <p className="font-medium">Ресурсы</p>
        {data.it.length + data.os.length === 0 ? <p className="text-muted">Нет связанных ресурсов.</p> : (
          <ul className="mt-1 grid gap-1">
            {data.it.map((item) => <li key={`it-${item.linkId}`}>ИТ · <Link data-card-navigation="related" to="/assets" search={{ card: `it:${item.id}` }} className={recordLinkClass}>{item.name}</Link></li>)}
            {data.os.map((item) => <li key={`os-${item.linkId}`}>Исполнитель · <Link data-card-navigation="related" to="/assets" search={{ card: `os:${item.id}` }} className={recordLinkClass}>{item.name}</Link></li>)}
          </ul>
        )}
      </div>
      <p className="text-xs text-muted">Связи меняются в карточке, не в этом списке.</p>
    </div>
  );
}

