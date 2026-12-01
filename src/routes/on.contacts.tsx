import { createFileRoute } from "@tanstack/react-router";
import { Shell } from "@/components/shell";
import { useOnCodeOptions } from "@/components/on-infra-fields";
import { OnRegisterActions, useOnRegisterEditor } from "@/components/on-infra-register";
import { Button, EmptyState, ErrorNote, Field, Modal, PageHeader, PageSkeleton, SelectInput, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { onAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getOnContacts, saveOnContact } from "@/lib/registry/on/infra-api";
import { ENDPOINT_KINDS, type Endpoint } from "@/lib/registry/on/infra";
import { useAuthedQuery } from "@/lib/registry/use-data";

export const Route = createFileRoute("/on/contacts")({
  component: () => <Shell><Contacts /></Shell>,
});

const blank: Endpoint = { kind: "domain", value: "", code: null, comment: "", clientFacing: true };

function Contacts() {
  const userId = useCurrentUserState().user?.id ?? "";
  const permission = useAuthedQuery(["access"], () => getAccess());
  const access = onAccess(permission.data);
  const canArchive = Boolean(permission.data?.isAdmin || permission.data?.allows["act.archive"]);
  const query = useAuthedQuery(["on-contacts", userId], () => getOnContacts(), access.read);
  const editor = useOnRegisterEditor<Endpoint>(data => saveOnContact({ data }));
  const { row, open, patch, save, busy } = editor;
  const { catalog, options } = useOnCodeOptions(row?.code ? [row.code] : [], access.read && !!row);

  return <div className="grid gap-6">
    <PageHeader kicker="Операционная надёжность" title="Контакты и веб-адреса"
      lede="Реестр доменов, веб-адресов, IP-адресов и телефонов."
      actions={access.write ? <Button onClick={() => open(blank)}>Добавить контакт</Button> : null} />
    {permission.isPending || (access.read && query.isPending) ? <PageSkeleton /> : null}
    {permission.isError || query.isError ? <ErrorNote message={messageOf(permission.error ?? query.error)} /> : null}
    {permission.data && !access.read ? <EmptyState title="Доступ ограничен" body="Для вашей роли реестр недоступен." /> : null}
    {query.data?.length === 0 && access.read ? <EmptyState title="Контактов пока нет" body="Здесь будут действующие контакты." /> : null}
    {access.read && !!query.data?.length ? <TableWrap>
      <thead><tr><Th>Контакт</Th><Th>Тип</Th><Th>Код ТПр</Th><Th>Для клиентов</Th></tr></thead>
      <tbody>{query.data.map(item => <tr key={item.id}>
        <Td><button type="button" className="break-all text-left underline underline-offset-2" onClick={() => open(item)}>{item.value}</button></Td>
        <Td>{ENDPOINT_KINDS[item.kind]}</Td><Td>{item.code ?? "—"}</Td><Td>{item.clientFacing ? "Да" : "Нет"}</Td>
      </tr>)}</tbody>
    </TableWrap> : null}
    <Modal open={access.read && !!row} onClose={() => { if (!busy) open(null); }} title={row?.id ? "Карточка контакта" : "Новый контакт"}>
      {row ? <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (access.write && catalog.data && !editor.confirmArchive) void save(); }}>
        <fieldset className="grid gap-4" disabled={!access.write || busy || editor.confirmArchive}>
          <Field label="Тип контакта"><SelectInput value={row.kind} onChange={e => patch("kind", e.target.value as Endpoint["kind"])}>
            {Object.entries(ENDPOINT_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </SelectInput></Field>
          <Field label={ENDPOINT_KINDS[row.kind]}><TextInput required value={row.value} onChange={e => patch("value", e.target.value)} /></Field>
          <Field label="Код ТПр" hint="Действующий код технологического процесса. Это не отметка на карточке процесса и не технологический участок."><SelectInput value={row.code ?? ""} onChange={e => patch("code", e.target.value || null)}>
            <option value="">Связь не задана</option>
            {options.map(item => <option key={item.key} value={item.key}>{item.label}</option>)}
          </SelectInput></Field>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.clientFacing} onChange={e => patch("clientFacing", e.target.checked)} />Контакт для клиентов</label>
          <Field label="Комментарий"><TextArea value={row.comment} onChange={e => patch("comment", e.target.value)} /></Field>
        </fieldset>
        {catalog.isError ? <ErrorNote message={messageOf(catalog.error)} onRetry={() => catalog.refetch()} /> : null}
        {access.write && catalog.data ? <OnRegisterActions existing={!!row.id && canArchive} busy={busy} confirming={editor.confirmArchive} confirm={editor.setConfirmArchive} save={save} /> : null}
      </form> : null}
    </Modal>
  </div>;
}
