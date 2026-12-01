import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { Link, createFileRoute } from "@tanstack/react-router";
import { ControlAttestationQueue } from "@/components/control-attestation";
import { OwnerTasks } from "@/components/owner-tasks";
import { Shell } from "@/components/shell";
import { PageHeader } from "@/components/ui";
import { ownerWorkAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/me/tasks")({ component: () => <Shell><TasksPage /></Shell> });

function TasksPage() {
  const rights = ownerWorkAccess(useAuthedQuery(["access"], () => getAccess()).data);
  return <div className="grid gap-4">
    <PageHeader title="Задачи и сроки" lede="Ваши назначения и сроки по объектам реестра."
      actions={<>
        {REPORT_FORMS_VISIBLE && rights.confirm ? <Link to="/me/report-rows" className="text-sm underline underline-offset-2">Мои строки 0420721</Link> : null}
        {rights.remediate ? <Link to="/me/recommendations" className="text-sm underline underline-offset-2">Мои рекомендации</Link> : null}
      </>} />
    <OwnerTasks />
    <ControlAttestationQueue scope="owner" />
  </div>;
}
