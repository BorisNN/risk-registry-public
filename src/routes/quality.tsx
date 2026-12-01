import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { ErrorNote, PageHeader, PageSkeleton, Panel, TableWrap, Td, Th } from "@/components/ui";
import { getQuality } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { qualityLabel } from "@/lib/registry/ui-copy";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/quality")({
  component: () => (
    <Shell>
      <QualityScreen />
    </Shell>
  ),
});

function QualityScreen() {
  const query = useAuthedQuery(["quality"], () => getQuality());
  if (query.isPending) return <PageSkeleton />;
  if (query.isError || !query.data) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  const data = query.data;
  return (
    <div className="grid gap-6">
      <PageHeader
        kicker={data.personal ? "Ваш периметр" : "Организация"}
        title="Качество данных"
        lede={data.personal
          ? "Ошибки целостности, предупреждения и рекомендации по вашим процессам и рискам разделены. Ноль в рекомендации не означает, что карточка ошибочна."
          : "Ошибки целостности, предупреждения и рекомендации по детализации считаются отдельно. Ручной контроль без системы и конечный процесс без подпроцессов ошибкой не являются."}
      />
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {data.tables.map((item) => (
          <Panel key={item.label} className="p-4">
            <p className="text-sm text-muted">{item.label}</p>
            <p className="mt-1 font-display text-3xl">{item.rows}</p>
          </Panel>
        ))}
      </div>
      {([
        ["error", "Ошибки целостности"],
        ["warning", "Предупреждения"],
        ["advice", "Рекомендации по детализации"],
      ] as const).map(([severity, title]) => {
        const items = data.gaps.filter((item) => (item.severity ?? "warning") === severity);
        return (
          <Panel key={severity} className="grid gap-3">
            <h2 className="text-xl">{title}</h2>
            {items.length === 0 ? <p className="text-sm text-muted">Таких правил нет.</p> : null}
            <ul className="grid gap-2">
              {items.map((item) => (
                <li key={item.label} className="flex items-baseline justify-between gap-4 text-sm">
                  <span>
                    {item.href ? <a href={item.href} className="underline underline-offset-2">{item.label}</a> : item.label}
                    <span className="mt-0.5 block text-xs text-muted">{item.hint}</span>
                  </span>
                  <span className="font-display text-2xl">{item.count}</span>
                </li>
              ))}
            </ul>
          </Panel>
        );
      })}
      <Panel className="grid gap-3">
        <h2 className="text-xl">По подразделениям</h2>
        {data.units.length === 0 ? <p className="text-sm text-muted">Подразделения появятся, когда процессы будут к ним привязаны.</p> : null}
        {data.units.length > 0 ? (
          <TableWrap>
            <thead>
              <tr>
                <Th>Подразделение</Th>
                <Th>Процессы</Th>
                <Th>Риски</Th>
                <Th>Риски без контроля</Th>
              </tr>
            </thead>
            <tbody>
              {data.units.map((row) => (
                <tr key={row.unit}>
                  <Td>{row.unit}</Td>
                  <Td>{row.processes}</Td>
                  <Td>{row.risks}</Td>
                  <Td>{row.openRisks}</Td>
                </tr>
              ))}
            </tbody>
          </TableWrap>
        ) : null}
      </Panel>
      <Panel className="grid gap-3">
        <h2 className="text-xl">Заполненность полей</h2>
        <TableWrap>
          <thead>
            <tr>
              <Th>Тип объекта</Th>
              <Th>Реквизит</Th>
              <Th>Заполнено</Th>
            </tr>
          </thead>
          <tbody>
            {data.fill.map((row) => (
              <tr key={`${row.entity}-${row.field}`}>
                <Td>{qualityLabel(row.entity)}</Td>
                <Td>{qualityLabel(row.field)}</Td>
                <Td>
                  {row.filled} из {row.total}
                </Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      </Panel>
    </div>
  );
}

