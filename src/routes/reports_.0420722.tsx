import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { PageHeader, Panel } from "@/components/ui";

export const Route = createFileRoute("/reports_/0420722")({
  beforeLoad: () => {
    if (!REPORT_FORMS_VISIBLE) throw redirect({ to: "/reports", replace: true });
  },
  component: () => <Shell><div className="grid gap-5">
    <PageHeader kicker="Отчётность" title="0420722 · Подготовка данных"
      lede="Формирование отчётного пакета ещё не реализовано. Это навигатор к покрытию требований, а не готовая форма." />
    <Panel className="grid gap-3">
      <p className="text-sm">Для подготовки данных используется покрытие требований в действующем реестре мер.</p>
      <Link to="/frameworks" search={{ document: "CBR_757P", tab: "matrix" }} className="text-sm underline underline-offset-2">Покрытие Положения № 757-П</Link>
      <Link to="/frameworks" search={{ document: "GOST_57580_3", tab: "matrix" }} className="text-sm underline underline-offset-2">Покрытие ГОСТ Р 57580</Link>
      <Link to="/reports/0420721" className="text-sm underline underline-offset-2">Открыть сборник 0420721</Link>
    </Panel>
  </div></Shell>,
});
