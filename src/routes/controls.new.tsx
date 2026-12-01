import { createFileRoute } from "@tanstack/react-router";
import { ControlEditor } from "@/components/control-editor";
import { Shell } from "@/components/shell";

export const Route = createFileRoute("/controls/new")({
  component: () => (
    <Shell>
      <ControlEditor id={null} mode="page" />
    </Shell>
  ),
});
