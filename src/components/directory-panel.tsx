import { useState } from "react";
import { toast } from "sonner";
import { Button, Field, Panel, SelectInput, TextArea, TextInput } from "@/components/ui";
import { applyDirectorySnapshot, confirmEmployeeMatch, confirmRoleMapping, getDirectoryAdmin, previewRoleMapping, saveActingAssignment, saveRoleMapping } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const PROFILES = [
  ["sur", "Сотрудник СУР"],
  ["sur_head", "Руководитель СУР"],
  ["it", "Специалист ИТ"],
  ["is", "Специалист ИБ"],
  ["owner", "Владелец"],
  ["auditor", "Аудитор"],
  ["eio", "ЕИО"],
] as const;

export function DirectoryPanel() {
  const query = useAuthedQuery(["directory-admin"], () => getDirectoryAdmin());
  const refresh = useRefresh();
  const [snapshot, setSnapshot] = useState("");
  const [kind, setKind] = useState("group");
  const [sourceKey, setSourceKey] = useState("");
  const [sourceLabel, setSourceLabel] = useState("");
  const [profile, setProfile] = useState("sur");
  const [scope, setScope] = useState("");
  const [deputy, setDeputy] = useState("");
  const [covers, setCovers] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [preview, setPreview] = useState("");
  const data = query.data;
  if (query.isPending) return null;
  if (query.isError || !data) return <Panel><p className="text-sm text-danger">{messageOf(query.error)}</p></Panel>;
  const gaps = [...data.gaps.ambiguous, ...data.gaps.unmatched].slice(0, 30);

  async function run(action: () => Promise<unknown>, ok: string) {
    try {
      await action();
      await refresh();
      toast.success(ok);
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  return (
    <Panel className="grid gap-4">
      <h2 className="text-xl">Журнал каталога и назначения</h2>
      <Field label="Локальный снимок каталога" hint="JSON со списками people и groups. Для записей файла используется отдельный источник. Отсутствующие в файле сотрудники сохраняются.">
        <TextArea value={snapshot} onChange={(event) => setSnapshot(event.target.value)} />
      </Field>
      <Button onClick={() => void run(async () => {
        const parsed = JSON.parse(snapshot) as Record<string, unknown>;
        await applyDirectorySnapshot({ data: { ...parsed, provider: "file" } });
      }, "Снимок файла применён")}>Применить снимок файла</Button>
      {data.runs.length > 0 && <ul className="grid gap-1 text-sm">
        {data.runs.map(item => <li key={item.id}>
          {item.createdAt} · {item.source} · {item.status} · {item.message}
          {item.created + item.updated + item.disabled > 0 && ` · Создано ${item.created}, обновлено ${item.updated}, деактивировано ${item.disabled}`}
        </li>)}
      </ul>}
      {data.notes.length ? <ul className="grid gap-1 text-sm text-muted">{data.notes.slice(0, 8).map((item, index) => <li key={`${item.kind}-${index}`}>{item.kind}: {item.detail}</li>)}</ul> : null}
      <h3 className="text-lg">Несопоставленные назначения</h3>
      <p className="text-sm text-muted">Совпадение ФИО не записывается само. Исходный текст в карточке остаётся. Однофамильцы выбираются явно.</p>
      {gaps.length === 0 ? <p className="text-sm text-muted">Открытых текстовых назначений без идентификатора нет.</p> : (
        <ul className="grid gap-2 text-sm">
          {gaps.map((item) => (
            <li key={`${item.entity}:${item.id}:${item.field}`} className="grid gap-1 border-t border-line pt-2">
              <span>{item.entity} {item.id} · {item.field}: {item.raw}</span>
              <span className="text-muted">{item.reason}</span>
              <span className="flex flex-wrap gap-2">
                <SelectInput aria-label={`Сотрудник для ${item.entity} ${item.id}`} defaultValue={item.suggestion} id={`match-${item.entity}-${item.id}-${item.field}`} onChange={() => undefined}>
                  <option value="">Выберите сотрудника</option>
                  {data.employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.name}{employee.unit ? ` · ${employee.unit}` : ""}{employee.active ? "" : " · не назначается"}</option>)}
                </SelectInput>
                <Button variant="secondary" onClick={() => {
                  const select = document.getElementById(`match-${item.entity}-${item.id}-${item.field}`) as HTMLSelectElement | null;
                  const employeeId = select?.value || "";
                  if (!employeeId) {
                    toast.error("Выберите сотрудника");
                    return;
                  }
                  void run(() => confirmEmployeeMatch({ data: { entity: item.entity, id: item.id, field: item.field, employeeId } }), "Сопоставление записано");
                }}>Сопоставить</Button>
              </span>
            </li>
          ))}
        </ul>
      )}
      <h3 className="text-lg">Группа или подразделение → профиль</h3>
      <p className="text-sm text-muted">Предложение никому не выдаёт право. Подтверждение показывает, кому право будет добавлено, и не меняет администраторов. Сотрудник без учётной записи в списке ожидания.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Источник">
          <SelectInput value={kind} onChange={(event) => setKind(event.target.value)}>
            <option value="group">Группа каталога</option>
            <option value="unit">Подразделение по внешнему ключу</option>
          </SelectInput>
        </Field>
        <Field label="Ключ группы или подразделения"><TextInput value={sourceKey} onChange={(event) => setSourceKey(event.target.value)} /></Field>
        <Field label="Подпись"><TextInput value={sourceLabel} onChange={(event) => setSourceLabel(event.target.value)} /></Field>
        <Field label="Профиль">
          <SelectInput value={profile} onChange={(event) => setProfile(event.target.value)}>
            {PROFILES.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
          </SelectInput>
        </Field>
        <Field label="Область"><TextInput value={scope} onChange={(event) => setScope(event.target.value)} /></Field>
      </div>
      <Button variant="secondary" onClick={() => void run(() => saveRoleMapping({ data: { sourceKind: kind, sourceKey, sourceLabel, profile, scope } }), "Предложение записано, права не выданы")}>Записать предложение</Button>
      <ul className="grid gap-2 text-sm">
        {data.mappings.map((item) => (
          <li key={item.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-2">
            <span>{item.sourceLabel || item.sourceKey} · {item.profile} · {item.status === "confirmed" ? "Подтверждено" : "Предложение"}</span>
            <span className="flex gap-2">
              <Button variant="ghost" onClick={() => void previewRoleMapping({ data: item.id }).then((result) => setPreview(`${item.id}: выдать ${result.grant.map((row) => row.email).join(", ") || "никому"}; без входа ${result.waiting.join(", ") || "нет"}; администраторы не меняются ${result.protected.join(", ") || "нет"}`)).catch((error) => toast.error(messageOf(error)))}>Показать последствия</Button>
              <Button variant="secondary" onClick={() => void run(() => confirmRoleMapping({ data: item.id }), "Правило подтверждено")}>Подтвердить и применить</Button>
            </span>
          </li>
        ))}
        {data.mappings.length === 0 ? <li className="text-muted">Правил пока нет.</li> : null}
      </ul>
      {preview ? <p className="text-sm">{preview}</p> : null}
      <h3 className="text-lg">Заместитель</h3>
      <p className="text-sm text-muted">Замещение действует в указанный период и не переписывает руководителя в корпоративной записи.</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Заместитель">
          <SelectInput value={deputy} onChange={(event) => setDeputy(event.target.value)}>
            <option value="">Выберите</option>
            {data.employees.filter((item) => item.active).map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectInput>
        </Field>
        <Field label="Кого замещает">
          <SelectInput value={covers} onChange={(event) => setCovers(event.target.value)}>
            <option value="">Выберите</option>
            {data.employees.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
          </SelectInput>
        </Field>
        <Field label="С"><TextInput type="date" value={from} onChange={(event) => setFrom(event.target.value)} /></Field>
        <Field label="По"><TextInput type="date" value={to} onChange={(event) => setTo(event.target.value)} /></Field>
      </div>
      <Button variant="secondary" onClick={() => void run(() => saveActingAssignment({ data: { employeeId: deputy, coversEmployeeId: covers, validFrom: from, validTo: to, scope } }), "Замещение записано")}>Записать замещение</Button>
      {data.reassign.length ? <p className="text-sm">Открытые задачи отключённых сотрудников требуют переназначения: {data.reassign.map((item) => `${item.entity} ${item.id}`).join(", ")}. Автоматически они не переложены.</p> : null}
    </Panel>
  );
}

