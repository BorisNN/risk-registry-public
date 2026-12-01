import { createFileRoute } from "@tanstack/react-router";
import { ControlEditor } from "@/components/control-editor";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/controls/$id")({ component: ControlRoute });

function ControlRoute() {
  const { id } = Route.useParams();
  return (
    <Shell>
      <ControlEditor id={id} mode="page" />
    </Shell>
  );
}
