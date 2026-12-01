import { REGISTRY_QUERY_ROOTS } from "@/lib/registry/query-dependencies";
import { useEffect, useState, type ClipboardEvent } from "react";
import { Link, createFileRoute, useBlocker } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, PageHeader, PageSkeleton, Panel, SelectInput, TextInput } from "@/components/ui";
import { addOrg, getAccess, getCatalogs, removeOrg } from "@/lib/registry/api";
import { exportReferences, getReferenceRows, previewOrImportReferences, saveReferenceRows } from "@/lib/registry/reference-api";
import { REFERENCE_GROUPS, canEditReference, matchesReference, type ReferenceInput, type ReferenceRow } from "@/lib/registry/reference";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const groups = REFERENCE_GROUPS;
type Group = (typeof groups)[number]["kind"];
type Status = "active" | "inactive" | "all";
type Draft = Pick<ReferenceInput, "kind" | "id" | "version" | "employee"> & { name: string; parent: string; active: boolean };
type Preview = Awaited<ReturnType<typeof previewOrImportReferences>>;
const activeText = (active: boolean) => active ? "Активна" : "Неактивна";

export const Route = createFileRoute("/refs")({
  validateSearch: (search: Record<string, unknown>) => ({
    kind: (groups.find(item => item.kind === search.kind)?.kind ?? "employee") as Group,
    q: typeof search.q === "string" ? search.q.slice(0, 200) : "",
    status: (search.status === "inactive" || search.status === "all" ? search.status : "active") as Status,
  }),
  component: () => <Shell><RefsScreen /></Shell>,
});

