import { Fragment } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, DiscloseButton, EmptyState, ErrorNote, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, Th, recordLinkClass } from "@/components/ui";
import { getAccess, getCatalogs, listControls } from "@/lib/registry/api";
import { dictValues, messageOf } from "@/lib/registry/format";
import { useMemoryState, useRestoreScroll } from "@/lib/registry/registry-memory";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/controls/")({ component: ControlsPage });

type ControlFilter = { q: string; controlType: string };

function ControlsPage() {
  return (
    <Shell>
      <ControlsRegistry />
    </Shell>
  );
}

function ControlsRegistry() {
  const [filter, setFilter] = useMemoryState<ControlFilter>("controls.filter", { q: "", controlType: "" });
  const [openIds, setOpenIds] = useMemoryState<string[]>("controls.open", []);
  useRestoreScroll("controls.scroll");
  const query = useAuthedQuery(["controls"], () => listControls());
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries"]], () => getCatalogs({ data: ["dictionaries"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const canEdit = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  const needle = filter.q.trim().toLowerCase();
  const rows = (query.data ?? []).filter((row) => {
    if (filter.controlType && row.controlType !== filter.controlType) return false;
    if (!needle) return true;
    return `${row.id} ${row.name} ${row.executor} ${row.owner} ${row.risks}`.toLowerCase().includes(needle);
  });

  return (
    <div className="grid gap-6">
      <PageHeader
        title="Контроли"
        lede="Название открывает карточку. Подробности оценки — в раскрытии строки."
        actions={canEdit ? (
          <Link to="/controls/new" className="inline-flex h-11 items-center rounded-sm bg-accent px-4 text-sm font-medium text-accent-fg">
            Новый контроль
          </Link>
        ) : null}
      />
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <input
          value={filter.q}
          onChange={(event) => setFilter({ ...filter, q: event.target.value })}
          placeholder="Код, название, исполнитель или риск"
          aria-label="Поиск контроля"
          className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm sm:col-span-2"
        />
        <SelectInput aria-label="Тип контроля" value={filter.controlType} onChange={(event) => setFilter({ ...filter, controlType: event.target.value })}>
          <option value="">Все типы</option>
          {dictValues(catalogs.data?.dictionaries, "control_type").map((item) => <option key={item}>{item}</option>)}
        </SelectInput>
        <Button variant="secondary" onClick={() => setFilter({ q: "", controlType: "" })}>Сбросить</Button>
      </div>
      {query.isPending ? <PageSkeleton /> : null}
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {query.data ? <p className="text-sm text-muted">Найдено: {rows.length}</p> : null}
      {query.data && rows.length === 0 ? <EmptyState title="Ничего не найдено" body="Измените поиск или добавьте контроль." /> : null}
      {rows.length > 0 ? (
        <TableWrap>
          <thead>
            <tr>
              <Th className="w-12"><span className="sr-only">Раскрытие</span></Th>
              <Th>Код</Th>
              <Th>Контроль</Th>
              <Th>Тип</Th>
              <Th>Исполнитель</Th>
              <Th>Оценка СУР</Th>
              <Th>Оценка аудита</Th>
              <Th>Риски</Th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => {
              const open = openIds.includes(row.id);
              const risks = row.riskLinks ?? [];
              const shown = risks.slice(0, 2);
              return (
                <Fragment key={row.id}>
                  <tr className="hover:bg-accent-soft/60">
                    <Td><DiscloseButton open={open} label={row.name} onClick={() => setOpenIds(open ? openIds.filter((id) => id !== row.id) : [...openIds, row.id])} /></Td>
                    <Td className="font-mono text-xs">{row.id}</Td>
                    <Td><Link data-card-navigation="related" to="/controls/$id" params={{ id: row.id }} className={recordLinkClass}>{row.name}</Link></Td>
                    <Td>{row.controlType || "—"}</Td>
                    <Td>{row.executor || "—"}</Td>
                    <Td>{row.surResult || "Не оценён"}</Td>
                    <Td>{row.auditResult || "Не оценён"}</Td>
                    <Td>
                      {shown.length === 0 ? "—" : shown.map((item) => (
                        <span key={item.id} className="block"><Link data-card-navigation="related" to="/risks/$id" params={{ id: item.id }} className={recordLinkClass}>{item.name}</Link></span>
                      ))}
                      {risks.length > shown.length ? <span className="text-xs text-muted">Ещё {risks.length - shown.length}</span> : null}
                    </Td>
                  </tr>
                  {open ? (
                    <tr>
                      <Td colSpan={8} className="bg-accent-soft/30">
                        <div className="grid gap-1 text-sm">
                          <p>Владелец: {row.owner || "не указан"} · периодичность: {row.frequency || "не заполнена"}</p>
                          <p>Оценка СУР: {row.surResult || "не оценён"}{row.surResult && !row.surAssessedOn ? " · дата не указана" : row.surAssessedOn ? ` · ${row.surAssessedOn}` : ""}</p>
                          <p>Оценка аудита: {row.auditResult || "не оценён"}{row.auditResult && !row.auditAssessedOn ? " · дата не указана" : row.auditAssessedOn ? ` · ${row.auditAssessedOn}` : ""}</p>
                          {risks.length ? (
                            <ul className="grid gap-1">
                              {risks.map((item) => <li key={item.id}><Link data-card-navigation="related" to="/risks/$id" params={{ id: item.id }} className={recordLinkClass}>{item.name}</Link></li>)}
                            </ul>
                          ) : <p className="text-muted">Связанных рисков нет.</p>}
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

