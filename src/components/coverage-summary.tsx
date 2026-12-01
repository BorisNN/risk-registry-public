import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { CoverageBadge } from "@/components/coverage-chips";
import { Button, ErrorNote, Field, Panel, SelectInput, TableWrap, Td, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { FRAMEWORKS, measureReference, type FrameworkCode } from "@/lib/registry/framework/catalog";
import { getCoverageSummary, getCriticalCoverageGaps } from "@/lib/registry/framework/coverage-api";
import { COVERAGE_KINDS, COVERAGE_STATUSES, type CoverageKind, type CoverageStatus } from "@/lib/registry/framework/coverage";
import { coveragePercent, MISSING_PAGE_SIZE, type SummaryFilter, type SummaryRow } from "@/lib/registry/framework/coverage-summary";
import { useAuthedQuery } from "@/lib/registry/use-data";

const STATUSES = Object.keys(COVERAGE_STATUSES) as CoverageStatus[];
const LINK = "text-sm underline underline-offset-2";
const percent = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 1 });

function SummaryTable({ rows, onChoose }: { rows: SummaryRow[]; onChoose?: (code: FrameworkCode) => void }) {
  return <TableWrap>
    <thead><tr><Th>Документ</Th><Th>Связей</Th>{STATUSES.map(status => <Th key={status}>{COVERAGE_STATUSES[status]}</Th>)}<Th>К пересмотру</Th></tr></thead>
    <tbody>{rows.map(row => <tr key={row.frameworkCode}>
      <Td>{onChoose ? <button type="button" className={LINK} onClick={() => onChoose(row.frameworkCode)}>{FRAMEWORKS[row.frameworkCode].title}</button>
        : FRAMEWORKS[row.frameworkCode].title}</Td>
      <Td>{row.total}</Td>
      {STATUSES.map(status => <Td key={status} className="whitespace-nowrap tabular-nums">
        {percent.format(coveragePercent(row[status], row.total))}% <span className="text-xs text-muted">({row[status]})</span>
      </Td>)}
      <Td>{row.review}</Td>
    </tr>)}</tbody>
  </TableWrap>;
}

function RegistryLink({ kind, id, name, parentId }: { kind: CoverageKind; id: string; name: string; parentId?: string | null }) {
  if (kind === "process") return <Link data-card-navigation="related" to="/processes/$id" params={{ id }} className={LINK}>{name}</Link>;
  if (kind === "risk") return <Link data-card-navigation="related" to="/risks/$id" params={{ id }} className={LINK}>{name}</Link>;
  if (kind === "bcp") return <Link data-card-navigation="related" to="/bcp" search={{ id: Number(id) }} className={LINK}>{name}</Link>;
  if (kind === "plan_line") return <Link data-card-navigation="related" to="/plan/lines/$id" params={{ id }} className={LINK}>{name}</Link>;
  if (kind === "control") return <Link data-card-navigation="related" to="/controls" search={{ card: id }} className={LINK}>{name}</Link>;
  if (kind === "asset") return <Link data-card-navigation="related" to="/assets" search={{ card: id }} className={LINK}>{name}</Link>;
  if (kind === "kri") return <Link data-card-navigation="related" to="/kri" search={{ card: id }} className={LINK}>{name}</Link>;
  if (kind === "incident") return <Link data-card-navigation="related" to="/incidents" search={{ card: id }} className={LINK}>{name}</Link>;
  return <span>{name}{parentId ? <> · <Link data-card-navigation="related" to="/processes/$id" params={{ id: parentId }} className={LINK}>Открыть родительский процесс</Link></> : null}</span>;
}

