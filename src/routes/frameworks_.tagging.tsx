import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, PageHeader, Panel, SelectInput, TableWrap, Td, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getAccess } from "@/lib/registry/api";
import { formatWhen, messageOf } from "@/lib/registry/format";
import { measureReference } from "@/lib/registry/framework/catalog";
import { COVERAGE_KINDS } from "@/lib/registry/framework/coverage";
import { applyFrameworkTags, getTagJournal, getTagPreview, rollbackFrameworkTags } from "@/lib/registry/framework/tagging-api";
import { TAG_KINDS, TAG_LIMIT, TAG_RULES, tagKey, type TagKind, type TagSelection } from "@/lib/registry/framework/tagging";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/frameworks_/tagging")({
  component: () => <Shell><TaggingScreen /></Shell>,
});

function TaggingScreen() {
  const access = useAuthedQuery(["access"], () => getAccess());
  const userId = useCurrentUserState().user?.id;
  const [view, setView] = useState<"preview" | "journal">("preview");

  if (access.isPending) return <p role="status" className="text-sm text-muted">Проверяем права</p>;
  if (access.isError) return <ErrorNote message={messageOf(access.error)} onRetry={() => access.refetch()} />;
  if (!userId || !(access.data?.isAdmin || access.data?.allows["act.framework"])) {
    return <EmptyState title="Массовая разметка недоступна" body="Её ведут СУРиВК и администратор." action={<Link to="/frameworks">К справочнику мер</Link>} />;
  }
  return <div className="grid gap-6">
    <PageHeader title="Массовая разметка реестра" kicker="Стандарты"
      lede="Проверьте применимость предложений и отметьте нужные строки. Выбранные связи сохраняются со статусом «Запланировано»."
      actions={<Link to="/frameworks" className="text-sm underline underline-offset-2">К справочнику мер</Link>} />
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant={view === "preview" ? "primary" : "secondary"} aria-pressed={view === "preview"} onClick={() => setView("preview")}>Предпросмотр</Button>
      <Button type="button" variant={view === "journal" ? "primary" : "secondary"} aria-pressed={view === "journal"} onClick={() => setView("journal")}>Журнал разметки</Button>
    </div>
    {view === "preview" ? <TagPreview userId={userId} /> : <TagJournal userId={userId} />}
  </div>;
}

function Pager({ page, next, busy, change }: { page: number; next: boolean; busy: boolean; change: (page: number) => void }) {
  if (!page && !next) return null;
  return <div className="flex flex-wrap items-center gap-2">
    <Button type="button" variant="secondary" disabled={busy || page === 0} onClick={() => change(page - 1)}>Назад</Button>
    <span className="text-sm text-muted">Страница {page + 1}</span>
    <Button type="button" variant="secondary" disabled={busy || !next} onClick={() => change(page + 1)}>Далее</Button>
  </div>;
}

