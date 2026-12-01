import { useState } from "react";
import { toast } from "sonner";
import { Button, Field, TextInput } from "@/components/ui";
import { saveContract, saveCounterparty } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useRefresh } from "@/lib/registry/use-data";

export type PartyOption = { id: string; name: string; inn: string; active: boolean };
export type ContractOption = { id: string; counterpartyId: string; number: string; kind: string; startsOn: string; endsOn: string };

export function CounterpartyPicker({
  partyId,
  name,
  parties,
  canCreate,
  onChange,
}: {
  partyId: string;
  name: string;
  parties: PartyOption[];
  canCreate?: boolean;
  onChange: (next: { id: string; name: string; inn: string }) => void;
}) {
  const refresh = useRefresh("catalogs");
  const [creating, setCreating] = useState(false);
  const [draftName, setDraftName] = useState("");
  const [draftInn, setDraftInn] = useState("");
  const [busy, setBusy] = useState(false);
  const choices = parties.filter((item) => item.active || item.id === partyId);
  const current = parties.find((item) => item.id === partyId);
  const unmatched = !partyId && Boolean(name.trim());
  return (
    <Field label="Контрагент" hint="Один справочник для внешнего исполнителя, облачного поставщика и передачи риска. Одинаковое имя с другим ИНН — другой контрагент. Связь сама по себе не создаёт передачу риска.">
      <select
        aria-label="Контрагент"
        className="h-11 w-full rounded-sm border border-line-strong bg-surface px-3 text-sm"
        value={partyId}
        onChange={(event) => {
          const id = event.target.value;
          const row = parties.find((item) => item.id === id);
          onChange(row ? { id: row.id, name: row.name, inn: row.inn } : { id: "", name, inn: "" });
        }}
      >
        <option value="">{unmatched ? `Не сопоставлено: ${name}` : "Не выбран"}</option>
        {choices.map((item) => (
          <option key={item.id} value={item.id}>
            {item.name}{item.inn ? ` · ИНН ${item.inn}` : ""}{item.active ? "" : " · не используется"}
          </option>
        ))}
      </select>
      {current && !current.active ? <p className="text-xs text-muted">Прежняя связь. Для новой нужен действующий контрагент.</p> : null}
      {canCreate ? (
        creating ? (
          <div className="mt-2 grid gap-2">
            <TextInput aria-label="Название контрагента" value={draftName} placeholder="Название" onChange={(event) => setDraftName(event.target.value)} />
            <TextInput aria-label="ИНН контрагента" value={draftInn} placeholder="ИНН, если известен" onChange={(event) => setDraftInn(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !draftName.trim()} onClick={() => {
                setBusy(true);
                void saveCounterparty({ data: { name: draftName, inn: draftInn } })
                  .then(async (saved) => {
                    await refresh();
                    onChange({ id: saved.id, name: saved.name, inn: saved.inn });
                    setCreating(false);
                    setDraftName("");
                    setDraftInn("");
                    toast.success("Контрагент добавлен в справочник");
                  })
                  .catch((error) => toast.error(messageOf(error)))
                  .finally(() => setBusy(false));
              }}>Создать контрагента</Button>
              <Button variant="ghost" disabled={busy} onClick={() => setCreating(false)}>Отмена</Button>
            </div>
          </div>
        ) : <button type="button" className="mt-1 text-left text-sm underline underline-offset-2" onClick={() => setCreating(true)}>Создать контрагента</button>
      ) : null}
    </Field>
  );
}

export function ContractPicker({
  contractId,
  number,
  counterpartyId,
  contracts,
  canCreate,
  onChange,
}: {
  contractId: string;
  number: string;
  counterpartyId: string;
  contracts: ContractOption[];
  canCreate?: boolean;
  onChange: (next: { id: string; number: string }) => void;
}) {
  const refresh = useRefresh("catalogs");
  const [creating, setCreating] = useState(false);
  const [draftNumber, setDraftNumber] = useState("");
  const [draftKind, setDraftKind] = useState("");
  const [startsOn, setStartsOn] = useState("");
  const [endsOn, setEndsOn] = useState("");
  const [busy, setBusy] = useState(false);
  const choices = contracts.filter((item) => item.counterpartyId === counterpartyId);
  const unmatched = !contractId && Boolean(number.trim());
  return (
    <Field label="Договор" hint="Отдельная карточка договора: номер, вид и сроки. Один договор можно указать в нескольких передачах.">
      <select
        aria-label="Договор"
        className="h-11 w-full rounded-sm border border-line-strong bg-surface px-3 text-sm"
        value={contractId}
        disabled={!counterpartyId}
        onChange={(event) => {
          const id = event.target.value;
          const row = choices.find((item) => item.id === id);
          onChange(row ? { id: row.id, number: row.number } : { id: "", number });
        }}
      >
        <option value="">{!counterpartyId ? "Сначала выберите контрагента" : unmatched ? `Не сопоставлено: ${number}` : "Не выбран"}</option>
        {choices.map((item) => (
          <option key={item.id} value={item.id}>
            {item.number}{item.kind ? ` · ${item.kind}` : ""}{item.endsOn ? ` · до ${item.endsOn}` : ""}
          </option>
        ))}
      </select>
      {canCreate && counterpartyId ? (
        creating ? (
          <div className="mt-2 grid gap-2">
            <TextInput aria-label="Номер договора" value={draftNumber} placeholder="Номер" onChange={(event) => setDraftNumber(event.target.value)} />
            <TextInput aria-label="Вид договора" value={draftKind} placeholder="Вид, если известен" onChange={(event) => setDraftKind(event.target.value)} />
            <TextInput aria-label="Дата начала договора" type="date" value={startsOn} onChange={(event) => setStartsOn(event.target.value)} />
            <TextInput aria-label="Дата окончания договора" type="date" value={endsOn} onChange={(event) => setEndsOn(event.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button disabled={busy || !draftNumber.trim()} onClick={() => {
                setBusy(true);
                void saveContract({ data: { counterpartyId, number: draftNumber, kind: draftKind, startsOn, endsOn } })
                  .then(async (saved) => {
                    await refresh();
                    onChange({ id: saved.id, number: saved.number });
                    setCreating(false);
                    setDraftNumber("");
                    setDraftKind("");
                    setStartsOn("");
                    setEndsOn("");
                    toast.success("Договор добавлен в справочник");
                  })
                  .catch((error) => toast.error(messageOf(error)))
                  .finally(() => setBusy(false));
              }}>Создать договор</Button>
              <Button variant="ghost" disabled={busy} onClick={() => setCreating(false)}>Отмена</Button>
            </div>
          </div>
        ) : <button type="button" className="mt-1 text-left text-sm underline underline-offset-2" onClick={() => setCreating(true)}>Создать договор</button>
      ) : null}
    </Field>
  );
}

