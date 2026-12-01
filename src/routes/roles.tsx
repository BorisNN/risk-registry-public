import { Fragment } from "react";
import { useEffect, useState } from "react";
import { createFileRoute, Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, ErrorNote, Field, PageHeader, PageSkeleton, Panel, SelectInput, TextInput } from "@/components/ui";
import { ACCEPTANCE_RULES, APP_ROLES, GRANT_KEYS, isRoleGrantConfigurable } from "@/lib/registry/access";
import { addAdmin, removeAdmin, assignRole, getAccess, listArchive, listSsoGroups, removeSsoGroup, restoreRecord, saveRoleGrants, saveSsoGroup, setExpertProfile } from "@/lib/registry/api";
import { formatWhen, messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/roles")({
  component: () => (
    <Shell>
      <RolesScreen />
    </Shell>
  ),
});

function RolesScreen() {
  const access = useAuthedQuery(["access"], () => getAccess());
  const archive = useAuthedQuery(["archive"], () => listArchive(),);
  const groups = useAuthedQuery(["sso-groups"], () => listSsoGroups());
  const refresh = useRefresh();
  const [email, setEmail] = useState("");
  const [adminEmail, setAdminEmail] = useState("");
  const [role, setRole] = useState("owner");
  const [draft, setDraft] = useState<Record<string, boolean>>({});
  const [groupName, setGroupName] = useState("");
  const [groupRole, setGroupRole] = useState("owner");
  const [expertEmail, setExpertEmail] = useState("");
  const [expertKind, setExpertKind] = useState("it");

  useEffect(() => {
    const next: Record<string, boolean> = {};
    for (const row of access.data?.grants ?? []) next[`${row.role}:${row.key}`] = row.allowed;
    setDraft(next);
  }, [access.data?.grants]);

  const isAdmin = Boolean(access.data?.isAdmin);

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker={access.data?.roleTitle || "Роль"}
        title="Роли и права"
        lede="Назначение ролей и настройка доступа к разделам и действиям."
      />
      {access.isPending ? <PageSkeleton /> : null}
      {access.isError ? <ErrorNote message={messageOf(access.error)} onRetry={() => access.refetch()} /> : null}
      <Panel className="grid gap-3">
        <h2 className="text-xl">Что требует акцепта</h2>
        <ul className="grid gap-2 text-sm">
          {ACCEPTANCE_RULES.map((item) => (
            <li key={item.title}><span className="font-medium">{item.title}. </span><span className="text-muted">{item.text}</span></li>
          ))}
        </ul>
      </Panel>
      {isAdmin ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">Назначить роль</h2>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <Field label="Почта"><TextInput value={email} onChange={(event) => setEmail(event.target.value)} /></Field>
            <Field label="Роль">
              <SelectInput value={role} onChange={(event) => setRole(event.target.value)}>
                {APP_ROLES.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </SelectInput>
            </Field>
            <Button
              onClick={async () => {
                try {
                  await assignRole({ data: { email, role } });
                  setEmail("");
                  await refresh();
                  toast.success("Роль назначена");
                } catch (error) {
                  toast.error(messageOf(error));
                }
              }}
            >
              Назначить
            </Button>
          </div>
          <ul className="grid gap-1 text-sm">
            {(access.data?.members ?? []).map((item) => (
              <li key={item.userId}>{item.label} · {item.email} · {APP_ROLES.find((roleItem) => roleItem.id === item.role)?.title}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      {isAdmin ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">Профили ИТ и ИБ</h2>
          <p className="text-sm text-muted">Профиль добавляется к основной роли и её не заменяет. Подразделение в справочнике этот профиль не включает. Профиль не даёт обзор СУР и не даёт принять риск.</p>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto_auto] sm:items-end">
            <Field label="Почта"><TextInput value={expertEmail} onChange={(event) => setExpertEmail(event.target.value)} /></Field>
            <Field label="Профиль">
              <SelectInput value={expertKind} onChange={(event) => setExpertKind(event.target.value)}>
                <option value="it">Специалист ИТ</option>
                <option value="is">Специалист ИБ</option>
              </SelectInput>
            </Field>
            <Button onClick={() => void setExpertProfile({ data: { email: expertEmail, kind: expertKind, enabled: true } }).then(() => refresh()).then(() => toast.success("Профиль назначен")).catch((error) => toast.error(messageOf(error)))}>Назначить профиль</Button>
            <Button variant="secondary" onClick={() => void setExpertProfile({ data: { email: expertEmail, kind: expertKind, enabled: false } }).then(() => refresh()).then(() => toast.success("Профиль снят")).catch((error) => toast.error(messageOf(error)))}>Снять</Button>
          </div>
          <ul className="grid gap-1 text-sm">
            {(access.data?.expertHolders ?? []).map((item) => (
              <li key={`${item.userId}:${item.kind}`}>{item.label} · {item.email} · {item.kind === "is" ? "Специалист ИБ" : "Специалист ИТ"}</li>
            ))}
          </ul>
        </Panel>
      ) : null}
      <Panel className="grid gap-3 overflow-x-auto">
        <h2 className="text-xl">Видимость и действия</h2>
        <table className="w-full min-w-[640px] text-left text-sm">
          <thead>
            <tr>
              <th className="py-2 pr-3 font-medium">Право</th>
              {APP_ROLES.map((item) => <th key={item.id} className="px-2 py-2 font-medium">{item.title}</th>)}
            </tr>
          </thead>
          <tbody>
            {[...new Set(GRANT_KEYS.map(item => item.group))].map(group => <Fragment key={group}>
              <tr className="border-t border-line bg-surface"><th colSpan={APP_ROLES.length + 1} className="py-2 pr-3 font-medium">
                {group === "План СУРиВК" ? "План СУРиВК · недоступен владельцу" : group}
              </th></tr>
              {GRANT_KEYS.filter(item => item.group === group).map((item) => (
              <tr key={item.key} className="border-t border-line">
                <td className="py-2 pr-3">{item.label}</td>
                {APP_ROLES.map((roleItem) => {
                  const id = `${roleItem.id}:${item.key}`;
                  const configurable = isRoleGrantConfigurable(roleItem.id, item.key);
                  return (
                    <td key={id} className="px-2 py-2">
                      <input
                        type="checkbox"
                        className="size-4"
                        checked={Boolean(draft[id])}
                        disabled={!isAdmin || !configurable}
                        aria-label={`${roleItem.title} · ${item.label}`}
                        title={configurable ? undefined : "Право недоступно для этой роли"}
                        onChange={(event) => setDraft({ ...draft, [id]: event.target.checked })}
                      />
                    </td>
                  );
                })}
              </tr>
              ))}
            </Fragment>)}
          </tbody>
        </table>
        {isAdmin ? (
          <Button
            onClick={async () => {
              try {
                const rows = Object.entries(draft).map(([id, allowed]) => {
                  const [role, ...rest] = id.split(":");
                  return { role, key: rest.join(":"), allowed };
                });
                await saveRoleGrants({ data: rows });
                await refresh();
                toast.success("Права сохранены");
              } catch (error) {
                toast.error(messageOf(error));
              }
            }}
          >
            Сохранить права
          </Button>
        ) : <p className="text-sm text-muted">Изменять права может только администратор.</p>}
      </Panel>
      {isAdmin && <Panel className="grid gap-3">
        <h2 className="text-xl">Администраторы</h2>
        <ul className="grid gap-2 text-sm">
          {(access.data?.admins ?? []).map(item => <li key={item.userId} className="flex flex-wrap items-center justify-between gap-2">
            <span>{item.label}{item.email ? ` · ${item.email}` : ""}</span>
            <Button variant="secondary" onClick={async () => {
              try { await removeAdmin({ data: item.userId }); await refresh(); }
              catch (error) { toast.error(messageOf(error)); }
            }}>Убрать</Button>
          </li>)}
        </ul>
        <form className="flex flex-wrap gap-2" onSubmit={async event => {
          event.preventDefault();
          try { await addAdmin({ data: adminEmail }); setAdminEmail(""); await refresh(); }
          catch (error) { toast.error(messageOf(error)); }
        }}>
          <TextInput aria-label="Почта администратора" type="email" value={adminEmail} onChange={event => setAdminEmail(event.target.value)} placeholder="Почта администратора" />
          <Button type="submit" disabled={!adminEmail.trim()}>Добавить</Button>
        </form>
      </Panel>}
      {isAdmin && <Panel className="flex flex-wrap gap-4 text-sm">
        <Link className="underline" to="/employee-integrations">Интеграции · Сотрудники</Link>
        <Link className="underline" to="/service-operations">Сервисные операции</Link>
      </Panel>}
      {isAdmin ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">Группы Keycloak</h2>
          <p className="text-sm text-muted">
            Запись группы сама по себе право не выдаёт: корпоративный вход не подключён.
            Применение роли — отдельное подтверждение в блоке каталога. Администратор этой записью не назначается.
          </p>
          <ul className="grid gap-1 text-sm">
            {(groups.data ?? []).map((item) => (
              <li key={item.groupName} className="flex items-center justify-between gap-2">
                <span>{item.groupName} · {APP_ROLES.find((roleItem) => roleItem.id === item.role)?.title ?? item.role}</span>
                <button
                  type="button"
                  className="text-muted"
                  onClick={async () => {
                    try {
                      await removeSsoGroup({ data: item.groupName });
                      await refresh();
                    } catch (error) {
                      toast.error(messageOf(error));
                    }
                  }}
                >
                  Убрать
                </button>
              </li>
            ))}
            {(groups.data ?? []).length === 0 ? <li className="text-muted">Групп пока нет.</li> : null}
          </ul>
          <div className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
            <Field label="Группа в Keycloak"><TextInput value={groupName} onChange={(event) => setGroupName(event.target.value)} /></Field>
            <Field label="Роль в реестре">
              <SelectInput value={groupRole} onChange={(event) => setGroupRole(event.target.value)}>
                {APP_ROLES.map((item) => <option key={item.id} value={item.id}>{item.title}</option>)}
              </SelectInput>
            </Field>
            <Button
              onClick={async () => {
                try {
                  await saveSsoGroup({ data: { groupName, role: groupRole } });
                  setGroupName("");
                  await refresh();
                  toast.success("Группа записана");
                } catch (error) {
                  toast.error(messageOf(error));
                }
              }}
            >
              Записать
            </Button>
          </div>
        </Panel>
      ) : null}
      {isAdmin ? (
        <Panel className="grid gap-2">
          <h2 className="text-xl">Архив</h2>
          <p className="text-sm text-muted">Архивные записи может восстановить администратор. Безвозвратное удаление выполняется отдельно в карточке записи.</p>
          {archive.isError ? <ErrorNote message={messageOf(archive.error)} onRetry={() => archive.refetch()} /> : null}
          <ul className="grid gap-2 text-sm">
            {(archive.data ?? []).map((item) => (
              <li key={`${item.kind}-${item.id}`} className="flex items-center justify-between gap-2 border-t border-line pt-2">
                <span>{item.name} <span className="text-muted">· {item.kind} · {formatWhen(item.archivedAt)}</span></span>
                <Button
                  variant="secondary"
                  onClick={async () => {
                    await restoreRecord({ data: { kind: item.kind, id: item.id } });
                    await refresh();
                    toast.success("Запись возвращена");
                  }}
                >
                  Вернуть
                </Button>
              </li>
            ))}
            {(archive.data ?? []).length === 0 ? <li className="text-muted">Архив пуст.</li> : null}
          </ul>
        </Panel>
      ) : null}
    </div>
  );
}


