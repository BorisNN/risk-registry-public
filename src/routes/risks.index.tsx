import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { RegistryPagination } from "@/components/registry-pagination";
import { Fragment, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, DiscloseButton, EmptyState, ErrorNote, LevelBadge, PageHeader, PageSkeleton, SelectInput, StatusBadge, TableWrap, Td, Th, recordLinkClass } from "@/components/ui";
import { getAccess, getCatalogs, listRisksPage, setRiskStatus } from "@/lib/registry/api";
import { dictValues, messageOf, assessedLine } from "@/lib/registry/format";
import { useMemoryState, useRestoreScroll } from "@/lib/registry/registry-memory";
import type { RiskFilter, RiskRow } from "@/lib/registry/types";
import { treatmentTitle } from "@/lib/registry/treatment";
import { useAuthedQuery, useRefresh, useDebouncedValue } from "@/lib/registry/use-data";

export const Route = createFileRoute("/risks/")({ component: RisksPage });

function linksOf(row: RiskRow) {
  const value = row.processLinks as unknown;
  if (!Array.isArray(value)) return [] as { processId: string; subprocessId: string; name: string }[];
  return value.flatMap((item) => {
    if (!item || typeof item !== "object") return [];
    const link = item as { processId?: string; subprocessId?: string; name?: string };
    return link.processId && link.name ? [{ processId: link.processId, subprocessId: link.subprocessId || "", name: link.name }] : [];
  });
}

function filtersOn(filter: RiskFilter) {
  return Boolean(filter.q || filter.levelAfter || filter.riskType || filter.status || filter.mine);
}

function RisksPage() {
  return (
    <Shell>
      <RisksScreen />
    </Shell>
  );
}