function TagPreview({ userId }: { userId: string }) {
  const [kind, setKind] = useState<TagKind | "">("");
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<Map<string, TagSelection>>(() => new Map());
  const [busy, setBusy] = useState(false);
  const [last, setLast] = useState<{ saved: number; skipped: number } | null>(null);
  const refresh = useRefresh();
  const preview = useAuthedQuery(["framework-tag-preview", userId, kind, page],
    () => getTagPreview({ data: { kind: kind || undefined, page } }));
  const rows = preview.data?.rows ?? [];

  function select(items: TagSelection[], checked: boolean) {
    setSelected(current => {
      const next = new Map(current);
      for (const { entityKind, entityId, measureId } of items) {
        const item = { entityKind, entityId, measureId };
        const key = tagKey(item);
        if (checked && next.size < TAG_LIMIT) next.set(key, item);
        if (!checked) next.delete(key);
      }
      return next;
    });
  }

  async function apply() {
    if (!selected.size || busy) return;
    setBusy(true);
    try {
      const result = await applyFrameworkTags({ data: [...selected.values()] });
      setLast(result);
      setSelected(new Map());
      setPage(0);
      await refresh();
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <Panel className="grid gap-4">
    <Field label="Тип карточки">
      <SelectInput value={kind} disabled={busy} onChange={event => { setKind(event.target.value as TagKind | ""); setPage(0); }}>
        <option value="">Все типы</option>
        {TAG_KINDS.map(item => <option key={item} value={item}>{COVERAGE_KINDS[item]}</option>)}
      </SelectInput>
    </Field>
    {last ? <p role="status" className="text-sm">Сохранено связей: {last.saved}. Пропущено: {last.skipped}.</p> : null}
    {preview.isPending ? <p role="status" className="text-sm text-muted">Подбираем меры</p> : null}
    {preview.isError ? <ErrorNote message={messageOf(preview.error)} onRetry={() => preview.refetch()} /> : null}
    {preview.data && !rows.length ? <p className="text-sm text-muted">По этому фильтру новых предложений нет.</p> : null}
    {rows.length ? <TableWrap>
      <thead><tr><Th>Выбор</Th><Th>Карточка</Th><Th>Предложенная мера</Th><Th>Причина и применимость</Th></tr></thead>
      <tbody>{rows.map(row => {
        const key = tagKey(row);
        const checked = selected.has(key);
        return <tr key={key}>
          <Td><input type="checkbox" className="size-4" checked={checked}
            aria-label={`${row.entityName} · ${row.frameworkCode}:${row.clauseCode}`}
            disabled={busy || (!checked && selected.size >= TAG_LIMIT)} onChange={event => select([row], event.target.checked)} /></Td>
          <Td>{row.entityName}<span className="block text-xs text-muted">{COVERAGE_KINDS[row.entityKind]} · {row.entityId}</span></Td>
          <Td>{row.title}<span className="block text-xs text-muted"><Link to="/frameworks" search={{ document: row.frameworkCode, clause: row.clauseCode }} className="underline underline-offset-2">
            {measureReference(row.frameworkCode, row.clauseCode)}
          </Link></span></Td>
          <Td>{TAG_RULES[row.entityKind].reason}{row.applicability ? <span className="block text-xs text-muted">{row.applicability}</span> : null}</Td>
        </tr>;
      })}</tbody>
    </TableWrap> : null}
    <Pager page={page} next={Boolean(preview.data?.hasNext)} busy={busy} change={setPage} />
    <div className="flex flex-wrap items-center gap-3">
      <span className="text-sm text-muted">Выбрано: {selected.size} из {TAG_LIMIT}</span>
      {rows.some(row => !selected.has(tagKey(row))) ? <Button type="button" variant="secondary" disabled={busy || selected.size >= TAG_LIMIT}
        onClick={() => select(rows, true)}>Выбрать на странице</Button> : null}
      <Button type="button" disabled={busy || !selected.size} onClick={() => void apply()}>{busy ? "Сохраняем…" : "Сохранить выбранные"}</Button>
      {selected.size ? <Button type="button" variant="ghost" disabled={busy} onClick={() => setSelected(new Map())}>Снять выбор</Button> : null}
    </div>
  </Panel>;
}

function TagJournal({ userId }: { userId: string }) {
  const [page, setPage] = useState(0);
  const [confirm, setConfirm] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useRefresh();
  const journal = useAuthedQuery(["framework-tag-journal", userId, page], () => getTagJournal({ data: page }));

  async function rollback(id: number) {
    if (busy) return;
    setBusy(true);
    try {
      const result = await rollbackFrameworkTags({ data: id });
      setConfirm(null);
      await refresh();
      toast.success(`Удалено связей: ${result.removed}. Пропущено: ${result.skipped}.`);
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <Panel className="grid gap-4">
    <h2 className="text-xl">Журнал разметки</h2>
    <p className="text-sm text-muted">При откате удаляются связи, которые сохранились с момента разметки без ручных изменений.</p>
    {journal.isPending ? <p role="status" className="text-sm text-muted">Загружаем журнал</p> : null}
    {journal.isError ? <ErrorNote message={messageOf(journal.error)} onRetry={() => journal.refetch()} /> : null}
    {journal.data?.rows.length === 0 ? <p className="text-sm text-muted">В журнале пока нет записей.</p> : null}
    {journal.data?.rows.length ? <TableWrap>
      <thead><tr><Th>Пачка</Th><Th>Автор и время</Th><Th>Добавлено связей</Th><Th>Откат</Th></tr></thead>
      <tbody>{journal.data.rows.map(batch => <tr key={batch.id}>
        <Td>№ {batch.id}</Td>
        <Td>{batch.createdLabel}<span className="block text-xs text-muted">{formatWhen(batch.createdAt)}</span></Td>
        <Td>{batch.savedCount}</Td>
        <Td>{batch.rolledBackAt ? <>
          Удалено связей: {batch.removedCount}
          <span className="block text-xs text-muted">{batch.rolledBackLabel} · {formatWhen(batch.rolledBackAt)}</span>
        </> : confirm === batch.id ? <div className="flex flex-wrap gap-2">
          <Button type="button" variant="danger" disabled={busy} onClick={() => void rollback(batch.id)}>{busy ? "Выполняем откат…" : "Подтвердить откат"}</Button>
          <Button type="button" variant="ghost" disabled={busy} onClick={() => setConfirm(null)}>Отмена</Button>
        </div> : <Button type="button" variant="secondary" disabled={busy} onClick={() => setConfirm(batch.id)}>Откатить</Button>}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    <Pager page={page} next={Boolean(journal.data?.hasNext)} busy={busy} change={next => { setConfirm(null); setPage(next); }} />
  </Panel>;
}
