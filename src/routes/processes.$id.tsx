import { createFileRoute } from "@tanstack/react-router";
import { ProcessEditor } from "@/components/process-editor";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/processes/$id")({
  validateSearch: (search: Record<string, unknown>): { sub?: string } => ({
    sub: typeof search.sub === "string" ? search.sub.slice(0, 80) : undefined,
  }),
  component: ProcessRoute,
});

function ProcessRoute() {
  const { id } = Route.useParams();
  const { sub } = Route.useSearch();
  return (
    <Shell>
      <ProcessEditor id={id} focusSubId={sub ?? ""} />
    </Shell>
  );
}