function RefsScreen() {
  const { kind, q, status } = Route.useSearch();
  const navigate = Route.useNavigate();
  const access = useAuthedQuery(["access"], () => getAccess());
  const rows = useAuthedQuery(["reference-rows"], () => getReferenceRows());
  const catalogs = useAuthedQuery(["catalogs", ["dictionaries", "employees", "org", "aliases", "aliasUse"]], () => getCatalogs({ data: ["dictionaries", "employees", "org", "aliases", "aliasUse"] }));
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS, "reference-rows", "directory-admin", "employee-sync-settings");
  const [groupQuery, setGroupQuery] = useState("");
  const [drafts, setDrafts] = useState<Record<string, Draft>>({});
  const [selected, setSelected] = useState<string[]>([]);
  const [sortDescending, setSortDescending] = useState(false);
  const [showId, setShowId] = useState(false);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [upload, setUpload] = useState("");
  const [legacy, setLegacy] = useState(false);
  const [preview, setPreview] = useState<Preview>();
  const dirty = Object.keys(drafts).length > 0;
  useBlocker({
    shouldBlockFn: ({ current, next }) => dirty && current.pathname !== next.pathname && !window.confirm("Уйти со страницы и потерять несохранённые изменения?"),
    enableBeforeUnload: dirty,
  });
  useEffect(() => {
    setSelected([]);
  }, [kind]);

  if (access.isPending || rows.isPending || catalogs.isPending) return <PageSkeleton />;
  if (!rows.data || !catalogs.data || !access.data) return <ErrorNote
    message={messageOf(rows.error ?? catalogs.error ?? access.error)}
    onRetry={() => { void rows.refetch(); void catalogs.refetch(); void access.refetch(); }}
  />;

  const isAdmin = access.data.isAdmin;
  const role = access.data.role;
  const canImport = isAdmin || ["sur", "sur_head"].includes(role);
  const canEdit = canEditReference(role, isAdmin, kind);
  const group = groups.find(item => item.kind === kind)!;
  const types = rows.data.filter(row => row.kind === "risk_type");
  const employeeCount = catalogs.data.employees.filter(row => row.active).length;
  const subtype = kind === "risk_subtype";
  const employeeKind = kind === "employee";
  const parentRows = employeeKind ? rows.data.filter(row => row.kind === "unit") : types;
  const hasParent = subtype || employeeKind;
  const parentLabel = employeeKind ? "Подразделение" : "Тип риска";
  const visible: { key: string; row: Draft; current?: ReferenceRow }[] = rows.data
    .filter(row => row.kind === kind && (drafts[row.id] || matchesReference(row, { status, query: q })))
    .map(row => ({ key: row.id, current: row, row: drafts[row.id] ?? draftOf(row) }))
    .sort((a, b) => (sortDescending ? -1 : 1) * a.current.name.localeCompare(b.current.name, "ru"));
  visible.push(...Object.entries(drafts).filter(([, row]) => !row.id && row.kind === kind).map(([key, row]) => ({ key, row })));

  function amend(key: string, row: Draft, patch: Partial<Draft>) {
    setErrors([]);
    setDrafts(state => ({ ...state, [key]: { ...(state[key] ?? row), ...patch } }));
  }

  function paste(event: ClipboardEvent, start: number, column: "name" | "parent" | "active") {
    if (!canEdit) return;
    const text = event.clipboardData.getData("text/plain").replace(/\r\n/g, "\n");
    if (!/[\t\n]/.test(text.trimEnd())) return;
    event.preventDefault();
    const cells = text.replace(/\n$/, "").split("\n").map(line => line.split("\t"));
    const columns = hasParent ? ["name", "parent", "active"] : ["name", "active"];
    const offset = columns.indexOf(column);
    const changes: Record<string, Draft> = {};
    for (const [index, values] of cells.entries()) {
      if (values.length > columns.length - offset) {
        setErrors(["Диапазон не помещается в редактируемые колонки."]);
        return;
      }
      const existing = visible[start + index];
      const row: Draft = { ...(existing?.row ?? { kind, name: "", parent: "", active: true }) };
      for (const [i, value] of values.entries()) {
        switch (columns[offset + i]) {
          case "name": row.name = value.trim(); break;
          case "parent": {
            const found = parentRows.filter(type => type.id === value.trim() || type.name === value.trim());
            if (value.trim() && found.length !== 1) {
              setErrors([`Строка вставки ${index + 1} · ${parentLabel} · Укажите ID или точное название.`]);
              return;
            }
            row.parent = found[0]?.id ?? "";
            break;
          }
          case "active": {
            const status = value.trim().toLowerCase();
            if (status && !["активна", "неактивна"].includes(status)) {
              setErrors([`Строка вставки ${index + 1} · Активность · Укажите «Активна» или «Неактивна».`]);
              return;
            }
            if (status) row.active = status === "активна";
            break;
          }
        }
      }
      changes[existing?.key ?? crypto.randomUUID()] = row;
    }
    setErrors([]);
    setDrafts(state => ({ ...state, ...changes }));
  }

  async function run(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  const list = <Panel className="grid content-start gap-2">
    <TextInput aria-label="Поиск справочника" placeholder="Найти справочник" value={groupQuery} onChange={event => setGroupQuery(event.target.value)} />
    {groups.filter(item => item.title.toLowerCase().includes(groupQuery.trim().toLowerCase())).map(item => (
      <button key={item.kind} type="button" aria-pressed={item.kind === kind}
        className={`flex items-center justify-between gap-3 rounded-lg px-3 py-2 text-left text-sm ${item.kind === kind ? "bg-accent-soft font-semibold" : "hover:bg-accent-soft"}`}
        onClick={() => { void navigate({ search: { kind: item.kind, q: "", status: "active" }, replace: true }); }}>
        {item.title}
        <span className="text-muted">{item.kind === "employee" ? employeeCount : rows.data.filter(row => row.kind === item.kind && row.active).length}</span>
      </button>
    ))}
  </Panel>;

  return <div className="grid gap-5">
    <PageHeader title="Справочники" />
    <div className="grid items-start gap-4 lg:grid-cols-[250px_minmax(0,1fr)]">
      {list}
      <Panel className="grid min-w-0 gap-4">
        <div>
          <h2 className="text-xl font-semibold">{group.title}</h2>
          <p className="text-sm text-muted">{group.used}</p>
          {kind === "employee" && isAdmin && <Link to="/employee-integrations" className="text-sm underline">Интеграции и журнал</Link>}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <TextInput aria-label="Поиск по записям" placeholder="Найти запись" value={q} onChange={event => { void navigate({ search: { kind, q: event.target.value, status }, replace: true }); }} />
          <SelectInput aria-label="Статус записей" value={status} onChange={event => { void navigate({ search: { kind, q, status: event.target.value as Status }, replace: true }); }}>
            <option value="active">Активные</option><option value="inactive">Неактивные</option><option value="all">Все</option>
          </SelectInput>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={showId} onChange={event => setShowId(event.target.checked)} /> Технические поля</label>
        </div>
        {(!employeeKind || isAdmin) && <div className="flex flex-wrap items-center gap-2">
          {canEdit && <Button disabled={busy} onClick={() => amend(crypto.randomUUID(), { kind, name: "", parent: "", active: true }, {})}>Добавить строку</Button>}
          <SelectInput aria-label="Выгрузка в Excel" value="" disabled={busy} onChange={event => {
            const mode = event.target.value;
            if (!mode) return;
            void run(async () => {
              const filter = mode.startsWith("all") ? {} : mode === "filtered" ? { kind, query: q, status } : { kind };
              const content = await exportReferences({ data: { filter, template: mode.endsWith("template") } });
              download(Uint8Array.from(atob(content), char => char.charCodeAt(0)), "references.xlsx", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet");
            });
          }}>
            <option value="">Выгрузить Excel</option>
            <option value="current">Текущий справочник</option>
            <option value="current-template">Шаблон текущего справочника</option>
            <option value="all">Все доступные справочники</option>
            <option value="all-template">Шаблоны доступных справочников</option>
            <option value="filtered">Строки по текущему фильтру</option>
          </SelectInput>
          {canImport && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" disabled={busy || Boolean(preview)} checked={legacy} onChange={event => setLegacy(event.target.checked)} />
            Старый XLSX «Тип / Значение»
          </label>}
          {canImport && <label className="text-sm">Импорт Excel <input type="file" accept=".xlsx" disabled={busy || dirty} onChange={event => {
            const file = event.target.files?.[0];
            event.target.value = "";
            if (!file) return;
            void run(async () => {
              setPreview(undefined);
              if (file.size > 3_000_000) throw new Error("Размер книги превышает 3 МБ");
              const bytes = new Uint8Array(await file.arrayBuffer());
              const content = btoa(Array.from(bytes, byte => String.fromCharCode(byte)).join(""));
              setPreview(await previewOrImportReferences({ data: { content, legacy } }));
              setUpload(content);
            });
          }} /></label>}
        </div>}
        {preview && <div className="grid gap-3 rounded-lg border border-line p-3" aria-live="polite">
          <h3 className="font-semibold">Предпросмотр импорта</h3>
          <p className="text-sm">Изменения {preview.changes.length} · Без изменений {preview.unchanged} · Ошибки {preview.errors.length}</p>
          {preview.ignored.length > 0 && <p className="text-sm">Пропущенные листы: {preview.ignored.join(", ")}</p>}
          {preview.errors.length > 0 && <Button variant="secondary" onClick={() => download(preview.errors.join("\n"), "reference-errors.txt", "text/plain;charset=utf-8")}>Скачать протокол ошибок</Button>}
          <ul className="grid max-h-64 gap-1 overflow-auto text-sm">
            {preview.errors.map((item, index) => <li className="text-danger" key={index}>{item}</li>)}
            {preview.changes.map(({ before, after, line }) => <li key={after.id}>
              {line} · {before ? `${before.name} (${activeText(before.active)}) → ` : "Создание · "}{after.name} ({activeText(after.active)})
              {before?.parent !== after.parent && after.parent ? ` · Тип: ${types.find(type => type.id === before?.parent)?.name ?? "—"} → ${types.find(type => type.id === after.parent)?.name ?? preview.changes.find(item => item.after.id === after.parent)?.after.name ?? after.parent}` : ""}
            </li>)}
          </ul>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || dirty || !preview.changes.length || Boolean(preview.errors.length)} onClick={() => void run(async () => {
              const result = await previewOrImportReferences({ data: { content: upload, confirmation: preview.confirmationKey, legacy } });
              if (!result.applied) { setPreview(result); return; }
              setPreview(undefined);
              setUpload("");
              await refresh();
              toast.success(`Записей обработано: ${result.changes.length}`);
            })}>Применить импорт</Button>
            <Button variant="secondary" disabled={busy} onClick={() => { setPreview(undefined); setUpload(""); }}>Закрыть</Button>
          </div>
        </div>}
        {employeeKind && !isAdmin ? <Employees data={catalogs.data} isAdmin={false} q={q} status={status} showId={showId} /> : <>
          {selected.length > 0 && canEdit && <div className="flex flex-wrap gap-2">
            {[true, false].map(active => <Button key={String(active)} variant="secondary" disabled={busy} onClick={() => {
              setDrafts(state => ({ ...state, ...Object.fromEntries(visible.filter(item => selected.includes(item.key)).map(item => [item.key, { ...item.row, active }])) }));
            }}>{active ? "Активировать" : "Деактивировать"}</Button>)}
          </div>}
          <div className="overflow-x-auto rounded-lg border border-line">
            <table className="w-full text-left text-sm">
              <thead><tr className="border-b border-line">
                {canEdit && <th className="p-2"><input type="checkbox" aria-label="Выбрать видимые строки" checked={visible.length > 0 && visible.every(item => selected.includes(item.key))} onChange={event => setSelected(event.target.checked ? visible.map(item => item.key) : [])} /></th>}
                <th className="p-2"><button type="button" onClick={() => setSortDescending(value => !value)}>Наименование {sortDescending ? "↓" : "↑"}</button></th>
                {hasParent && <th className="p-2">{parentLabel}</th>}
                <th className="p-2">{employeeKind ? "Локальное назначение" : "Активность"}</th>
                {employeeKind && <><th className="p-2">Рабочая почта</th><th className="p-2">Должность</th><th className="p-2">Источник и состояние</th></>}
                {showId && <th className="p-2">ID и версия</th>}
              </tr></thead>
              <tbody>
                {visible.map(({ key, row, current }, index) => <tr key={key} className={`border-b border-line last:border-0 ${drafts[key] ? (row.name ? "bg-accent-soft" : "bg-danger-soft") : ""}`}>
                  {canEdit && <td className="p-2"><input type="checkbox" aria-label={`Выбрать строку ${index + 1}`} checked={selected.includes(key)} onChange={event => setSelected(ids => event.target.checked ? [...ids, key] : ids.filter(id => id !== key))} /></td>}
                  <td className="min-w-48 p-2">{canEdit ? <TextInput aria-label={`Наименование, строка ${index + 1}`} aria-invalid={Boolean(drafts[key] && !row.name.trim())} disabled={busy || Boolean(current?.employee && current.employee.provider !== "local")} value={row.name}
                    title={current?.employee && current.employee.provider !== "local" ? `Управляется источником ${current.employee.provider}` : undefined}
                    onPaste={event => paste(event, index, "name")} onChange={event => amend(key, row, { name: event.target.value })} /> : row.name}</td>
                  {hasParent && <td className="min-w-40 p-2">{canEdit ? <SelectInput aria-label={`${parentLabel}, строка ${index + 1}`} disabled={busy} value={row.parent} onPaste={event => paste(event, index, "parent")} onChange={event => amend(key, row, { parent: event.target.value })}>
                    <option value="">{current?.employee?.unitName && !current.parent ? current.employee.unitName : subtype ? "Выберите тип" : "Без подразделения"}</option>
                    {parentRows.filter(type => type.active || type.id === row.parent).map(type => <option key={type.id} value={type.id}>{type.name}</option>)}
                  </SelectInput> : parentRows.find(type => type.id === row.parent)?.name ?? "—"}</td>}
                  <td className="p-2">{canEdit ? <SelectInput aria-label={`Активность, строка ${index + 1}`} disabled={busy} value={String(row.active)} onPaste={event => paste(event, index, "active")} onChange={event => amend(key, row, { active: event.target.value === "true" })}>
                    <option value="true">Активна</option><option value="false">Неактивна</option>
                  </SelectInput> : activeText(row.active)}</td>
                  {employeeKind && <>
                    {(["email", "title"] as const).map(field => <td key={field} className="min-w-36 p-2">
                      <TextInput aria-label={`${field === "email" ? "Почта" : "Должность"}, строка ${index + 1}`}
                        disabled={busy || Boolean(current?.employee && current.employee.provider !== "local")}
                        title={current?.employee && current.employee.provider !== "local" ? `Управляется источником ${current.employee.provider}` : undefined}
                        value={row.employee?.[field] ?? ""} onChange={event => amend(key, row, { employee: { ...row.employee, [field]: event.target.value } })} />
                    </td>)}
                    <td className="min-w-36 p-2">{current?.employee?.provider ?? "local"} · {current?.employee?.available === false ? "Недоступен" : "Доступен"}
                      {current?.employee?.state && current.employee.state !== "local" && <span className="block text-xs text-muted">{current.employee.state}</span>}
                    </td>
                  </>}
                  {showId && <td className="p-2 text-xs text-muted">{current ? `${current.id} · v${current.version}${current.employee?.externalId ? " · " + current.employee.externalId : ""}` : "Новая запись"}</td>}
                </tr>)}
              </tbody>
            </table>
            {visible.length === 0 && <p className="p-4 text-sm text-muted">Записей по этому фильтру нет.</p>}
          </div>
        </>}
        {employeeKind && isAdmin && <Employees data={catalogs.data} isAdmin={true} q={q} status={status} showId={showId} linksOnly />}
        {kind === "frequency" && catalogs.data.aliases.length > 0 && <details>
          <summary className="cursor-pointer text-sm font-medium">Сопоставления периодичности</summary>
          <ul className="mt-2 grid gap-1 text-sm">{catalogs.data.aliases.map(item => <li key={item.alias}>{item.alias} → {item.canonical}</li>)}</ul>
          <ul className="mt-2 grid gap-1 text-sm text-muted">{catalogs.data.aliasUse.map(item => <li key={`${item.entity}:${item.value}`}>{item.entity === "control" ? "Контроли" : "Индикаторы"} со значением «{item.value}»: {item.n}</li>)}</ul>
        </details>}
      </Panel>
    </div>
    {errors.length > 0 && <ul className="grid gap-1 text-sm text-danger" role="alert">{errors.map((error, index) => <li key={index}>{error}</li>)}</ul>}
    {dirty && <Panel className="sticky bottom-0 flex flex-wrap items-center gap-2">
      <span className="mr-auto text-sm">Черновик · Строк {Object.keys(drafts).length}</span>
      <Button variant="secondary" disabled={busy} onClick={() => { setDrafts({}); setSelected([]); setErrors([]); }}>Отменить изменения</Button>
      <Button disabled={busy} onClick={() => void run(async () => {
        const result = await saveReferenceRows({ data: Object.values(drafts) });
        setErrors(result.errors);
        if (result.errors.length) return;
        setDrafts({});
        setSelected([]);
        await refresh();
        toast.success(result.applied ? "Справочники сохранены" : "Изменений нет");
      })}>Сохранить изменения</Button>
    </Panel>}
    {(isAdmin || access.data.allows["view.on_report"]) && <div className="flex flex-wrap gap-4 text-sm">
      <Link to="/on/tech-processes" search={{ tab: "codes" }} className="underline">Коды ТПр</Link>
      <Link to="/on/tech-processes" search={{ tab: "segments" }} className="underline">Технологические участки</Link>
    </div>}
  </div>;
}