function RisksScreen() {
  const [filter, setFilter] = useMemoryState<RiskFilter>("risks.filter", { q: "", levelAfter: "", riskType: "", status: "", mine: false });
  const [openIds, setOpenIds] = useMemoryState<string[]>("risks.open", []);
  const [editing, setEditing] = useState("");
  useRestoreScroll("risks.scroll");
  const q = useDebouncedValue(filter.q);
  const requestFilter = { ...filter, q };
  const filterKey = JSON.stringify(requestFilter);
  const [paging, setPaging] = useMemoryState("risks.paging", { filterKey, page: 1, size: 50 });
  const page = paging.filterKey === filterKey ? paging.page : 1;
  const size = paging.size;
  const setPage = (page: number) => setPaging({ filterKey, page, size });
  const query = useAuthedQuery(["risks", "page", requestFilter, page, size], () => listRisksPage({ data: { filter: requestFilter, page, size } }));
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries"]], () => getCatalogs({ data: ["dictionaries"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS);
  const dict = catalogs.data?.dictionaries;
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const rows = query.data?.rows ?? [];

  async function changeStatus(id: string, status: string) {
    if (status.trim().toLowerCase() === "принят") {
      toast.message("Статус «Принят» не заменяет документ принятия. Если формы с обоснованием нет, сервер отклонит смену.");
    }
    try {
      await setRiskStatus({ data: { id, status } });
      await refresh();
      setEditing("");
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title="Реестр рисков"
        lede={canEdit ? "Название открывает карточку. Статус можно изменить в строке." : "Название открывает карточку."}
        actions={
          canEdit ? (
            <Link to="/risks/new" search={{ process: "" }} className="inline-flex h-11 items-center rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg">
              Добавить риск
            </Link>
          ) : null
        }
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input
          value={filter.q}
          onChange={(event) => setFilter({ ...filter, q: event.target.value })}
          placeholder="Код, название или владелец"
          aria-label="Поиск риска"
          className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm"
        />
        <SelectInput aria-label="Остаточный уровень" value={filter.levelAfter} onChange={(event) => setFilter({ ...filter, levelAfter: event.target.value })}>
          <option value="">Остаточный уровень</option>
          {dictValues(dict, "level").map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
        <SelectInput aria-label="Тип риска" value={filter.riskType} onChange={(event) => setFilter({ ...filter, riskType: event.target.value })}>
          <option value="">Все типы</option>
          {dictValues(dict, "risk_type").map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
        <SelectInput aria-label="Статус риска" value={filter.status} onChange={(event) => setFilter({ ...filter, status: event.target.value })}>
          <option value="">Все статусы</option>
          {dictValues(dict, "status").map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button variant={filter.mine ? "secondary" : "primary"} onClick={() => setFilter({ ...filter, mine: false })}>Все</Button>
        <Button variant={filter.mine ? "primary" : "secondary"} onClick={() => setFilter({ ...filter, mine: true })}>Создано мной</Button>
        {filtersOn(filter) ? <Button variant="ghost" onClick={() => setFilter({ q: "", levelAfter: "", riskType: "", status: "", mine: false })}>Сбросить фильтры</Button> : null}
      </div>
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {query.data ? <RegistryPagination page={page} size={size} count={rows.length} hasNext={query.data.hasNext} busy={query.isFetching}
        onPage={setPage} onSize={size => setPaging({ filterKey, page: 1, size })} /> : null}
      {query.data && rows.length === 0 ? <EmptyState title={filtersOn(filter) ? "Ничего не найдено" : "Рисков нет"} body={filtersOn(filter) ? "Измените поиск или сбросьте фильтры." : "Добавьте карточку или пройдите самооценку."} /> : null}
      {rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th className="w-12"><span className="sr-only">Раскрытие</span></Th>
              <Th>Код</Th>
              <Th>Риск</Th>
              <Th>Тип</Th>
              <Th>Исходный</Th>
              <Th>Остаточный</Th>
              <Th>Статус</Th>
              <Th>Процессы</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const open = openIds.includes(row.id);
              const links = linksOf(row);
              const shown = links.slice(0, 2);
              return (
                <Fragment key={row.id}>
                  <tr className="hover:bg-accent-soft/60">
                    <Td><DiscloseButton open={open} label={row.name} onClick={() => setOpenIds(open ? openIds.filter((id) => id !== row.id) : [...openIds, row.id])} /></Td>
                    <Td className="font-mono text-xs">{row.id}</Td>
                    <Td>
                      <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.id }} className={recordLinkClass}>{row.name}</Link>
                    </Td>
                    <Td>{row.riskType || "—"}</Td>
                    <Td><LevelBadge level={row.levelBefore} /></Td>
                    <Td><LevelBadge level={row.levelAfter} /></Td>
                    <Td>
                      {editing === row.id && canEdit ? (
                        <div className="grid gap-1">
                          <SelectInput aria-label={`Статус риска ${row.name}`} value={row.status} onChange={(event) => void changeStatus(row.id, event.target.value)} className="h-10">
                            {dictValues(dict, "status").map((item) => <option key={item}>{item}</option>)}
                          </SelectInput>
                          <p className="text-xs text-muted">«Принят» не заменяет документ принятия.</p>
                          <button type="button" className="text-left text-xs underline underline-offset-2" onClick={() => setEditing("")}>Отмена</button>
                        </div>
                      ) : (
                        <span className="flex flex-wrap items-center gap-2">
                          <StatusBadge status={row.status} />
                          {canEdit ? <button type="button" className="text-xs underline underline-offset-2" onClick={() => setEditing(row.id)}>Изменить</button> : null}
                        </span>
                      )}
                    </Td>
                    <Td>
                      {shown.length === 0 ? "—" : shown.map((link) => (
                        <span key={`${link.processId}-${link.subprocessId}`} className="block">
                          <Link data-card-navigation="related" to="/processes/$id" params={{ id: link.processId }} search={{ sub: link.subprocessId }} className={recordLinkClass}>{link.name}</Link>
                        </span>
                      ))}
                      {links.length > shown.length ? <span className="text-xs text-muted">Ещё {links.length - shown.length}</span> : null}
                    </Td>
                  </tr>
                  {open ? (
                    <tr>
                      <Td colSpan={8} className="bg-accent-soft/30">
                        <div className="grid gap-1 text-sm">
                          <p>Владелец: {row.owner || "не указан"} · внёс {row.authorLabel || "—"}</p>
                          <p>Контролей {row.controlCount} · индикаторов {row.kriCount}{treatmentTitle(row.treatment) ? ` · ${treatmentTitle(row.treatment)}` : ""}</p>
                          <p>{assessedLine("уровень", row.levelAssessedOn, row.levelPrevAssessedOn)}</p>
                          {links.length > shown.length ? (
                            <ul className="grid gap-1">
                              {links.map((link) => (
                                <li key={`${link.processId}:${link.subprocessId}:${link.name}`}>
                                  <Link data-card-navigation="related" to="/processes/$id" params={{ id: link.processId }} search={{ sub: link.subprocessId }} className={recordLinkClass}>{link.name}</Link>
                                </li>
                              ))}
                            </ul>
                          ) : null}
                        </div>
                      </Td>
                    </tr>
                  ) : null}
                </Fragment>
              );
            })}
          </tbody>
        </TableWrap>
      ) : null}
    </div>
  );
}

