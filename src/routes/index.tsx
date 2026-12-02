import { createFileRoute } from "@tanstack/react-router";
import { DemoInput } from "@/components/demo-input";
import { OwnerTasks } from "@/components/owner-tasks";
import { Shell, WorkplaceNavigation } from "@/components/shell";
import { PageHeader } from "@/components/ui";
import { WorkplaceAnalytics } from "@/components/workplace-analytics";
import { getAccess } from "@/lib/registry/api";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/")({ component: Home });

function Home() {
  return <Shell><Dashboard /></Shell>;
}

function Dashboard() {
  const { data: access } = useAuthedQuery(["access"], () => getAccess());
  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader title="Рабочее место" />
      <WorkplaceNavigation access={access} />
      <DemoInput enabled={Boolean(access?.allows["demo.input"])} />
      <OwnerTasks compact />
      {access?.isAdmin || access?.allows["view.risks"] ? <WorkplaceAnalytics /> : null}
    </div>
  );
}
