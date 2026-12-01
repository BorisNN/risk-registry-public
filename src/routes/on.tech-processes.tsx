import { CoverageChips } from "@/components/coverage-chips";
import { useState, type FormEvent } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, Field, Modal, PageHeader, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { onAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getTechCatalog, getTechProfiles, saveTechCode, saveTechProfile, saveTechSegment } from "@/lib/registry/on/api";
import { OPERATOR_FAMILIES, type Quarter, type TechCode, type TechProfile, type TechSegment } from "@/lib/registry/on/tech";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

type Tab = "profiles" | "codes" | "segments";
export const Route = createFileRoute("/on/tech-processes")({
  validateSearch: (search: Record<string, unknown>): { tab?: Tab } => ({
    tab: search.tab === "codes" || search.tab === "segments" ? search.tab : undefined,
  }),
  component: () => <Shell><TechScreen /></Shell>,
});

function TechScreen() {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = onAccess(useAuthedQuery(["access"], () => getAccess()).data);
  const tab = Route.useSearch().tab ?? "profiles";
  if (!access.read) return null;

  return <div className="grid gap-6">
    <PageHeader title="Технологические процессы" kicker="Операционная надёжность"
      lede="Ведите коды, участки и плановые часы. В связанных карточках основной код процесса и дополнительные показаны раздельно; у подпроцесса код по-прежнему один." />
    <nav className="flex flex-wrap gap-3" aria-label="Раздел технологических процессов">
      {([["profiles", "Карточки ТПр"], ["codes", "Коды ТПр"], ["segments", "Технологические участки"]] as const).map(([key, label]) =>
        <Link key={key} to="/on/tech-processes" search={{ tab: key }} aria-current={tab === key ? "page" : undefined}
          className={`rounded-md px-3 py-2 text-sm ${tab === key ? "bg-accent-soft font-medium" : "underline underline-offset-2"}`}>{label}</Link>)}
    </nav>
    {tab === "profiles" ? <Profiles userId={userId} editable={access.write} /> : <Catalog userId={userId} tab={tab} editable={access.catalog} />}
  </div>;
}

