import { CoverageChips } from "@/components/coverage-chips";
import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { OnChoices, useOnAssetProfiles, useOnCodeOptions } from "@/components/on-infra-fields";
import { OnRegisterActions, useOnRegisterEditor } from "@/components/on-infra-register";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { CounterpartyPicker } from "@/components/counterparty-picker";
import { messageOf } from "@/lib/registry/format";
import { getAccess, getCatalogs } from "@/lib/registry/api";
import { getOnClouds, saveOnCloud } from "@/lib/registry/on/infra-api";
import { CLOUD_CATEGORIES, CLOUD_FUNCTIONS, type CloudInput } from "@/lib/registry/on/infra";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/on/clouds")({
  component: () => <Shell><Clouds /></Shell>,
});

const blank: CloudInput = { title: "", functionality: [], categories: [], datacenterAddress: "", providerName: "", providerInnTin: "", counterpartyId: "",
  certification: "", slaPresent: false, resilience: "", codes: [], applicationIds: [] };

const choices = (values: Record<string, string>) => Object.entries(values).map(([key, label]) => ({ key, label: `${key} · ${label}` }));

function Clouds() {
  const { userId, read, write, canArchive, permissionPending, permissionError, profiles } = useOnAssetProfiles();
  const query = useAuthedQuery(["on-clouds", userId], () => getOnClouds(), read);
  const catalogs = useAuthedQuery(["catalogs", ["counterparties"]], () => getCatalogs({ data: ["counterparties"] }), read);
  const access = useAuthedQuery(["access"], () => getAccess());
  const editor = useOnRegisterEditor<CloudInput>(data => saveOnCloud({ data }));
  const { row, open, patch, save, busy } = editor;
  const { catalog, options } = useOnCodeOptions(row?.codes ?? [], read && !!row);
  const ready = !!catalog.data && !!profiles.data;

  return <div className="grid gap-6">
    <PageHeader kicker="Операционная надёжность" title="Облачные решения"
      lede="Решения поставщиков, их ЦОД и связанные автоматизированные системы."
      actions={write ? <Button onClick={() => open(blank)}>Добавить решение</Button> : null} />
    {permissionPending || (read && query.isPending) ? <PageSkeleton /> : null}
    {permissionError || query.isError ? <ErrorNote message={messageOf(permissionError ?? query.error)} /> : null}
    {!permissionPending && !permissionError && !read ? <EmptyState title="Доступ ограничен" body="Для вашей роли реестр недоступен." /> : null}
    {query.data?.length === 0 && read ? <EmptyState title="Решений пока нет" body="Здесь будут действующие облачные решения." /> : null}
    {read && !!query.data?.length ? <TableWrap>
      <thead><tr><Th>Решение</Th><Th>Поставщик</Th><Th>SLA</Th><Th>Связанные АС</Th></tr></thead>
      <tbody>{query.data.map(item => <tr key={item.id}>
        <Td><button type="button" className="text-left underline underline-offset-2" onClick={() => open({ ...item, counterpartyId: item.counterpartyId ?? "" })}>{item.title}</button></Td>
        <Td>{item.providerName}</Td><Td>{item.slaPresent ? "Есть" : "Не указано"}</Td><Td>{item.applicationIds.length}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    <Modal open={read && !!row} onClose={() => { if (!busy) open(null); }} title={row?.id ? "Карточка облачного решения" : "Новое облачное решение"}>
      {row?.id ? <CoverageChips target={{ entityKind: "vendor_cloud", entityId: String(row.id) }} /> : null}
      {row ? <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (write && ready && !editor.confirmArchive) void save(); }}>
        <fieldset className="grid gap-4" disabled={!write || busy || editor.confirmArchive}>
          <Field label="Название решения"><TextInput required value={row.title} onChange={e => patch("title", e.target.value)} /></Field>
          <CounterpartyPicker
            partyId={row.counterpartyId ?? ""}
            name={row.counterpartyId ? "" : row.providerName}
            parties={catalogs.data?.counterparties ?? []}
            canCreate={Boolean(access.data?.isAdmin || access.data?.allows["act.edit"] || access.data?.allows["act.accept"])}
            onChange={(next) => open({
              ...row,
              counterpartyId: next.id,
              providerName: next.id ? next.name : row.providerName,
              providerInnTin: next.id ? (next.inn || row.providerInnTin) : row.providerInnTin,
            })}
          />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Поставщик" hint={row.counterpartyId ? "Название берётся из справочника контрагентов." : "Пока контрагент не выбран, название хранится текстом."}>
              <TextInput required readOnly={Boolean(row.counterpartyId)} value={row.providerName} onChange={e => patch("providerName", e.target.value)} />
            </Field>
            <Field label="ИНН или TIN"><TextInput required value={row.providerInnTin} onChange={e => patch("providerInnTin", e.target.value)} /></Field>
          </div>
          <Field label="Адрес ЦОД"><TextInput required value={row.datacenterAddress} onChange={e => patch("datacenterAddress", e.target.value)} /></Field>
          <OnChoices title="Функциональность" options={choices(CLOUD_FUNCTIONS)} value={row.functionality} change={value => patch("functionality", value)} />
          <OnChoices title="Категории" options={choices(CLOUD_CATEGORIES)} value={row.categories} change={value => patch("categories", value)} />
          <OnChoices title="Технологические процессы" options={options} value={row.codes} change={value => patch("codes", value)} />
          <OnChoices title="Автоматизированные системы" options={(profiles.data ?? []).filter(item => item.kind === "application").map(item => ({ key: item.itId, label: item.name }))}
            value={row.applicationIds} change={value => patch("applicationIds", value)} />
          <Field label="Сведения о сертификации"><TextArea value={row.certification} onChange={e => patch("certification", e.target.value)} /></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.slaPresent} onChange={e => patch("slaPresent", e.target.checked)} />Есть соглашение об уровне обслуживания (SLA)</label>
          <Field label="Параметры устойчивости"><TextArea value={row.resilience} onChange={e => patch("resilience", e.target.value)} /></Field>
        </fieldset>
        {catalog.isError || profiles.isError ? <ErrorNote message={messageOf(catalog.error ?? profiles.error)} /> : null}
        {write && ready ? <OnRegisterActions existing={!!row.id && canArchive} busy={busy} confirming={editor.confirmArchive} confirm={editor.setConfirmArchive} save={save} /> : null}
      </form> : null}
    </Modal>
  </div>;
}

