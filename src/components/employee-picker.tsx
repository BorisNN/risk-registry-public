import { useState } from "react";
import { toast } from "sonner";
import { Button, Field, TextInput } from "@/components/ui";
import { saveEmployee } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useRefresh } from "@/lib/registry/use-data";

export type EmployeeOption = { id: string; name: string; unit: string; active: boolean };

export function EmployeePicker({
  label,
  employeeId,
  name,
  options,
  canCreate,
  onChange,
}: {
  label: string;
  employeeId: string;
  name: string;
  options: EmployeeOption[];
  canCreate?: boolean;
  onChange: (next: { employeeId: string; name: string }) => void;
}) {
  const refresh = useRefresh("catalogs", "reference-rows", "directory-admin");
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftUnit, setDraftUnit] = useState("");
  const [busy, setBusy] = useState(false);
  const current = options.find((item) => item.id === employeeId);
  const choices = options.filter((item) => item.active || item.id === employeeId);
  const unmatched = !employeeId && Boolean(name);
  return (
    <Field label={label}>
      <select
        aria-label={label}
        className="h-11 w-full rounded-sm border border-line-strong bg-surface px-3 text-sm"
        value={employeeId}
        onChange={(event) => {
          const id = event.target.value;
          const row = options.find((item) => item.id === id);
          onChange(row ? { employeeId: row.id, name: row.name } : { employeeId: "", name });
        }}
      >
        <option value="">{unmatched ? `Не сопоставлено: ${name}` : "Не назначен"}</option>
        {choices.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}{item.unit ? ` · ${item.unit}` : ""}{item.active ? "" : " · не назначается"}
          </option>
        ))}
      </select>
      {current && !current.active ? <p className="text-xs text-muted">Прежнее назначение. Для нового выбора нужен действующий сотрудник.</p> : null}
      {canCreate ? (
        creating ? (
          <div className="mt-2 grid gap-2">
            <TextInput aria-label="Имя нового сотрудника" value={draftName} placeholder="Фамилия и инициалы" onChange={(event) => setDraftName(event.target.value)} />
            <TextInput aria-label="Подразделение нового сотрудника" value={draftUnit} placeholder="Подразделение" onChange={(event) => setDraftUnit(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !draftName.trim()} onClick={() => {
                setBusy(true);
                void saveEmployee({ data: { name: draftName, unit: draftUnit } })
                  .then(async (saved) => {
                    await refresh();
                    onChange({ employeeId: saved.id, name: saved.name });
                    setCreating(false);
                    setDraftName("");
                    setDraftUnit("");
                    toast.success("Сотрудник добавлен в справочник");
                  })
                  .catch((error) => toast.error(messageOf(error)))
                  .finally(() => setBusy(false));
              }}>Создать сотрудника</Button>
              <Button variant="ghost" disabled={busy} onClick={() => setCreating(false)}>Отмена</Button>
            </div>
          </div>
        ) : <button type="button" className="mt-1 text-left text-sm underline underline-offset-2" onClick={() => setCreating(true)}>Создать сотрудника</button>
      ) : null}
    </Field>
  );
}

