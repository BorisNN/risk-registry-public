import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { useState } from "react";
import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { useResilienceEditor } from "@/components/resilience-form";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, Td, TableWrap, TextArea, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { ownerWorkAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getOwnerReportRows, putOwnerReportConfirmation } from "@/lib/registry/reporting/api";
import { COLUMNS, SECTION_NAMES, type OwnerReportRow } from "@/lib/registry/reporting/report-model";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/me/report-rows")({
  beforeLoad: () => {
    if (!REPORT_FORMS_VISIBLE) throw redirect({ to: "/me/tasks", replace: true });
  },
  validateSearch: (search: Record<string, unknown>): { pack?: number } => ({
    pack: Number.isSafeInteger(Number(search.pack)) && Number(search.pack) > 0 ? Number(search.pack) : undefined,
  }),
  component: () => <Shell><ReportRows /></Shell>,
});

function ReportRows() {
  const { pack } = Route.useSearch();
  const userId = useCurrentUserState().user?.id ?? "";
  const rights = ownerWorkAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const query = useAuthedQuery(["owner-report-rows", userId, pack], () => getOwnerReportRows({ data: pack }), rights.confirm);
  const [current, setCurrent] = useState<{ id: number; row: OwnerReportRow } | null>(null);
  return <div className="grid gap-4">
    <PageHeader kicker="Работа владельца" title="Мои строки 0420721"
      lede="Проверьте значения, относящиеся к вашим технологическим процессам или ИТ-ресурсам."
      actions={<Link to="/me/tasks" className="text-sm underline underline-offset-2">Мои задачи</Link>} />
    {rights.confirm && query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data?.length === 0 ? <EmptyState title="Доступных строк нет" body="Здесь появятся строки ваших процессов и ресурсов, включённые в сборник." /> : null}
    {query.data?.map(item => <Panel key={item.id} className="grid gap-3">
      <h2 className="text-xl">{item.organization} · {item.asOf}</h2>
      <TableWrap><thead><tr><Th>Раздел</Th><Th>Значения</Th><Th>Подтверждение</Th></tr></thead>
        <tbody>{item.rows.map(row => <tr key={row.key}>
          <Td>{SECTION_NAMES[row.section]}</Td>
          <Td><dl className="grid gap-1 text-sm">{COLUMNS[row.section].filter(c => row.values[c.key] != null && row.values[c.key] !== "").map(c => <div key={c.key}>
            <dt className="inline text-muted">{c.label} · </dt><dd className="inline break-words">{row.values[c.key]}</dd>
          </div>)}</dl></Td>
          <Td>{row.confirmed ? "Подтверждена" : item.status === "approved" ? "Пакет утверждён" :
            <Button variant="secondary" onClick={() => setCurrent({ id: item.id, row })}>Подтвердить</Button>}</Td>
        </tr>)}</tbody>
      </TableWrap>
    </Panel>)}
    {current ? <ConfirmRow id={current.id} row={current.row} close={() => setCurrent(null)} /> : null}
  </div>;
}

function ConfirmRow({ id, row, close }: { id: number; row: OwnerReportRow; close: () => void }) {
  const [note, setNote] = useState("");
  const { busy, error, run } = useResilienceEditor(close);
  return <Modal open onClose={() => { if (!busy) close(); }} title="Подтверждение строки">
    <form className="grid gap-3" onSubmit={event => {
      event.preventDefault();
      if (!busy) void run(() => putOwnerReportConfirmation({ data: { id, rowKey: row.key, fingerprint: row.fingerprint, note } }));
    }}>
      <p className="text-sm">Подтвердите полноту и актуальность значений этой строки.</p>
      <Field label="Комментарий"><TextArea value={note} maxLength={2000} disabled={busy} onChange={event => setNote(event.target.value)} /></Field>
      {error ? <ErrorNote message={error} /> : null}
      <Button type="submit" className="justify-self-start" disabled={busy}>{busy ? "Сохраняем…" : "Подтвердить строку"}</Button>
    </form>
  </Modal>;
}
