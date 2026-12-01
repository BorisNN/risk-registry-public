import { createFileRoute } from "@tanstack/react-router";
import { ProcessEditor } from "@/components/process-editor";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/processes/new")({
  component: () => (
    <Shell>
      <ProcessEditor id={null} />
    </Shell>
  ),
});
