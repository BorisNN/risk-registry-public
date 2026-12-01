import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { onAccess } from "@/lib/registry/access";
import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, PageHeader, PageSkeleton, TableWrap, Td, Th } from "@/components/ui";
import { getAccess, getReports } from "@/lib/registry/api";
import { downloadCsv, messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";
import { cn } from "@/lib/cn";

export const Route = createFileRoute("/reports")({
  component: () => (
    <Shell>
      <ReportsScreen />
    </Shell>
  ),
});

function ReportsScreen() {
  const query = useAuthedQuery(["reports"], () => getReports());
  const on = onAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const [active, setActive] = useState("map");
  if (query.isPending) return <PageSkeleton />;
  if (query.isError || !query.data) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  const current = query.data.find((item) => item.id === active) ?? query.data[0];
  if (!current) return null;

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="Срезы"
        title="Аналитика и выгрузки"
        lede="Срезы тех же записей реестра на момент открытия страницы. Конкретная строка открывает свою карточку, сводный текст остаётся текстом."
        actions={
          <Button
            variant="secondary"
            onClick={() => downloadCsv(`${current.title}.csv`, current.columns, current.rows)}
          >
            Скачать CSV
          </Button>
        }
      />
      {REPORT_FORMS_VISIBLE && on.read ? <div className="flex flex-wrap gap-3 text-sm">
        <Link to="/reports/0420721" className="underline underline-offset-2">Сборник 0420721</Link>
        <Link to="/reports/0420722" className="underline underline-offset-2">0420722 · подготовка данных</Link>
      </div> : null}
      <div className="flex gap-2 overflow-x-auto">
        {query.data.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setActive(item.id)}
            className={cn(
              "h-11 shrink-0 rounded-sm px-3 text-sm",
              item.id === current.id ? "bg-accent text-accent-fg" : "bg-surface text-muted",
            )}
          >
            {item.title}
          </button>
        ))}
      </div>
      {current.rows.length === 0 ? (
        <EmptyState title="Нет данных" body="Данные появятся после добавления соответствующих записей в систему." />
      ) : (
        <TableWrap>
          <thead>
            <tr>
              {current.columns.map((column) => (
                <Th key={column}>{column}</Th>
              ))}
            </tr>
          </thead>
          <tbody>
            {current.rows.map((row, index) => (
              <tr key={index}>
                {row.map((cell, cellIndex) => {
                  const link = current.links?.[index]?.[cellIndex];
                  return (
                    <Td key={cellIndex} className="whitespace-pre-line">
                      {link ? <ReportLink link={link} text={cell || "—"} /> : (cell || "—")}
                    </Td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

function ReportLink({ link, text }: { link: { kind: "process" | "risk" | "control" | "kri"; id: string; focus?: string }; text: string }) {
  if (link.kind === "process") {
    return <Link data-card-navigation="related" to="/processes/$id" params={{ id: link.id }} search={{ sub: link.focus }} className="underline underline-offset-2">{text}</Link>;
  }
  if (link.kind === "risk") return <Link data-card-navigation="related" to="/risks/$id" params={{ id: link.id }} className="underline underline-offset-2">{text}</Link>;
  if (link.kind === "control") return <Link data-card-navigation="related" to="/controls/$id" params={{ id: link.id }} className="underline underline-offset-2">{text}</Link>;
  return <Link data-card-navigation="related" to="/kri/$id" params={{ id: link.id }} className="underline underline-offset-2">{text}</Link>;
}
