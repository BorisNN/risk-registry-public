import { ErrorNote, PageSkeleton, Panel } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getWorkplaceAnalytics } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

type Metric = { label: string; count: number; tone?: string };

const riskColors: Record<string, string> = {
  Критический: "bg-danger",
  Высокий: "bg-danger",
  Средний: "bg-warn",
  Низкий: "bg-ok",
  "Не оценено": "bg-muted",
};

function Distribution({ rows, category, unit }: { rows: Metric[]; category: string; unit: string }) {
  const max = Math.max(1, ...rows.map(({ count }) => count));
  return (
    <table className="w-full table-fixed text-left text-sm">
      <thead className="text-muted">
        <tr><th scope="col" className="pb-2 font-medium">{category}</th><th scope="col" className="w-24 pb-2 text-right font-medium">{unit}</th></tr>
      </thead>
      <tbody>
        {rows.map(({ label, count, tone }) => (
          <tr key={label} className="border-t border-line">
            <th scope="row" className="py-2 pr-3 font-normal">
              {label}
              <div aria-hidden="true" className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-line">
                <div className={`h-full rounded-full ${tone ?? "bg-accent"}`} style={{ width: `${count / max * 100}%` }} />
              </div>
            </th>
            <td className="text-right tabular-nums">{count}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function WorkplaceAnalytics() {
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["workplace-analytics", userId], () => getWorkplaceAnalytics());
  if (query.isPending) return <PageSkeleton />;
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  const data = query.data;
  if (!data) return null;
  const { change, controls } = data;
  const scope = data.scopeLabel === "Весь реестр" ? "Риски реестра без архивных записей"
    : data.scopeLabel === "Ваши процессы" ? "По вашим процессам" : `Подразделения: ${data.scopeLabel}`;

  return (
    <div className="grid min-w-0 gap-4 xl:grid-cols-2">
      <Panel className="min-w-0 space-y-3">
        <h2 className="text-xl">Остаточные риски</h2>
        <p className="break-words text-sm text-muted">{scope}</p>
        <details className="text-sm text-muted">
          <summary className="cursor-pointer">Что такое остаточный риск</summary>
          <p className="mt-1">Остаточный риск — уровень риска после учёта контролей.</p>
        </details>
        {data.riskCount ? (
          <Distribution category="Остаточный уровень" unit="Рисков" rows={data.residual.map(({ level, count }) => ({
            label: level, count, tone: riskColors[level],
          }))} />
        ) : <p className="text-sm text-muted">В этом периметре нет рисков.</p>}
      </Panel>
      <Panel className="min-w-0 space-y-3">
        <h2 className="text-xl">Эффективность контрольной среды</h2>
        <p className="break-words text-sm text-muted">{scope}</p>
        {data.riskCount ? <>
          <h3 className="font-medium">Изменение уровня риска</h3>
          <p className="text-sm text-muted">Каждый риск учитывается один раз.</p>
          <Distribution category="Изменение" unit="Рисков" rows={[
            { label: "Риск снизился", count: change.lower, tone: "bg-ok" },
            { label: "Уровень не изменился", count: change.same },
            { label: "Остаточный уровень выше исходного", count: change.higher, tone: "bg-danger" },
            { label: "Недостаточно данных для сравнения", count: change.unknown, tone: "bg-muted" },
          ]} />
          <h3 className="pt-2 font-medium">Оценки связанных контролей</h3>
          {controls === null ? <p className="text-sm text-muted">Оценки контролей недоступны для вашей роли.</p>
            : controls.total === 0 ? <p className="text-sm text-muted">С рисками этого периметра нет связанных контролей.</p>
            : <>
              {controls.counts.none === controls.total ? <p className="text-sm text-muted">Эффективность контролей не оценена.</p> : (
                <p className={`rounded-md px-3 py-2 text-sm font-medium ${controls.risksWithFailedControls ? "bg-danger-soft text-danger" : "bg-accent-soft"}`}>
                  Риски с неэффективными контролями: {controls.risksWithFailedControls}
                </p>
              )}
              <p className="text-sm text-muted">Каждый контроль учитывается один раз. Из оценок СУР и аудита берётся более низкая из выставленных.</p>
              <Distribution category="Эффективность" unit="Контролей" rows={[
                { label: "Эффективные", count: controls.counts.works, tone: "bg-ok" },
                { label: "Частично эффективные", count: controls.counts.partial, tone: "bg-warn" },
                { label: "Неэффективные", count: controls.counts.failed, tone: "bg-danger" },
                { label: "Без оценки", count: controls.counts.none, tone: "bg-muted" },
              ]} />
            </>}
        </> : <p className="text-sm text-muted">В этом периметре нет рисков для сравнения и оценки связанных контролей.</p>}
      </Panel>
    </div>
  );
}
