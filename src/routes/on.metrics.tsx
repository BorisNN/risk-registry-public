import { useState } from "react";
import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { EmptyState, ErrorNote, Field, PageHeader, PageSkeleton, TableWrap, Td, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { resilienceAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getOnMetrics } from "@/lib/registry/on/resilience-api";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/on/metrics")({
  component: () => <Shell><Metrics /></Shell>,
});

function Metrics() {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = useAuthedQuery(["access"], () => getAccess());
  const scope = resilienceAccess(access.data);
  const [date, setDate] = useState("");
  const [onlySignals, setOnlySignals] = useState(false);
  const query = useAuthedQuery(["on-metrics", userId, date], () => getOnMetrics({ data: { asOf: date || undefined } }), scope.metrics);
  const data = query.data;
  const rows = data?.rows.filter(row => !onlySignals || row.signals.length) ?? [];
  return <div className="grid gap-5">
    <PageHeader kicker="Операционная надёжность" title="Показатели операционной надёжности"
      lede="Фактический простой и деградация за 12 месяцев, действующие пороги и сигналы." />
    {!scope.metrics && access.data ? <EmptyState title="Раздел недоступен" body="Для просмотра нужны права на показатели ОН." /> : null}
    {scope.metrics ? <div className="flex flex-wrap items-end gap-4">
      <Field label="Дата расчёта"><TextInput type="date" min="2000-01-01" max="2100-12-31" value={date || data?.asOf || ""} onChange={e => setDate(e.target.value)} /></Field>
      <label className="flex h-11 items-center gap-2 text-sm"><input type="checkbox" checked={onlySignals} onChange={e => setOnlySignals(e.target.checked)} />Только строки с сигналами</label>
    </div> : null}
    {scope.metrics && query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data ? <p className="text-sm text-muted">План работы на {data.plannedQuarter.quarter}-й квартал {data.plannedQuarter.year} года. Открытые события показаны отдельно до фиксации восстановления.</p> : null}
    {data && !rows.length ? <EmptyState title="По фильтру строк нет" body="Снимите фильтр, чтобы увидеть все коды." /> : null}
    <p className="text-sm text-muted">В итог за 12 месяцев входят минуты внутри отчётного окна. Для порога одного события и ЦВВ длительность считается от начала события до восстановления или до конца отчётного периода, если восстановление произошло позже.</p>
    {rows.length ? <TableWrap><thead><tr><Th>Код ТПр</Th><Th>Суммарный факт / порог</Th><Th>Порог события / ЦВВ</Th><Th>Доля деградации</Th><Th>План работы</Th><Th>Сигналы</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.code}>
        <Td>{row.code}<span className="block text-xs text-muted">{row.title}</span></Td>
        <Td>{row.totalScope === "calendar_year" ? Math.round(row.calendarYearMinutes) : row.reportMinutes} / {row.total ?? "—"} мин
          <span className="block text-xs text-muted">{row.totalScope === "calendar_year" ? "Календарный год" : "12 месяцев"}</span>{row.openEvents ? <span className="block text-xs text-muted">Открыто событий · {row.openEvents}</span> : null}</Td>
        <Td>{row.downtime ?? "—"} / {row.rto ?? "—"} мин</Td>
        <Td>{row.maxDegradationPct ?? "—"} / {row.degradationPct ?? "—"}%</Td>
        <Td>{row.plannedMinutes === null ? "Не заполнен" : `${row.plannedMinutes} мин · ${row.confirmed ? "подтверждён" : "черновик"}`}</Td>
        <Td>{row.signals.length ? <ul className="grid gap-1 text-danger">{row.signals.map(signal => <li key={signal}>{signal}</li>)}</ul> : "—"}
          {row.changedSincePrevious ? <span className="block text-xs text-muted">Пороги изменились с прошлого квартала</span> : null}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
  </div>;
}