export function CoverageSummary({ compact = false }: { compact?: boolean }) {
  const userId = useCurrentUserState().user?.id;
  const [filter, setFilter] = useState<SummaryFilter>({});
  const query = useAuthedQuery(["coverage-summary", userId, filter], () => getCoverageSummary({ data: filter }));
  const data = query.data;
  const choices = useAuthedQuery(["coverage-summary", userId, {}], () => getCoverageSummary({ data: {} })).data;
  const update = (patch: SummaryFilter) => setFilter(current => ({ ...current, ...patch, page: 0 }));
  const page = filter.page ?? 0;
  const totalMissing = data?.missing[0]?.total ?? 0;

  return <Panel className="grid gap-4">
    {compact ? <h2 className="text-xl">Покрытие практик</h2> : null}
    {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем сводку покрытия</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {!compact && choices ? <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Field label="Документ"><SelectInput value={filter.framework ?? ""} onChange={event => update({ framework: event.target.value as FrameworkCode || undefined })}>
          <option value="">Все документы</option>
          {Object.entries(FRAMEWORKS).map(([key, item]) => <option value={key} key={key}>{item.title}</option>)}
        </SelectInput></Field>
        <Field label="Статус"><SelectInput value={filter.status ?? ""} onChange={event => update({ status: event.target.value as CoverageStatus || undefined })}>
          <option value="">Все статусы</option>
          {STATUSES.map(status => <option value={status} key={status}>{COVERAGE_STATUSES[status]}</option>)}
        </SelectInput></Field>
        <Field label="Подразделение"><SelectInput value={filter.unit ?? ""} onChange={event => update({ unit: event.target.value || undefined })}>
          <option value="">Все подразделения</option>
          {choices.units.map(unit => <option key={unit}>{unit}</option>)}
        </SelectInput></Field>
        <Field label="Код ТПр"><SelectInput value={filter.techProcessCode ?? ""} onChange={event => update({ techProcessCode: event.target.value || undefined })}>
          <option value="">Все технологические процессы</option>
          {choices.techProcessCodes.map(code => <option key={code}>{code}</option>)}
        </SelectInput></Field>
      </div> : null}
    {data ? <>
      {data.scope === "owner" ? <>
        <h2 className="text-lg">Меры по вашим процессам и рискам</h2>
        {data.own.length ? <TableWrap>
          <thead><tr><Th>Карточка</Th><Th>Мера</Th><Th>Статус</Th></tr></thead>
          <tbody>{data.own.map(row => <tr key={`${row.kind}:${row.id}:${row.measureId}`}>
            <Td><RegistryLink kind={row.kind} id={row.id} name={row.name} /></Td>
            <Td>{row.title}<Link to="/frameworks" search={{ document: row.frameworkCode, clause: row.clauseCode }} className="block text-xs text-muted underline underline-offset-2">
              {measureReference(row.frameworkCode, row.clauseCode)}
            </Link></Td>
            <Td><CoverageBadge status={row.status} review={row.review} /></Td>
          </tr>)}</tbody>
        </TableWrap> : <p className="text-sm text-muted">В этом срезе у ваших процессов и рисков пока нет связанных мер. <Link to="/processes" className={LINK}>Открыть процессы</Link></p>}
      </> : <>
        <p className="text-sm text-muted">Проценты показывают долю каждого статуса среди всех связей с активными мерами документа. Связи без подтверждения или с просроченным пересмотром выделены отдельно. Фильтр по статусу оставляет документы, где встречается этот статус.</p>
        {data.rows.length ? <SummaryTable rows={data.rows} onChoose={data.scope === "registry" && !compact
          ? code => update({ framework: code, missingKind: data.kinds.includes("process") ? "process" : data.kinds[0] })
          : undefined} /> : <p className="text-sm text-muted">По выбранным фильтрам нет связей с активными мерами.</p>}
      </>}
      {compact ? <Link to="/frameworks/coverage" className={LINK}>Открыть сводку покрытия</Link> : null}
    </> : null}
      {!compact && choices?.scope === "registry" ? <section className="grid gap-3 border-t border-line pt-4">
        <h2 className="text-lg">Карточки без связанных мер</h2>
        <p className="text-sm text-muted">{filter.framework ? "Показаны карточки без связи с выбранным документом." : "Показаны карточки без связей с активными мерами."} Статус связи к этому списку не применяется.</p>
        <Field label="Тип карточки"><SelectInput value={filter.missingKind ?? ""} onChange={event => update({ missingKind: event.target.value as CoverageKind || undefined })}>
          <option value="">Выберите тип карточки</option>
          {choices.kinds.map(kind => <option value={kind} key={kind}>{COVERAGE_KINDS[kind]}</option>)}
        </SelectInput></Field>
        {filter.missingKind && data?.missing.length ? <ul className="grid gap-1">
          {data.missing.map(row => <li key={row.id}><RegistryLink {...row} /></li>)}
        </ul> : null}
        {filter.missingKind && data && !data.missing.length && page === 0 ? <p className="text-sm text-muted">В этом срезе карточек без связей нет.</p> : null}
        {page > 0 || totalMissing > MISSING_PAGE_SIZE ? <div className="flex flex-wrap items-center gap-2">
          <Button variant="secondary" disabled={page === 0} onClick={() => setFilter(current => ({ ...current, page: page - 1 }))}>Назад</Button>
          <span className="text-sm text-muted">Страница {page + 1}{totalMissing > 0 ? ` из ${Math.ceil(totalMissing / MISSING_PAGE_SIZE)}` : ""}</span>
          <Button variant="secondary" disabled={(page + 1) * MISSING_PAGE_SIZE >= totalMissing} onClick={() => setFilter(current => ({ ...current, page: page + 1 }))}>Далее</Button>
        </div> : null}
        <Link to="/frameworks" className={LINK}>Открыть каталог мер</Link>
      </section> : null}
  </Panel>;
}

export function CoverageGapsWidget() {
  const access = useAuthedQuery(["access"], () => getAccess()).data;
  const userId = useCurrentUserState().user?.id;
  if (!userId || !access || !(access.isAdmin || ((access.role === "sur" || access.role === "sur_head") &&
      access.allows["view.framework"] && access.allows["view.processes"] && access.allows["view.risks"]))) return null;
  return <CoverageGaps userId={userId} />;
}

function CoverageGaps({ userId }: { userId: string }) {
  const query = useAuthedQuery(["coverage-gaps", userId], () => getCriticalCoverageGaps());
  return <Panel className="grid gap-3">
    <h2 className="text-xl">Пробелы покрытия</h2>
    <p className="text-sm text-muted">До 10 мер со статусом «Запланировано» или «Неприменимо» по процессам с открытым высоким или критическим остаточным риском.</p>
    {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем меры</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data?.length ? <TableWrap>
      <thead><tr><Th>Мера</Th><Th>Запланировано</Th><Th>Неприменимо</Th></tr></thead>
      <tbody>{query.data.map(row => <tr key={row.measureId}>
        <Td>{row.title}<Link to="/frameworks" search={{ document: row.frameworkCode, clause: row.clauseCode }} className="block text-xs text-muted underline underline-offset-2">
              {measureReference(row.frameworkCode, row.clauseCode)}
            </Link></Td>
        <Td>{row.planned}</Td><Td>{row["n/a"]}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    {query.data?.length === 0 ? <p className="text-sm text-muted">Мер с этими статусами пока нет.</p> : null}
    <Link to="/frameworks/coverage" className={LINK}>Открыть сводку покрытия</Link>
  </Panel>;
}
