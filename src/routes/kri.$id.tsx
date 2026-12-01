import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { KriScreen } from "./kri";

export const Route = createFileRoute("/kri/$id")({
  component: KriPage,
});

function KriPage() {
  const { id } = Route.useParams();
  return (
    <Shell>
      <KriScreen pageId={id} />
    </Shell>
  );
}
