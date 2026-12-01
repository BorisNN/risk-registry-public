import { REPORT_FORMS_VISIBLE } from "@/lib/registry/reporting/visibility";
import { CoverageChips } from "@/components/coverage-chips";
import { ReportCellEditor, type CellTarget } from "@/components/report-cell-editor";
import { useState } from "react";
import { Link, createFileRoute, redirect } from "@tanstack/react-router";
import { OnChoices } from "@/components/on-infra-fields";
import { NumberField, RecordForm, WorkflowActions, useResilienceEditor, type Action } from "@/components/resilience-form";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, Panel, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { onAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import { actReportPack, getReportExport, getReportPack, getReportPacks, putReportPack } from "@/lib/registry/reporting/api";
import { COLUMNS, PACK_STATUS, PERIOD_LABELS, REPORT_FAMILIES, SECTION_NAMES, type ReportInput, type ReportOverride, type ReportSection } from "@/lib/registry/reporting/report-model";
import { useAuthedQuery } from "@/lib/registry/use-data";

type ReportView = Awaited<ReturnType<typeof getReportPack>>;

export const Route = createFileRoute("/reports_/0420721")({
  beforeLoad: () => {
    if (!REPORT_FORMS_VISIBLE) throw redirect({ to: "/reports", replace: true });
  },
  component: () => <Shell><Packs /></Shell>,
});

function Packs() {
  const userId = useCurrentUserState().user?.id ?? "";
  const access = useAuthedQuery(["access"], () => getAccess());
  const rights = onAccess(access.data);
  const approve = access.data?.role === "eio" && Boolean(access.data.allows["act.report_pack.final"]);
  const query = useAuthedQuery(["report-packs", userId], () => getReportPacks(), rights.read);
  const [id, setId] = useState<number | null>(null);
  const [editor, setEditor] = useState<ReportInput | null>(null);
  const data = query.data;
  const detail = useAuthedQuery(["report-pack", userId, id], () => getReportPack({ data: id! }), rights.read && id !== null);
  return <div className="grid gap-5">
    <PageHeader kicker="Операционная надёжность" title="Сборник 0420721"
      lede="Соберите отчётный срез, проверьте шесть разделов и передайте готовый пакет ЕИО."
      actions={rights.write && data ? <Button onClick={() => setEditor({ ...data.period, organization: "", families: [], full: false, exclusions: {} })}>Создать сборник</Button> : null} />
    <div className="flex flex-wrap gap-4 text-sm">
      <Link to="/reports" className="underline underline-offset-2">Реестры</Link>
      <Link to="/reports/0420722" className="underline underline-offset-2">Следующая форма · 0420722</Link>
    </div>
    {rights.read && query.isPending ? <PageSkeleton /> : null}
    {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
    {data?.rows.length === 0 ? <EmptyState title="Сборников пока нет" body="Выберите организацию, виды деятельности и отчётный квартал." /> : null}
    {data?.rows.length ? <TableWrap><thead><tr><Th>Организация</Th><Th>Квартал</Th><Th>Отчётная дата</Th><Th>Готовность</Th><Th>Статус</Th></tr></thead>
      <tbody>{data.rows.map(row => <tr key={row.id}>
        <Td><button type="button" className="text-left underline underline-offset-2" onClick={() => setId(row.id)}>{row.organization}</button></Td>
        <Td>{PERIOD_LABELS[row.period]} {row.year}</Td><Td>{row.asOf}</Td>
        <Td>{row.percent}%{row.errors ? <span className="block text-xs text-danger">Ошибок · {row.errors}</span> : null}</Td><Td>{PACK_STATUS[row.status]}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    {id && detail.isPending ? <PageSkeleton /> : null}
    {detail.isError ? <ErrorNote message={messageOf(detail.error)} onRetry={() => detail.refetch()} /> : null}
    {detail.data && !editor ? <PackCard key={detail.data.id} pack={detail.data} edit={rights.write} approve={approve}
      change={() => setEditor(detail.data)} close={() => setId(null)} /> : null}
    {editor ? <PackEditor initial={editor} close={() => setEditor(null)} saved={setId} /> : null}
  </div>;
}

function PackEditor({ initial, close, saved }: { initial: ReportInput; close: () => void; saved: (id: number) => void }) {
  const [row, setRow] = useState(initial);
  const { busy, error, run } = useResilienceEditor(close);
  return <Modal open wide onClose={() => { if (!busy) close(); }} title={row.id ? "Параметры отчётного среза" : "Новый сборник 0420721"}>
    <RecordForm editable busy={busy} error={error} saveLabel={row.id ? "Пересобрать черновик" : "Собрать черновик"}
      save={() => void run(async () => {
        const result = await putReportPack({ data: row });
        saved(result.id);
      })}>
      <Field label="Организация"><TextInput required readOnly={row.id !== undefined} maxLength={300} value={row.organization} onChange={e => setRow({ ...row, organization: e.target.value })} /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <fieldset disabled={!!row.id}><NumberField label="Отчётный год" value={row.year} min={2000} max={2100} change={year => setRow({ ...row, year })} /></fieldset>
        <Field label="Отчётный квартал"><SelectInput disabled={!!row.id} value={row.period}
          onChange={e => setRow({ ...row, period: e.target.value as ReportInput["period"] })}>
          {Object.entries(PERIOD_LABELS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
        </SelectInput></Field>
      </div>
      <OnChoices title="Виды деятельности организации" value={row.families} change={families => setRow({ ...row, families })}
        options={(Object.entries(REPORT_FAMILIES) as [ReportInput["families"][number], string][]).map(([key, label]) => ({ key, label }))} />
      {row.period !== "Y" ? <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" checked={row.full} onChange={e => setRow({ ...row, full: e.target.checked })} />Включить все показатели
      </label> : <p className="text-sm text-muted">За IV квартал собирается полный срез.</p>}
      <details open={Object.values(row.exclusions).some(Boolean)} className="rounded-sm border border-line p-3">
        <summary className="cursor-pointer text-sm">Пояснения к отсутствующим разделам</summary>
        <div className="mt-3 grid gap-3">{(["3", "5", "6"] as const).map(key => <Field key={key} label={SECTION_NAMES[key]}>
          <TextArea maxLength={1000} value={row.exclusions[key] ?? ""} onChange={e => setRow({ ...row, exclusions: { ...row.exclusions, [key]: e.target.value } })} />
        </Field>)}</div>
      </details>
    </RecordForm>
  </Modal>;
}

function PackCard({ pack, edit, approve, change, close }: { pack: ReportView; edit: boolean; approve: boolean; change: () => void; close: () => void }) {
  const { busy, error, run } = useResilienceEditor(() => {});
  const [exporting, setExporting] = useState(false);
  const [exportError, setExportError] = useState("");
  const [includedOnly, setIncludedOnly] = useState(false);
  const [cell, setCell] = useState<CellTarget | null>(null);
  const editable = edit && pack.status === "draft";
  const actions: Action[] = [];
  if (edit && pack.status === "draft") {
    if (pack.errors === 0) actions.push({ key: "ready", label: "Передать ЕИО" });
    actions.push({ key: "delete", label: "Удалить черновик", confirm: "Удалить этот отчётный срез?" });
  }
  if (edit && pack.status === "ready") actions.push({ key: "withdraw", label: "Отозвать" });
  if (approve && pack.status === "ready") actions.push({ key: "approve", label: "Утвердить" }, { key: "return", label: "Вернуть на доработку" });
  async function download(format: "xlsx" | "csv") {
    setExporting(true);
    setExportError("");
    try {
      const file = await getReportExport({ data: { id: pack.id, format } });
      if (!file.available) throw new Error(file.message);
      downloadBase64(file.filename, file.contentBase64, file.mime);
    } catch (failure) { setExportError(messageOf(failure)); }
    finally { setExporting(false); }
  }
  return <><Modal open onClose={() => { if (!busy && !exporting && !cell) close(); }} wide title={`0420721 · ${PERIOD_LABELS[pack.period]} ${pack.year}`}>
    <div className="grid gap-4">
      <p className="text-sm">{pack.organization} · на {pack.asOf} · {PACK_STATUS[pack.status]}</p>
      <p className="text-sm text-muted">Планируемое время работы относится к {pack.snapshot.nextQuarter.quarter}-му кварталу {pack.snapshot.nextQuarter.year} года.
        {pack.baselineId ? ` Сравнение с пакетом №${pack.baselineId}.` : ""}</p>
      {pack.approvedAt ? <p className="text-sm text-muted">Утвердил {pack.approvedBy} · {pack.approvedAt.slice(0, 10)}</p> : null}
      {pack.note ? <p className="text-sm">{pack.note}</p> : null}
      <div className="flex flex-wrap gap-2">
        {edit && pack.status === "draft" ? <Button variant="secondary" disabled={busy || exporting} onClick={change}>Настроить и пересобрать</Button> : null}
        {edit ? <><Button variant="secondary" disabled={busy || exporting} onClick={() => void download("xlsx")}>Скачать XLSX</Button>
          <Button variant="secondary" disabled={busy || exporting} onClick={() => void download("csv")}>Скачать CSV ZIP</Button></> : null}
      </div>
      {exporting ? <p role="status" className="text-sm text-muted">Готовим файл</p> : null}
      {exportError ? <ErrorNote message={exportError} /> : null}
      <CoverageChips target={{ entityKind: "report_pack", entityId: String(pack.id) }} />
      <Panel className="grid gap-2">
        <h3 className="font-medium">Готовность · {pack.completeness.percent}%</h3>
        <progress aria-label="Готовность сборника" className="w-full" value={pack.completeness.percent} max={100} />
        <p className="text-sm">Блокирующие ошибки · {pack.completeness.errors} · Замечания · {pack.completeness.warnings}</p>
        {pack.confirmation.total ? <p className="text-sm">Подтверждено владельцами · {pack.confirmation.confirmed} из {pack.confirmation.total} ({pack.confirmation.percent}%)</p> : null}
        <details open={pack.completeness.errors > 0}><summary className="cursor-pointer text-sm">Чеклист</summary>
          <ul className="mt-2 max-h-60 space-y-1 overflow-auto text-sm">
            {[...pack.completeness.checks].sort((a, b) => ["error", "warning", "ok"].indexOf(a.level) - ["error", "warning", "ok"].indexOf(b.level))
              .map(item => <li key={item.key} className={item.level === "error" ? "text-danger" : item.level === "warning" ? "font-medium" : "text-muted"}>
                {item.level === "error" ? "Исправить" : item.level === "warning" ? "Проверить" : "Готово"} · {item.section ? `Раздел ${item.section} · ` : ""}{item.message}
              </li>)}
          </ul>
        </details>
      </Panel>
      <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={includedOnly} onChange={e => setIncludedOnly(e.target.checked)} />Только строки, включённые в выгрузку</label>
      {pack.snapshot.sections.map(section => <SectionPreview key={section.id} section={section} includedOnly={includedOnly}
        overrides={pack.overrides} confirmation={pack.confirmation.rows} edit={editable && !busy && !exporting ? setCell : undefined} />)}
      {error ? <ErrorNote message={error} /> : null}
    </div>
    <WorkflowActions key={pack.status} id={pack.id} busy={busy || exporting} actions={actions} change={input => void run(async () => {
      await actReportPack({ data: input });
      if (input.action === "delete") close();
    })} />
  </Modal>
  {cell ? <ReportCellEditor packId={pack.id} target={cell} close={() => setCell(null)} /> : null}</>;
}

function SectionPreview({ section, includedOnly, overrides, confirmation, edit }: {
  section: ReportSection; includedOnly: boolean; overrides: ReportOverride[]; confirmation: ReportView["confirmation"]["rows"]; edit?: (cell: CellTarget) => void;
}) {
  const [open, setOpen] = useState(false);
  const rows = section.rows.filter(row => !includedOnly || row.fields.length || row.removed);
  const columns = COLUMNS[section.id];
  return <details onToggle={e => setOpen(e.currentTarget.open)} className="rounded-sm border border-line p-3">
    <summary className="cursor-pointer font-medium">{section.id}. {SECTION_NAMES[section.id]} · {rows.length}</summary>
    {open && edit && section.id === "4" ? <Button variant="secondary" className="mt-2" onClick={() => edit({ section: "4", column: "domain", value: null })}>Добавить контакт вручную</Button> : null}
    {open && rows.length ? <TableWrap><thead><tr>{columns.map(column => <Th key={column.key}>{column.label}</Th>)}<Th>Выгрузка</Th></tr></thead>
      <tbody>{rows.map(row => <tr key={row.key}>
        {columns.map(column => {
          const override = overrides.find(item => item.section === section.id && item.rowKey === row.key && item.column === column.key);
          const value = row.values[column.key] ?? null;
          return <Td key={column.key} className={override ? "bg-warn-soft" : row.fields.includes(column.key) ? "bg-accent-soft" : undefined}>
            {edit && !row.removed ? <button type="button" className="text-left underline underline-offset-2" aria-label={`Изменить · ${column.label} · ${value ?? "пусто"}`}
              onClick={() => edit({ section: section.id, rowKey: row.key, column: column.key, value, override })}>{value ?? "—"}</button> : value ?? "—"}
            {override ? <span className="mt-1 block text-xs text-muted" title={override.reason}>Вручную · {override.author}</span> : null}
          </Td>;
        })}
        <Td>{row.removed ? "Исключено" : row.fields.length ? "Включено" : "Без изменений"}
          {Object.hasOwn(confirmation, `${section.id}:${row.key}`) ? <span className="mt-1 block text-xs text-muted">
            {confirmation[`${section.id}:${row.key}`]?.confirmedBy ? `Подтвердил ${confirmation[`${section.id}:${row.key}`]!.confirmedBy}` : "Ждёт подтверждения"}
          </span> : null}
        </Td>
      </tr>)}</tbody>
    </TableWrap> : open ? <p className="mt-2 text-sm text-muted">Строк нет.</p> : null}
  </details>;
}
