import { useRef, useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { CoverageMatrix } from "@/components/coverage-matrix";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getAccess } from "@/lib/registry/api";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import { downloadFrameworkMeasures, getFrameworkMeasures, saveFrameworkMeasure, uploadFrameworkMeasures } from "@/lib/registry/framework/api";
import { FRAMEWORKS, isFrameworkCode, type FrameworkCode, type MeasureInput } from "@/lib/registry/framework/catalog";
import { useAuthedQuery } from "@/lib/registry/use-data";

type FrameworkSearch = { document?: FrameworkCode; clause?: string; tab?: "matrix" };
export const Route = createFileRoute("/frameworks")({
  validateSearch: (search: Record<string, unknown>): FrameworkSearch => ({
    document: isFrameworkCode(search.document) ? search.document : undefined,
    clause: typeof search.clause === "string" ? search.clause.trim().slice(0, 80) || undefined
      : typeof search.clause === "number" && Number.isFinite(search.clause) ? String(search.clause) : undefined,
    tab: search.tab === "matrix" ? "matrix" : undefined,
  }),
  component: () => <Shell><FrameworkScreen /></Shell>,
});

const codes = Object.keys(FRAMEWORKS) as FrameworkCode[];

function FrameworkScreen() {
  const access = useAuthedQuery(["access"], () => getAccess());
  const userId = useCurrentUserState().user?.id;
  const measures = useAuthedQuery(["framework-measures", userId], () => getFrameworkMeasures());
  const { document, clause, tab } = Route.useSearch();
  const navigate = Route.useNavigate();
  const code = document ?? "COSO_IC";
  const view = tab === "matrix" ? "matrix" : "catalog";
  const [draft, setDraft] = useState<MeasureInput | null>(null);
  const [editing, setEditing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const isAdmin = Boolean(access.data?.isAdmin);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    try { await work(); }
    catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    void run(async () => {
      await saveFrameworkMeasure({ data: { measure: draft, createOnly: !editing } });
      setDraft(null);
      await measures.refetch();
      toast.success("Мера сохранена");
    });
  }

  function upload() {
    if (!file) return;
    void run(async () => {
      if (file.size > 2_000_000) throw new Error("Размер книги превышает 2 МБ");
      const bytes = new Uint8Array(await file.arrayBuffer());
      let binary = "";
      for (const byte of bytes) binary += String.fromCharCode(byte);
      const result = await uploadFrameworkMeasures({ data: { filename: file.name, contentBase64: btoa(binary) } });
      setFile(null);
      if (fileInput.current) fileInput.current.value = "";
      await measures.refetch();
      toast.success(`Мер загружено: ${result.count}`);
    });
  }

  function edit(changes: Partial<MeasureInput>) {
    setDraft(current => current ? { ...current, ...changes } : null);
  }

  if (measures.isPending || access.isPending) return <PageSkeleton />;
  if (measures.isError) return <ErrorNote message={messageOf(measures.error)} onRetry={() => measures.refetch()} />;
  const rows = measures.data.filter(row => row.frameworkCode === code && (!clause || row.clauseCode === clause));

  return (
    <div className="grid gap-6">
      <PageHeader title="Меры стандартов" kicker="Справочник" lede="Выберите документ, чтобы просмотреть меры и ссылки на пункты. Применимость зависит от вида организации и редакции документа." />
      <div className="flex flex-wrap gap-2" aria-label="Вид справочника">
        <Button type="button" variant={view === "catalog" ? "primary" : "secondary"} aria-pressed={view === "catalog"} onClick={() => void navigate({ search: { document } })}>Меры</Button>
        <Button type="button" variant={view === "matrix" ? "primary" : "secondary"} aria-pressed={view === "matrix"} onClick={() => void navigate({ search: { document, tab: "matrix" } })}>Матрица покрытия</Button>
        <Link to="/frameworks/coverage" className="inline-flex items-center px-3 text-sm underline underline-offset-2">Сводка покрытия</Link>
        {isAdmin || access.data?.allows["act.framework"] ? <Link to="/frameworks/tagging" className="inline-flex items-center px-3 text-sm underline underline-offset-2">Массовая разметка</Link> : null}
      </div>
      {view === "matrix" ? <CoverageMatrix /> : <>
      <Panel className="grid gap-3">
        <Field label="Документ">
          <SelectInput value={code} onChange={event => void navigate({ search: { document: event.target.value as FrameworkCode } })}>
            {codes.map(key => <option key={key} value={key}>{FRAMEWORKS[key].title}</option>)}
          </SelectInput>
        </Field>
        {clause ? <div className="flex flex-wrap items-center gap-3 text-sm">
          <span className="font-medium">Выбран пункт {clause}</span>
          <Link to="/frameworks" search={{ document: code }} className="underline underline-offset-2">Все меры документа</Link>
        </div> : null}
        <a href={FRAMEWORKS[code].source} target="_blank" rel="noreferrer" className="w-fit text-sm underline">Открыть источник</a>
        <div className="flex flex-wrap items-end gap-2">
          <Button type="button" variant="secondary" disabled={busy} onClick={() => void run(async () => {
            const book = await downloadFrameworkMeasures();
            downloadBase64(book.filename, book.contentBase64, book.mime);
          })}>Выгрузить справочник</Button>
          {isAdmin ? <>
            <Button type="button" disabled={busy} onClick={() => {
              setEditing(false);
              setDraft({ frameworkCode: code, clauseCode: "", title: "", description: "", applicability: "", sortOrder: 0, active: true });
            }}>Добавить меру</Button>
            <Field label="Книга XLSX">
              <input ref={fileInput} type="file" accept=".xlsx" onChange={event => setFile(event.target.files?.[0] ?? null)} disabled={busy} />
            </Field>
            <Button type="button" variant="secondary" disabled={busy || !file} onClick={upload}>Загрузить меры</Button>
          </> : null}
        </div>
        {isAdmin ? <p className="text-sm text-muted">Для импорта используйте выгруженную книгу. Пары «документ и пункт» определяют, какие меры будут обновлены.</p> : null}
        {busy ? <p role="status" className="text-sm text-muted">Выполняем операцию</p> : null}
      </Panel>
      {rows.length ? (
        <TableWrap>
          <thead><tr><Th>Пункт</Th><Th>Мера</Th><Th>Применимость</Th>{isAdmin ? <Th>Действие</Th> : null}</tr></thead>
          <tbody>{rows.map(row => (
            <tr key={row.id}>
              <Td>{row.clauseCode}</Td>
              <Td><p className="font-medium">{row.title}{row.active ? "" : " · Неактивна"}</p>{row.description ? <p className="text-sm text-muted">{row.description}</p> : null}</Td>
              <Td>{row.applicability || "—"}</Td>
              {isAdmin ? <Td><Button type="button" variant="ghost" onClick={() => { setEditing(true); setDraft(row); }}>Изменить</Button></Td> : null}
            </tr>
          ))}</tbody>
        </TableWrap>
      ) : <p className="text-sm text-muted">{clause ? "Этот пункт недоступен в справочнике." : "Для выбранного документа пока нет доступных мер."}</p>}
      <Modal open={Boolean(draft)} onClose={() => { if (!busy) setDraft(null); }} title={editing ? "Изменить меру" : "Добавить меру"}>
        {draft ? <form className="grid gap-3" onSubmit={save}>
          <p className="text-sm text-muted">{FRAMEWORKS[draft.frameworkCode].title}</p>
          <Field label="Пункт"><TextInput value={draft.clauseCode} disabled={editing} required maxLength={80} onChange={event => edit({ clauseCode: event.target.value })} /></Field>
          <Field label="Мера"><TextInput value={draft.title} required maxLength={240} onChange={event => edit({ title: event.target.value })} /></Field>
          <Field label="Описание"><TextArea value={draft.description} maxLength={2000} onChange={event => edit({ description: event.target.value })} /></Field>
          <Field label="Применимость"><TextArea value={draft.applicability} maxLength={1000} onChange={event => edit({ applicability: event.target.value })} /></Field>
          <Field label="Порядок"><TextInput type="number" min={0} max={1000000} value={draft.sortOrder} onChange={event => edit({ sortOrder: Number(event.target.value) })} /></Field>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.active} onChange={event => edit({ active: event.target.checked })} /> Активна</label>
          <Button type="submit" disabled={busy}>Сохранить</Button>
        </form> : null}
      </Modal>
      </>}
    </div>
  );
}