function Profiles({ userId, editable }: { userId: string; editable: boolean }) {
  const [period, setPeriod] = useState<Quarter>();
  const [filter, setFilter] = useState("");
  const [selected, setSelected] = useState<TechProfile | null>(null);
  const query = useAuthedQuery(["on-tech-profiles", userId, period ?? null], () => getTechProfiles({ data: period }));
  const current = period ?? query.data?.period;
  const rows = (query.data?.rows ?? []).filter(row => !filter || row.family === filter);

  return <Panel className="grid gap-4">
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Год"><SelectInput value={current?.year ?? ""} disabled={!current}
        onChange={event => current && setPeriod({ ...current, year: Number(event.target.value) })}>
        {!current ? <option value="">Загрузка</option> : null}
        {Array.from({ length: 101 }, (_, i) => 2100 - i).map(year => <option value={year} key={year}>{year}</option>)}
      </SelectInput></Field>
      <Field label="Квартал работы"><SelectInput value={current?.quarter ?? ""} disabled={!current}
        onChange={event => current && setPeriod({ ...current, quarter: Number(event.target.value) })}>
        {!current ? <option value="">Загрузка</option> : null}
        {[1, 2, 3, 4].map(quarter => <option key={quarter} value={quarter}>{quarter} квартал</option>)}
      </SelectInput></Field>
      <Field label="Вид деятельности"><SelectInput value={filter} onChange={event => setFilter(event.target.value)}>
        <option value="">Все виды</option>
        {Object.entries(OPERATOR_FAMILIES).map(([id, label]) => <option key={id} value={id}>{label}</option>)}
      </SelectInput></Field>
    </div>
    <p className="text-sm text-muted">Укажите часы работы за выбранный квартал. Для расчёта показателя часы округляются до целых минут после пересчёта.</p>
    {query.isPending ? <p className="text-sm text-muted" role="status">Загружаем карточки</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {query.data && !rows.length ? <p className="text-sm text-muted">По выбранному виду деятельности карточек нет.</p> : null}
    {rows.length ? <TableWrap>
      <thead><tr><Th>Код и процесс</Th><Th>Ответственный</Th><Th>Связанные карточки</Th><Th>Время работы</Th><Th>Подтверждение</Th><Th>Действие</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.code}>
        <Td><span className="font-medium">{row.code} · {row.title}</span>
          {row.descriptionOverride ? <p className="text-xs text-muted">{row.descriptionOverride}</p> : null}</Td>
        <Td>{row.owner || "—"}</Td>
        <Td>{row.processes.length ? <ul className="grid gap-1">{row.processes.map(process => <li key={process.id}>
          <Link data-card-navigation="related" to="/processes/$id" params={{ id: process.parentId ?? process.id }} className="underline underline-offset-2">{process.name}</Link>
          {process.parentId ? <span className="text-xs text-muted"> · подпроцесс</span> : process.primary === false ? <span className="text-xs text-muted"> · дополнительный код</span> : null}
        </li>)}</ul> : "—"}</Td>
        <Td>{row.hours === null ? "—" : `${row.hours} ч · ${row.minutes} мин`}</Td>
        <Td>{row.confirmedAt ? "Подтверждено" : row.hours === null ? <span className="text-danger">Не заполнено</span> : "Черновик"}</Td>
        <Td>{row.active ? <Button type="button" variant="ghost" onClick={() => setSelected(row)}>Открыть</Button> : "Архив"}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    <Modal open={Boolean(selected && current)} onClose={() => setSelected(null)} title={selected?.code ?? "Карточка ТПр"}>
      {selected?.active ? <CoverageChips target={{ entityKind: "tech_process", entityId: selected.code }} /> : null}
      {selected && current && editable ? <ProfileForm key={`${selected.code}:${current.year}:${current.quarter}`} row={selected} period={current} close={() => setSelected(null)} /> : null}
    </Modal>
  </Panel>;
}

function ProfileForm({ row, period, close }: { row: TechProfile; period: Quarter; close: () => void }) {
  const [description, setDescription] = useState(row.descriptionOverride);
  const [owner, setOwner] = useState(row.owner);
  const [hours, setHours] = useState(row.hours?.toString() ?? "");
  const [busy, setBusy] = useState(false);
  const refresh = useRefresh();

  async function save(confirm: boolean) {
    setBusy(true);
    try {
      await saveTechProfile({ data: { ...period, code: row.code, descriptionOverride: description, owner,
        hours: hours.trim() ? Number(hours) : null, confirm } });
      await refresh();
      toast.success(confirm ? "Часы подтверждены" : "Карточка сохранена");
      close();
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <form className="grid gap-3" onSubmit={event => { event.preventDefault(); void save(false); }}>
    <p className="text-sm text-muted">{row.title} · {period.quarter} квартал {period.year}</p>
    <Field label="Описание в профиле"><TextArea maxLength={4000} value={description} onChange={event => setDescription(event.target.value)} /></Field>
    <Field label="Ответственный"><TextInput maxLength={200} value={owner} onChange={event => setOwner(event.target.value)} /></Field>
    <Field label="Плановые часы" hint="Оставьте поле пустым для черновика. Для неосуществляемого процесса укажите 0 и поясните причину в описании.">
      <TextInput type="number" min={0} step="any" value={hours} onChange={event => setHours(event.target.value)} />
    </Field>
    <div className="flex flex-wrap gap-2">
      <Button type="submit" variant="secondary" disabled={busy}>Сохранить черновик</Button>
      <Button type="button" disabled={busy || !hours.trim()} onClick={() => void save(true)}>Подтвердить часы</Button>
      {busy ? <span role="status" className="self-center text-sm text-muted">Сохраняем…</span> : null}
    </div>
  </form>;
}

type CatalogDraft = ({ kind: "code"; create: boolean } & TechCode) | ({ kind: "segment" } & TechSegment);
function Catalog({ userId, tab, editable }: { userId: string; tab: "codes" | "segments"; editable: boolean }) {
  const query = useAuthedQuery(["on-tech-catalog", userId], () => getTechCatalog());
  const [draft, setDraft] = useState<CatalogDraft | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useRefresh();

  async function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!draft) return;
    setBusy(true);
    try {
      if (draft.kind === "code") await saveTechCode({ data: draft });
      else await saveTechSegment({ data: draft });
      setDraft(null);
      await refresh();
      toast.success("Справочник обновлён");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  const rows: (TechCode | TechSegment)[] | undefined = tab === "codes" ? query.data?.codes : query.data?.segments;
  return <Panel className="grid gap-3">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-xl">{tab === "codes" ? "Коды ТПр" : "Технологические участки"}</h2>
      {editable && tab === "codes" ? <Button type="button" onClick={() => setDraft({
        kind: "code", create: true, code: "", family: "CUSTOM", title: "", description: "", active: true, sortOrder: 100,
      })}>Добавить внутренний код</Button> : null}
    </div>
    {query.isPending ? <p role="status" className="text-sm text-muted">Загружаем справочник</p> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {rows ? <TableWrap>
      <thead><tr><Th>Код</Th><Th>Название</Th>{tab === "codes" ? <Th>Вид деятельности</Th> : null}{editable ? <Th>Действие</Th> : null}</tr></thead>
      <tbody>{rows.map(row => <tr key={row.code}>
        <Td>{row.code}</Td><Td>{row.title}{row.description ? <p className="text-xs text-muted">{row.description}</p> : null}</Td>
        {"family" in row ? <Td>{OPERATOR_FAMILIES[row.family]}{row.active ? "" : " · архив"}</Td> : null}
        {editable ? <Td><Button type="button" variant="ghost" onClick={() => setDraft("family" in row
          ? { ...row, kind: "code", create: false } : { ...row, kind: "segment" })}>Изменить</Button></Td> : null}
      </tr>)}</tbody>
    </TableWrap> : null}
    <Modal open={Boolean(draft)} onClose={() => { if (!busy) setDraft(null); }} title="Запись справочника">
      {draft ? <form className="grid gap-3" onSubmit={save}>
        <Field label="Код"><TextInput value={draft.code} required maxLength={48} disabled={draft.kind !== "code" || !draft.create}
          onChange={event => setDraft({ ...draft, code: event.target.value })} /></Field>
        <Field label="Название"><TextInput value={draft.title} required maxLength={240} onChange={event => setDraft({ ...draft, title: event.target.value })} /></Field>
        <Field label="Описание"><TextArea value={draft.description} maxLength={2000} onChange={event => setDraft({ ...draft, description: event.target.value })} /></Field>
        {draft.kind === "code" ? <>
          <Field label="Порядок"><TextInput type="number" min={0} max={1000000} required value={draft.sortOrder}
            onChange={event => setDraft({ ...draft, sortOrder: Number(event.target.value) })} /></Field>
          <label className="flex items-center gap-2"><input type="checkbox" checked={draft.active}
            onChange={event => setDraft({ ...draft, active: event.target.checked })} /> Действующий код</label>
        </> : null}
        <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить"}</Button>
      </form> : null}
    </Modal>
  </Panel>;
}
