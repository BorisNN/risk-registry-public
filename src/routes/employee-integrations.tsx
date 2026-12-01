import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { DirectoryPanel } from "@/components/directory-panel";
import { EmployeeSyncPanel } from "@/components/employee-sync-panel";
import { ErrorNote, PageHeader, PageSkeleton } from "@/components/ui";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/employee-integrations")({
  component: () => <Shell><EmployeeIntegrations /></Shell>,
});

function EmployeeIntegrations() {
  const access = useAuthedQuery(["access"], () => getAccess());
  if (access.isPending) return <PageSkeleton />;
  if (access.isError) return <ErrorNote message={messageOf(access.error)} onRetry={() => access.refetch()} />;
  if (!access.data?.isAdmin) return <ErrorNote message="Настройки доступны администратору" />;
  return <div className="grid gap-5">
    <PageHeader title="Интеграции · Сотрудники" />
    <EmployeeSyncPanel />
    <DirectoryPanel />
  </div>;
}
