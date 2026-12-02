import { Link } from "@tanstack/react-router";
import { useState, type FormEvent } from "react";
import { Button, Field, Panel, SelectInput, TextArea, TextInput } from "@/components/ui";
import { addDemoRecord, DEMO_RECORD_KINDS, DEMO_RECORD_LIMIT, getDemoInputLimits } from "@/lib/registry/demo-input";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const sections = {
  process: { name: "Процессы", to: "/processes" },
  risk: { name: "Риски", to: "/risks" },
  control: { name: "Контроли", to: "/controls" },
  kri: { name: "Индикаторы", to: "/kri" },
  incident: { name: "Инциденты", to: "/incidents" },
} as const;

export function DemoInput({ enabled }: { enabled: boolean }) {
  const limits = useAuthedQuery(["demo-input"], () => getDemoInputLimits(), enabled);
  const refresh = useRefresh();
  const [kind, setKind] = useState<keyof typeof sections>("process");
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [error, setError] = useState("");

  if (!limits.data) return null;

  const remaining = DEMO_RECORD_LIMIT - (limits.data[kind] ?? 0);
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || remaining <= 0) return;
    setBusy(true);
    setNotice("");
    setError("");
    try {
      const { id } = await addDemoRecord({ data: { kind, name, description } });
      setNotice(`Запись ${id} добавлена.`);
      setName("");
      setDescription("");
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Не удалось добавить запись.");
      void limits.refetch();
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="grid gap-4">
      <div>
        <h2 className="text-xl">Пробная запись</h2>
        <p className="mt-1 text-sm text-muted">
          Используйте вымышленные данные. Записи видны всем посетителям демо, лимит общий.
        </p>
      </div>
      <form className="grid gap-4" onSubmit={submit}>
        <Field label="Раздел">
          <SelectInput value={kind} disabled={busy} onChange={(event) => {
            setKind(event.target.value as keyof typeof sections);
            setNotice("");
            setError("");
          }}>
            {DEMO_RECORD_KINDS.map((key) => <option key={key} value={key}>{sections[key].name}</option>)}
          </SelectInput>
        </Field>
        <Field label="Название">
          <TextInput value={name} maxLength={120} required disabled={busy} onChange={(event) => setName(event.target.value)} />
        </Field>
        <Field label={kind === "kri" ? "Метрика" : "Описание"}>
          <TextArea value={description} maxLength={1000} disabled={busy} onChange={(event) => setDescription(event.target.value)} />
        </Field>
        <div className="flex flex-wrap items-center gap-3 text-sm">
          <Button type="submit" disabled={busy || !name.trim() || remaining <= 0}>Добавить запись</Button>
          <span className="text-muted">Доступно {remaining} из {DEMO_RECORD_LIMIT}</span>
          <Link to={sections[kind].to} className="text-accent underline">Открыть реестр</Link>
        </div>
        {notice ? <p role="status" className="text-sm">{notice}</p> : null}
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
      </form>
    </Panel>
  );
}
