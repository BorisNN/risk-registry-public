import { createFileRoute } from "@tanstack/react-router";
import { RiskEditor } from "@/components/risk-editor";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/risks/$id")({
  validateSearch: (search: Record<string, unknown>): { transfer?: string } => ({
    transfer: typeof search.transfer === "string" ? search.transfer.slice(0, 80) : undefined,
  }),
  component: RiskRoute,
});

function RiskRoute() {
  const { id } = Route.useParams();
  const { transfer } = Route.useSearch();
  return (
    <Shell>
      <RiskEditor id={id} focusTransfer={transfer} />
    </Shell>
  );
}
