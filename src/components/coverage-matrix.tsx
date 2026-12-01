import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { Button, ErrorNote, Field, Panel, SelectInput, TableWrap, Td, Th } from "@/components/ui";
import { CoverageBadge } from "@/components/coverage-chips";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { messageOf } from "@/lib/registry/format";
import { FRAMEWORKS, measureReference, type FrameworkCode } from "@/lib/registry/framework/catalog";
import { COVERAGE_KINDS, COVERAGE_STATUSES, type CoverageKind, type CoverageRow, type CoverageStatus } from "@/lib/registry/framework/coverage";
import { getCoverage } from "@/lib/registry/framework/coverage-api";
import { useAuthedQuery } from "@/lib/registry/use-data";

const PAGE_SIZE = 8;

function entityKey(row: CoverageRow) {
  return `${row.entityKind}:${row.entityId}`;
}

export function CoverageMatrix() {
  const userId = useCurrentUserState().user?.id;
  const [framework, setFramework] = useState<FrameworkCode | "">("");
  const [kind, setKind] = useState<CoverageKind | "">("");
  const [status, setStatus] = useState<CoverageStatus | "">("");
  const [page, setPage] = useState(0);
  const filter = { framework: framework || undefined, entityKind: kind || undefined, status: status || undefined };
  const query = useAuthedQuery(["coverage", userId, filter], () => getCoverage({ data: filter }));
  const rows = query.data ?? [];
  const entities = new Map<string, CoverageRow>();
  for (const row of rows) entities.set(entityKey(row), row);
  const sorted = [...entities.entries()].sort(([, a], [, b]) => a.entityName.localeCompare(b.entityName, "ru") || entityKey(a).localeCompare(entityKey(b)));
  const pages = Math.ceil(sorted.length / PAGE_SIZE);
  const activePage = Math.min(page, Math.max(0, pages - 1));
  const columns = sorted.slice(activePage * PAGE_SIZE, (activePage + 1) * PAGE_SIZE);
  const visible = new Set(columns.map(([key]) => key));
  const measures = new Map<number, { measure: CoverageRow; links: Map<string, CoverageRow> }>();
  for (const row of rows) {
    const key = entityKey(row);
    if (!visible.has(key)) continue;
    const entry = measures.get(row.measureId) ?? { measure: row, links: new Map() };
    entry.links.set(key, row);
    measures.set(row.measureId, entry);
  }

  return <Panel className="grid gap-4">
    <h2 className="text-xl">Матрица покрытия</h2>
    <p className="text-sm text-muted">Строки — меры, столбцы — связанные карточки. Откройте карточку, чтобы увидеть подтверждения.</p>
    <div className="grid gap-3 md:grid-cols-3">
      <Field label="Документ"><SelectInput value={framework} onChange={event => { setFramework(event.target.value as FrameworkCode | ""); setPage(0); }}>
        <option value="">Все документы</option>
        {Object.entries(FRAMEWORKS).map(([key, item]) => <option key={key} value={key}>{item.title}</option>)}
      </SelectInput></Field>
      <Field label="Тип объекта"><SelectInput value={kind} onChange={event => { setKind(event.target.value as CoverageKind | ""); setPage(0); }}>
        <option value="">Все типы</option>
        {Object.entries(COVERAGE_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectInput></Field>
      <Field label="Статус"><SelectInput value={status} onChange={event => { setStatus(event.target.value as CoverageStatus | ""); setPage(0); }}>
        <option value="">Все статусы</option>
        {Object.entries(COVERAGE_STATUSES).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
      </SelectInput></Field>
    </div>
    {query.isPending ? <p className="text-sm text-muted" role="status">Загружаем матрицу</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data?.length === 0 ? <p className="text-sm text-muted">По выбранным фильтрам связей нет. Выберите другой документ или статус.</p> : null}
    {columns.length ? <TableWrap>
      <thead><tr><Th>Мера</Th>{columns.map(([key, row]) =>
        <Th key={key}>
          {row.entityKind === "process" ? <Link data-card-navigation="related" to="/processes/$id" params={{ id: row.entityId }} className="underline">{row.entityName}</Link>
            : row.entityKind === "bcp" ? <Link data-card-navigation="related" to="/bcp" search={{ id: Number(row.entityId) }} className="underline">{row.entityName}</Link>
            : row.entityKind === "risk" ? <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.entityId }} className="underline">{row.entityName}</Link>
              : row.entityName}
          <span className="block text-xs text-muted">{COVERAGE_KINDS[row.entityKind]} · {row.entityKind === "asset" ? row.entityId.split(":").slice(1).join(":") : row.entityId}</span>
        </Th>
      )}</tr></thead>
      <tbody>{[...measures.values()].map(({ measure, links }) => <tr key={measure.measureId}>
        <Td>{measure.measureTitle}<span className="block text-xs text-muted">{measure.measureActive ?
          <Link to="/frameworks" search={{ document: measure.frameworkCode, clause: measure.clauseCode }} className="underline underline-offset-2">
            {measureReference(measure.frameworkCode, measure.clauseCode)}
          </Link> : measureReference(measure.frameworkCode, measure.clauseCode)}</span></Td>
        {columns.map(([key]) => {
          const link = links.get(key);
          return <Td key={key}>{link ? <CoverageBadge status={link.status} review={link.review} /> : "—"}</Td>;
        })}
      </tr>)}</tbody>
    </TableWrap> : null}
    {pages > 1 ? <div className="flex flex-wrap items-center gap-2">
      <Button type="button" variant="secondary" disabled={activePage === 0} onClick={() => setPage(activePage - 1)}>Назад</Button>
      <span className="text-sm text-muted">{activePage + 1} из {pages}</span>
      <Button type="button" variant="secondary" disabled={activePage + 1 >= pages} onClick={() => setPage(activePage + 1)}>Далее</Button>
    </div> : null}
  </Panel>;
}
