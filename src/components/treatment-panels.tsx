import { useEffect, useState } from "react";
import { toast } from "sonner";
import { Button, Field, SelectInput, TextArea, TextInput } from "@/components/ui";
import { ContractPicker, CounterpartyPicker, type ContractOption, type PartyOption } from "@/components/counterparty-picker";
import { recordAcceptanceAct, removeTransfer, saveAcceptance, saveTransfer } from "@/lib/registry/api";
import { formatWhen, messageOf } from "@/lib/registry/format";
import type { AcceptanceAct, AcceptanceForm, RejectedOption, TransferRow } from "@/lib/registry/types";
import { IMPACT, PROBABILITY, riskScore, scoreLevel, SIGN_ROLES, TRANSFER_KINDS, TREATMENTS, parseTreatments } from "@/lib/registry/treatment";
import { cn } from "@/lib/cn";

export function TreatmentChoice({ value, onChange }: { value: string; onChange: (value: string) => void }) {
  const chosen = parseTreatments(value);
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">Как работаем с риском</p>
      <p className="text-xs text-muted">Выберите один или несколько способов работы с риском.</p>
      <div className="grid gap-2">
        {TREATMENTS.map((item) => {
          const on = chosen.includes(item.id);
          return (
            <button
              key={item.id}
              type="button"
              aria-pressed={on}
              onClick={() => {
                const next = on ? chosen.filter((id) => id !== item.id) : [...chosen, item.id];
                onChange(next.join(","));
              }}
              className={cn(
                "rounded-sm border px-3 py-3 text-left",
                on ? "border-accent bg-accent-soft" : "border-line-strong bg-surface",
              )}
            >
              <span className="block text-sm font-medium">{on ? "Выбрано · " : ""}{item.title}</span>
              <span className="mt-1 block text-xs text-muted">{item.text}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

export function TransferEditor({
  riskId,
  rows,
  parties,
  contracts,
  canCreateParty,
  canCreateContract,
  onChanged,
  focusId = "",
}: {
  riskId: string;
  rows: TransferRow[];
  parties: PartyOption[];
  contracts: ContractOption[];
  canCreateParty?: boolean;
  canCreateContract?: boolean;
  onChanged: () => Promise<void>;
  focusId?: string;
}) {
  const [kind, setKind] = useState<string>(TRANSFER_KINDS[0]);
  const [counterpartyId, setCounterpartyId] = useState("");
  const [counterparty, setCounterparty] = useState("");
  const [contractId, setContractId] = useState("");
  const [contract, setContract] = useState("");
  const [description, setDescription] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [pyrusTaskId, setPyrusTaskId] = useState("");
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!focusId) return;
    document.getElementById(`transfer-${focusId}`)?.scrollIntoView({ block: "center" });
  }, [focusId, rows.length]);

  async function add() {
    setBusy(true);
    try {
      await saveTransfer({ data: { riskId, kind, counterparty, counterpartyId, contract, contractId, description, dueOn, pyrusTaskId } });
      setCounterpartyId("");
      setCounterparty("");
      setContractId("");
      setContract("");
      setDescription("");
      setDueOn("");
      setPyrusTaskId("");
      await onChanged();
      toast.success("Передача записана в реестр");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">Запись о передаче связывает риск с договором. Карточка внешнего исполнителя или облачного решения этого не делает.</p>
      <ul className="grid gap-2 text-sm">
        {rows.map((row) => (
          <li key={row.id} id={`transfer-${row.id}`} className={`flex items-start justify-between gap-2 border-t border-line pt-2 ${focusId === row.id ? "bg-accent-soft" : ""}`}>
            <span>
              <span className="font-medium">{row.kind}</span>
              <span className="block text-muted">
                {row.counterparty} · {row.contract}
                {row.counterpartyId ? "" : " · контрагент не сопоставлен"}
                {row.contractId ? "" : " · договор не сопоставлен"}
                {row.dueOn ? ` · срок ${row.dueOn}` : ""}
                {row.pyrusTaskId ? ` · Pyrus ${row.pyrusTaskId}` : ""}
              </span>
              <span className="block">{row.description}</span>
            </span>
            <button
              type="button"
              className="text-muted hover:text-danger"
              onClick={async () => {
                await removeTransfer({ data: row.id });
                await onChanged();
              }}
            >
              Удалить запись
            </button>
          </li>
        ))}
        {rows.length === 0 ? <li className="text-sm text-muted">Записей о передаче ещё нет.</li> : null}
      </ul>
      <SelectInput aria-label="Вид передачи" value={kind} onChange={(event) => setKind(event.target.value)}>
        {TRANSFER_KINDS.map((item) => (
          <option key={item}>{item}</option>
        ))}
      </SelectInput>
      <CounterpartyPicker
        partyId={counterpartyId}
        name={counterparty}
        parties={parties}
        canCreate={canCreateParty}
        onChange={(next) => {
          if (next.id !== counterpartyId) {
            setContractId("");
            if (next.id) setContract("");
          }
          setCounterpartyId(next.id);
          setCounterparty(next.id ? next.name : counterparty);
        }}
      />
      <ContractPicker
        contractId={contractId}
        number={contract}
        counterpartyId={counterpartyId}
        contracts={contracts}
        canCreate={canCreateContract}
        onChange={(next) => {
          setContractId(next.id);
          setContract(next.id ? next.number : contract);
        }}
      />
      <Field label="Описание" hint="Что именно передано и на каких условиях">
        <TextArea value={description} onChange={(event) => setDescription(event.target.value)} />
      </Field>
      <Field label="Срок по договору" hint="Необязательно. Напоминание о сроке появится в разделе «Инциденты».">
        <TextInput type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} />
      </Field>
      <Field label="Номер задачи в Pyrus" hint="Укажите номер существующей задачи. Автоматическое создание задач не подключено.">
        <TextInput value={pyrusTaskId} onChange={(event) => setPyrusTaskId(event.target.value)} />
      </Field>
      <Button variant="secondary" disabled={busy} onClick={add}>
        {busy ? "Записываем…" : "Добавить передачу"}
      </Button>
    </div>
  );
}

const emptyRejected = (): RejectedOption => ({ option: "", reason: "" });

export function AcceptancePanel({
  riskId,
  seed,
  acceptance,
  acts,
  onChanged,
}: {
  riskId: string;
  seed: {
    owner: string;
    category: string;
    source: string;
    reviewOn: string;
    affected: string;
    controls: string;
  };
  acceptance: AcceptanceForm | null;
  acts: AcceptanceAct[];
  onChanged: () => Promise<void>;
}) {
  const [form, setForm] = useState({
    compiledOn: "",
    identifiedOn: "",
    initiator: "",
    owner: "",
    category: "",
    affected: "",
    source: "",
    existingControls: "",
    probability: 0,
    impact: 0,
    justification: "",
    reviewOn: "",
    rejected: [emptyRejected()] as RejectedOption[],
  });
  const [people, setPeople] = useState<Record<string, string>>({});
  const [extraName, setExtraName] = useState("");
  const [extraRole, setExtraRole] = useState<"approver" | "reader">("approver");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setForm({
      compiledOn: acceptance?.compiledOn || new Date().toISOString().slice(0, 10),
      identifiedOn: acceptance?.identifiedOn || "",
      initiator: acceptance?.initiator || "",
      owner: acceptance?.owner || seed.owner,
      category: acceptance?.category || seed.category,
      affected: acceptance?.affected || seed.affected,
      source: acceptance?.source || seed.source,
      existingControls: acceptance?.existingControls || seed.controls,
      probability: acceptance?.probability || 0,
      impact: acceptance?.impact || 0,
      justification: acceptance?.justification || "",
      reviewOn: acceptance?.reviewOn || seed.reviewOn,
      rejected: acceptance?.rejected.length ? acceptance.rejected : [emptyRejected()],
    });
  }, [acceptance, seed.owner, seed.category, seed.source, seed.reviewOn, seed.affected, seed.controls]);

  const score = riskScore(form.probability, form.impact);
  const level = scoreLevel(score);

  function patch(partial: Partial<typeof form>) {
    setForm((current) => ({ ...current, ...partial }));
  }

  async function save() {
    setBusy(true);
    try {
      await saveAcceptance({
        data: {
          riskId,
          ...form,
          rejected: form.rejected.filter((row) => row.option.trim() || row.reason.trim()),
        },
      });
      await onChanged();
      toast.success("Форма согласования сохранена");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  async function sign(role: string, action: string, person: string) {
    try {
      await recordAcceptanceAct({ data: { riskId, role, action, person } });
      await onChanged();
      toast.success("Действие зафиксировано");
    } catch (error) {
      toast.error(messageOf(error));
    }
  }

  return (
    <div className="grid gap-4">
      <p className="text-sm text-muted">
        Укажите оценку после мер и рассмотренные варианты. Форму можно сохранить до завершения заполнения. Подтверждения участников фиксируются отдельно.
      </p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Дата составления"><TextInput type="date" value={form.compiledOn} onChange={(event) => patch({ compiledOn: event.target.value })} /></Field>
        <Field label="Дата выявления"><TextInput type="date" value={form.identifiedOn} onChange={(event) => patch({ identifiedOn: event.target.value })} /></Field>
        <Field label="Инициатор"><TextInput value={form.initiator} onChange={(event) => patch({ initiator: event.target.value })} /></Field>
        <Field label="Владелец риска"><TextInput value={form.owner} onChange={(event) => patch({ owner: event.target.value })} /></Field>
        <Field label="Категория"><TextInput value={form.category} onChange={(event) => patch({ category: event.target.value })} /></Field>
        <Field label="Источник выявления"><TextInput value={form.source} onChange={(event) => patch({ source: event.target.value })} /></Field>
      </div>
      <Field label="Затрагиваемые системы и процессы"><TextArea value={form.affected} onChange={(event) => patch({ affected: event.target.value })} /></Field>
      <Field label="Контрольные мероприятия, которые уже применяются" hint="Укажите действующие контроли, влияющие на риск."><TextArea value={form.existingControls} onChange={(event) => patch({ existingControls: event.target.value })} /></Field>
      <Scale
        title="Вероятность реализации"
        value={form.probability}
        items={PROBABILITY}
        onChange={(probability) => patch({ probability })}
      />
      <Scale title="Уровень воздействия" value={form.impact} items={IMPACT} onChange={(impact) => patch({ impact })} />
      <p className="text-sm">
        Расчётный балл: <span className="font-medium">{score || "—"}</span>
        {level ? ` · ${level} (${band(level)})` : " · отметьте оба критерия"}
      </p>
      <div className="grid gap-2">
        <p className="text-sm font-medium">Варианты, которые рассмотрели и отклонили</p>
        {form.rejected.map((row, index) => (
          <div key={index} className="grid gap-2 sm:grid-cols-2">
            <TextInput
              placeholder="Вариант"
              value={row.option}
              onChange={(event) => {
                const rejected = form.rejected.slice();
                rejected[index] = { ...row, option: event.target.value };
                patch({ rejected });
              }}
            />
            <TextInput
              placeholder="Почему отклонили"
              value={row.reason}
              onChange={(event) => {
                const rejected = form.rejected.slice();
                rejected[index] = { ...row, reason: event.target.value };
                patch({ rejected });
              }}
            />
          </div>
        ))}
        <Button variant="ghost" onClick={() => patch({ rejected: [...form.rejected, emptyRejected()] })}>
          Ещё вариант
        </Button>
      </div>
      <Field label="Обоснование принятия риска"><TextArea value={form.justification} onChange={(event) => patch({ justification: event.target.value })} /></Field>
      <Field label="Планируемый срок пересмотра"><TextInput type="date" value={form.reviewOn} onChange={(event) => patch({ reviewOn: event.target.value })} /></Field>
      <Button onClick={save} disabled={busy}>{busy ? "Сохраняем…" : "Сохранить форму согласования"}</Button>
      <div className="grid gap-3 border-t border-line pt-3">
        <h3 className="text-lg">Фиксация действий</h3>
        <p className="text-sm text-muted">Подтверждение сохраняет вашу учётную запись, имя и время действия. Последующее редактирование формы не изменяет эту запись.</p>
        {SIGN_ROLES.map((item) => (
          <div key={item.role} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <Field label={`${item.label} · ${item.hint}`}>
              <TextInput value={people[item.role] ?? ""} onChange={(event) => setPeople({ ...people, [item.role]: event.target.value })} />
            </Field>
            <Button variant="secondary" onClick={() => sign(item.role, item.action, people[item.role] ?? "")}>
              Зафиксировать: {item.action}
            </Button>
          </div>
        ))}
        <div className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] sm:items-end">
          <Field label="Дополнительно">
            <TextInput placeholder="Имя" value={extraName} onChange={(event) => setExtraName(event.target.value)} />
          </Field>
          <SelectInput value={extraRole} onChange={(event) => setExtraRole(event.target.value as "approver" | "reader")}>
            <option value="approver">Согласующий — утверждаю</option>
            <option value="reader">Ознакомление</option>
          </SelectInput>
          <Button
            variant="secondary"
            onClick={async () => {
              await sign(extraRole, extraRole === "approver" ? "утверждаю" : "ознакомлен", extraName);
              setExtraName("");
            }}
          >
            Добавить
          </Button>
        </div>
        <ul className="grid gap-2 text-sm">
          {acts.map((act) => (
            <li key={act.id} className="border-t border-line pt-2">
              <span className="font-medium">{act.actorLabel}</span>
              <span className="text-muted"> · {formatWhen(act.createdAt)} · {act.action}</span>
              <span className="block">{act.person}</span>
            </li>
          ))}
          {acts.length === 0 ? <li className="text-muted">Подписей ещё нет.</li> : null}
        </ul>
      </div>
    </div>
  );
}

function band(level: string): string {
  if (level === "Низкий") return "1–4";
  if (level === "Средний") return "5–9";
  if (level === "Высокий") return "10–16";
  return "17–25";
}

function Scale({
  title,
  value,
  items,
  onChange,
}: {
  title: string;
  value: number;
  items: readonly { n: number; label: string }[];
  onChange: (n: number) => void;
}) {
  return (
    <div className="grid gap-2">
      <p className="text-sm font-medium">{title}</p>
      <div className="flex flex-wrap gap-2">
        {items.map((item) => (
          <button
            key={item.n}
            type="button"
            onClick={() => onChange(item.n)}
            className={cn(
              "h-11 rounded-sm border px-3 text-sm",
              value === item.n ? "border-accent bg-accent text-accent-fg" : "border-line-strong bg-surface",
            )}
          >
            {item.n} · {item.label}
          </button>
        ))}
      </div>
    </div>
  );
}

