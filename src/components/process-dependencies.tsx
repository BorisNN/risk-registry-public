import { useState } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, SelectInput, TextInput } from "@/components/ui";
import { RelatedRecordLink } from "@/components/linker";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getProcessDependencies, saveProcessDependency } from "@/lib/registry/on/api";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export function ProcessDependencies({ processId }: { processId: string }) {
  const user = useCurrentUserState().user;
  const access = useAuthedQuery(["access"], () => getAccess());
  const canSee = Boolean(access.data?.isAdmin || access.data?.allows["view.processes"]);
  const canConfirm = Boolean(access.data?.isAdmin || access.data?.allows["act.edit"]);
  if (!user || !canSee) return null;
  return <DependencyList key={processId} userId={user.id} processId={processId} canConfirm={canConfirm} />;
}

function DependencyList({ userId, processId, canConfirm }: { userId: string; processId: string; canConfirm: boolean }) {
  const query = useAuthedQuery(["process-dependencies", userId, processId], () => getProcessDependencies({ data: processId }));
  const refresh = useRefresh();
  const [dependsOnId, setDependsOnId] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  async function save(remove: boolean, id = dependsOnId) {
    if (busy || !id) return;
    setBusy(true);
    try {
      await saveProcessDependency({ data: { processId, dependsOnId: id, note, remove } });
      setDependsOnId("");
      setNote("");
      await refresh();
      toast.success(remove ? "Зависимость снята" : "Зависимость подтверждена. Название само по себе факт не создаёт.");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  if (!query.data) return <p className="text-sm text-muted" role="status">Загружаем зависимости процесса</p>;
  return <section className="grid gap-3 rounded-lg border border-line p-3">
    <h2 className="text-lg">Зависимости от процессов</h2>
    <p className="text-sm text-muted">Факт появляется только после подтверждения выбранного идентификатора. Совпадение или сходство названия ничего не записывает и не входит в отмену карточки.</p>
    {query.data.outgoing.length ? <ul className="grid gap-2 text-sm">{query.data.outgoing.map((row) => <li key={row.dependsOnId} className="flex flex-wrap items-center gap-2">
      <RelatedRecordLink kind="process" id={row.dependsOnId}>{row.name}</RelatedRecordLink>
      <span className="text-muted">{row.dependsOnId}{row.note ? ` · ${row.note}` : ""} · подтвердил {row.author}</span>
      {canConfirm ? <Button type="button" variant="ghost" disabled={busy} onClick={() => void save(true, row.dependsOnId)}>Снять</Button> : null}
    </li>)}</ul> : <p className="text-sm text-muted">Подтверждённых зависимостей нет.</p>}
    {query.data.incoming.length ? <div className="grid gap-1 text-sm"><p>От этого процесса зависят другие. Открытие карточки обратную зависимость не создаёт.</p>{query.data.incoming.map((row) => <RelatedRecordLink key={row.processId} kind="process" id={row.processId}>{row.name}</RelatedRecordLink>)}</div> : null}
    {canConfirm ? <div className="grid gap-2 sm:grid-cols-2">
      <Field label="Существующий процесс">
        <SelectInput value={dependsOnId} disabled={busy} onChange={(event) => setDependsOnId(event.target.value)}>
          <option value="">Выберите идентификатор</option>
          {query.data.choices.map((row) => <option key={row.id} value={row.id}>{row.name} · {row.id}</option>)}
        </SelectInput>
      </Field>
      <Field label="Пояснение"><TextInput maxLength={500} value={note} disabled={busy} onChange={(event) => setNote(event.target.value)} /></Field>
      <Button type="button" variant="secondary" disabled={busy || !dependsOnId} onClick={() => void save(false)}>Подтвердить зависимость</Button>
    </div> : null}
  </section>;
}