function draftOf(row: ReferenceRow): Draft {
  const { id, kind, version, name, parent, active, employee } = row;
  return { id, kind, version, name, parent, active, ...(employee ? { employee: { email: employee.email, title: employee.title } } : {}) };
}

function Employees({ data, isAdmin, q, status, showId, linksOnly = false }: {
  data: Awaited<ReturnType<typeof getCatalogs>>; isAdmin: boolean; q: string; status: Status; showId: boolean; linksOnly?: boolean;
}) {
  const refresh = useRefresh(...REGISTRY_QUERY_ROOTS, "reference-rows", "directory-admin", "employee-sync-settings");
  const [employee, setEmployee] = useState("");
  const [unit, setUnit] = useState("");
  const [busy, setBusy] = useState(false);
  const units = data.dictionaries.filter(row => row.kind === "unit");
  const employees = data.employees.filter(row => (status === "all" || row.active === (status === "active")) &&
    `${row.name} ${row.unit}`.toLowerCase().includes(q.trim().toLowerCase()));
  async function perform(action: () => Promise<void>) {
    setBusy(true);
    try { await action(); await refresh(); }
    catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }
  return <>
    {!linksOnly && <div className="overflow-x-auto rounded-lg border border-line">
      <table className="w-full text-left text-sm">
        <thead><tr className="border-b border-line"><th className="p-2">ФИО</th><th className="p-2">Подразделение</th><th className="p-2">Назначение</th>{showId && <th className="p-2">ID</th>}</tr></thead>
        <tbody>{employees.map(row => <tr key={row.id} className="border-b border-line last:border-0">
          <td className="p-2">{row.name}</td><td className="p-2">{row.unit || "—"}</td>
          <td className="p-2">{row.active ? "Доступно" : "Недоступно"}</td>
          {showId && <td className="p-2 text-muted">{row.id}</td>}
        </tr>)}</tbody>
      </table>
      {employees.length === 0 && <p className="p-4 text-sm text-muted">Записей по этому фильтру нет.</p>}
        </div>}
    <details>
      <summary className="cursor-pointer text-sm font-medium">Связи для самооценки</summary>
      {isAdmin && <div className="my-2 flex flex-wrap gap-2">
        <SelectInput aria-label="Сотрудник" value={employee} onChange={event => setEmployee(event.target.value)}>
          <option value="">Сотрудник</option>
          {[...new Set(data.employees.filter(item => item.active).map(item => item.name))].map(item => <option key={item}>{item}</option>)}
        </SelectInput>
        <SelectInput aria-label="Подразделение" value={unit} onChange={event => setUnit(event.target.value)}>
          <option value="">Подразделение</option>
          {units.map(item => <option key={item.value}>{item.value}</option>)}
        </SelectInput>
        <Button variant="secondary" disabled={busy || !employee || !unit} onClick={() => void perform(async () => {
          await addOrg({ data: { employee, unit } });
          setEmployee("");
          setUnit("");
        })}>Связать</Button>
      </div>}
      <ul className="grid gap-1 text-sm">{data.org.map(item => <li key={JSON.stringify([item.employee, item.unit])} className="flex items-center gap-2">
        {item.employee} · {item.unit}
        {isAdmin && <button type="button" disabled={busy} className="p-2 text-danger" onClick={() => void perform(async () => { await removeOrg({ data: item }); })}>Убрать</button>}
      </li>)}</ul>
    </details>
  </>;
}

function download(content: BlobPart, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

