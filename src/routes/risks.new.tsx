import { createFileRoute } from "@tanstack/react-router";
import { RiskEditor } from "@/components/risk-editor";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/risks/new")({
  validateSearch: (search: Record<string, unknown>) => ({
    process: typeof search.process === "string" ? search.process : "",
  }),
  component: NewRisk,
});

function NewRisk() {
  const { process } = Route.useSearch();
  return (
    <Shell>
      <RiskEditor id={null} initialProcessId={process} />
    </Shell>
  );
}
