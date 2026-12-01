import { createFileRoute, Link } from "@tanstack/react-router";
import { CoverageSummary } from "@/components/coverage-summary";
import { Shell } from "@/components/shell";
import { PageHeader } from "@/components/ui";

export const Route = createFileRoute("/frameworks_/coverage")({
  component: () => <Shell>
    <div className="grid gap-6">
      <PageHeader title="Покрытие практик" kicker="Стандарты" lede="Статусы мер и карточки, для которых ещё не установлены связи."
        actions={<Link to="/frameworks" className="text-sm underline underline-offset-2">Меры и матрица</Link>} />
      <CoverageSummary />
    </div>
  </Shell>,
});
