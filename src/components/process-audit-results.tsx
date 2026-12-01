import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, Panel, TableWrap, Td, TextInput, Th } from "@/components/ui";
import { changeProcessAuditResultMember, getProcessAuditResultMembers, getProcessAuditResults } from "@/lib/registry/api";
import { scoreLabel } from "@/lib/registry/audit/score";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery } from "@/lib/registry/use-data";

export function ProcessAuditResults({ processId, viewerId, isAdmin }: {
  processId: string;
  viewerId: string;
  isAdmin: boolean;
}) {
  const results = useAuthedQuery(["process-audit-results", viewerId, processId], () => getProcessAuditResults({ data: processId }));

  return (
    <Panel className="grid gap-3 p-5">
      <h2 className="text-xl">Итоги проверок процесса</h2>
      {results.isPending ? <p className="text-sm text-muted" role="status">Загружаем итоги</p> : null}
      {results.isError ? <ErrorNote message={messageOf(results.error)} onRetry={() => results.refetch()} /> : null}
      {results.data?.length === 0 ? <p className="text-sm text-muted">Нет доступных согласованных итогов.</p> : null}
      {results.data?.length ? (
        <TableWrap>
          <thead><tr><Th>Дата согласования</Th><Th>Охват</Th><Th>Риск контрольной среды</Th></tr></thead>
          <tbody>
            {results.data.map((result, index) => (
              <tr key={index}>
                <Td>{result.completedOn.split("-").reverse().join(".")}</Td>
                <Td>{result.partial ? "Часть процесса" : "Весь процесс"}</Td>
                <Td>{scoreLabel(result)}</Td>
              </tr>
            ))}
          </tbody>
        </TableWrap>
      ) : null}
      {isAdmin ? <ResultAccess processId={processId} viewerId={viewerId} /> : null}
    </Panel>
  );
}

function ResultAccess({ processId, viewerId }: { processId: string; viewerId: string }) {
  const members = useAuthedQuery(["process-audit-result-members", viewerId, processId], () => getProcessAuditResultMembers({ data: processId }));
  const [email, setEmail] = useState("");
  const [saving, setSaving] = useState(false);

  async function update(change: { action: "add"; email: string } | { action: "remove"; userId: string }) {
    setSaving(true);
    try {
      await changeProcessAuditResultMember({ data: { processId, ...change } });
      if (change.action === "add") setEmail("");
      await members.refetch();
      toast.success(change.action === "add" ? "Доступ сохранён" : "Доступ отозван");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setSaving(false);
    }
  }

  function add(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void update({ action: "add", email });
  }

  return (
    <details className="border-t border-line pt-3">
      <summary className="cursor-pointer font-medium">Доступ владельцев риска</summary>
      <p className="my-3 text-sm text-muted">Владелец увидит итоги этого процесса, если для его роли включён просмотр итогов по назначенным процессам.</p>
      {members.isError ? <ErrorNote message={messageOf(members.error)} onRetry={() => members.refetch()} /> : null}
      {members.data?.length ? (
        <ul className="mb-3 grid gap-2">
          {members.data.map(member => (
            <li key={member.id} className="flex flex-wrap items-center justify-between gap-2">
              <span>{member.name} · {member.email}</span>
              <Button type="button" variant="ghost" disabled={saving} onClick={() => void update({ action: "remove", userId: member.id })}>Отозвать доступ</Button>
            </li>
          ))}
        </ul>
      ) : null}
      <form onSubmit={add} className="flex flex-wrap items-end gap-2">
        <Field label="Почта пользователя">
          <TextInput type="email" value={email} onChange={event => setEmail(event.target.value)} required />
        </Field>
        <Button type="submit" disabled={saving || !email.trim()}>Дать доступ</Button>
      </form>
      {saving ? <p role="status" className="mt-2 text-sm text-muted">Сохраняем доступ</p> : null}
    </details>
  );
}
