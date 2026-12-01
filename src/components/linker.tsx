import { useContext, useEffect, useState, type ReactNode } from "react";
import { Link } from "@tanstack/react-router";
import { ModalStepButton, TextInput, Button, Modal } from "@/components/ui";
import { CardStep } from "@/components/card-navigation";
import { nameHints } from "@/lib/registry/related-card";
import { cn } from "@/lib/cn";

const KEY = "riskbase.linkvis";

export type LinkVisibility = { what: boolean; mine: boolean; total: boolean };

export function useLinkVisibility() {
  const [vis, setVis] = useState<LinkVisibility>({ what: true, mine: true, total: true });
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Partial<LinkVisibility>;
      setVis({
        what: parsed.what !== false,
        mine: parsed.mine !== false,
        total: parsed.total !== false,
      });
    } catch {
      /* ignore broken local value */
    }
  }, []);
  function toggle(key: keyof LinkVisibility) {
    setVis((current) => {
      const next = { ...current, [key]: !current[key] };
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }
  return { vis, toggle };
}

export function LinkVisibilityBar({ vis, toggle }: { vis: LinkVisibility; toggle: (key: keyof LinkVisibility) => void }) {
  const items: { key: keyof LinkVisibility; label: string }[] = [
    { key: "what", label: "Подсказка, что можно связать" },
    { key: "mine", label: "Счётчик моих связей" },
    { key: "total", label: "Счётчик всех связей" },
  ];
  return (
    <details className="rounded-sm border border-line bg-surface px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">Настроить отображение</summary>
      <div className="mt-2 grid gap-2">
        {items.map((item) => (
          <label key={item.key} className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={vis[item.key]} onChange={() => toggle(item.key)} />
            <span>{item.label}: {vis[item.key] ? "показано" : "скрыто"}</span>
          </label>
        ))}
        <p className="text-xs text-muted">Это только вид карточки. Связи в реестре не меняются.</p>
      </div>
    </details>
  );
}

export function LinkSection({
  title,
  can,
  total,
  mine,
  vis,
  active,
  children,
}: {
  title: string;
  can: string;
  total: number;
  mine: number;
  vis: LinkVisibility;
  active?: boolean;
  children: ReactNode;
}) {
  const bits = [vis.total ? `всего ${total}` : "", vis.mine ? `мои ${mine}` : ""].filter(Boolean);
  return (
    <section className={cn("grid gap-3 rounded-sm border border-line bg-surface p-4", active && "border-accent")}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 className="text-xl">{title}</h2>
        {bits.length > 0 ? <p className="text-xs text-muted">{bits.join(" · ")}</p> : null}
      </div>
      <p className="text-xs text-muted">«Отвязать» снимает только связь. Запись объекта остаётся в реестре.</p>
      {vis.what ? <p className="text-sm text-muted">{can}</p> : null}
      {children}
    </section>
  );
}

type PickerProps = {
  options: { id: string; name: string; hint?: string }[];
  placeholder: string;
  noun: string;
  onPick: (id: string) => void;
  onCreate: (name: string) => void;
  disabled?: boolean;
};

export function PickOrCreate(props: PickerProps) {
  return (
    <ModalStepButton title={props.placeholder} disabled={props.disabled}>
      {(close) => <Picker {...props} close={close} />}
    </ModalStepButton>
  );
}

function Picker({ options, placeholder, noun, onPick, onCreate, close }: PickerProps & { close: () => void }) {
  const [query, setQuery] = useState("");
  const search = query.trim().toLowerCase();
  const words = search.split(/\s+/).filter(Boolean);
  const filtered = options.filter((item) => words.every((word) => `${item.id} ${item.name} ${item.hint ?? ""}`.toLowerCase().includes(word)));
  const shown = filtered.slice(0, 8);
  const exact = options.some((item) => item.name.trim().toLowerCase() === search);

  return (
    <div className="grid gap-2">
      <TextInput aria-label={placeholder} value={query} placeholder="Код или название" onChange={(event) => setQuery(event.target.value)} />
      <ul className="grid max-h-64 overflow-auto rounded-sm border border-line">
        {shown.map((item) => (
          <li key={item.id}>
            <button type="button" className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm hover:bg-accent-soft"
              onClick={() => { onPick(item.id); close(); }}>
              Связать существующий: {item.id} · {item.hint || item.name}
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="px-3 py-2 text-sm text-muted">Ничего не найдено</li> : null}
        {filtered.length > shown.length ? <li className="px-3 py-2 text-xs text-muted">Ещё {filtered.length - shown.length}. Уточните запрос.</li> : null}
        {search && !exact ? (
          <li>
            <button type="button" className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm font-medium hover:bg-accent-soft"
              onClick={() => { onCreate(query.trim()); close(); }}>
              Создать новый: {noun} «{query.trim()}»
            </button>
          </li>
        ) : null}
      </ul>
    </div>
  );
}

export function LinkExisting({
  options, placeholder, onPick, disabled,
}: {
  options: { id: string; name: string; hint?: string }[];
  placeholder: string;
  onPick: (id: string) => void;
  disabled?: boolean;
}) {
  return (
    <ModalStepButton title={placeholder} disabled={disabled}>
      {(close) => (
        <ExistingList options={options} placeholder={placeholder} onPick={(id) => { onPick(id); close(); }} />
      )}
    </ModalStepButton>
  );
}

function ExistingList({
  options, placeholder, onPick,
}: {
  options: { id: string; name: string; hint?: string }[];
  placeholder: string;
  onPick: (id: string) => void;
}) {
  const [query, setQuery] = useState("");
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  const filtered = options.filter((item) => words.every((word) => `${item.id} ${item.name} ${item.hint ?? ""}`.toLowerCase().includes(word)));
  const shown = filtered.slice(0, 8);
  return (
    <div className="grid gap-2">
      <TextInput aria-label={placeholder} value={query} placeholder="Код или название" onChange={(event) => setQuery(event.target.value)} />
      <ul className="grid max-h-64 overflow-auto rounded-sm border border-line">
        {shown.map((item) => (
          <li key={item.id}>
            <button type="button" className="flex min-h-11 w-full items-center px-3 py-2 text-left text-sm hover:bg-accent-soft" onClick={() => onPick(item.id)}>
              Привязать существующий: {item.id} · {item.hint || item.name}
            </button>
          </li>
        ))}
        {shown.length === 0 ? <li className="px-3 py-2 text-sm text-muted">Ничего не найдено</li> : null}
      </ul>
    </div>
  );
}

export function CreateNamed({
  noun, options, disabled, onOpen,
}: {
  noun: string;
  options: { id: string; name: string }[];
  disabled?: boolean;
  onOpen: (name: string) => void;
}) {
  const openStep = useContext(CardStep);
  const [open, setOpen] = useState(false);
  const body = (close: () => void) => <NameStep noun={noun} options={options} onOpen={(name) => { onOpen(name); close(); }} />;
  return (
    <>
      <Button variant="secondary" className="w-fit whitespace-normal" disabled={disabled} onClick={() => {
        if (openStep) openStep(`Новый ${noun}`, body);
        else setOpen(true);
      }}>Создать новый</Button>
      {open ? <Modal open title={`Новый ${noun}`} onClose={() => setOpen(false)}>{body(() => setOpen(false))}</Modal> : null}
    </>
  );
}

function NameStep({
  noun, options, onOpen,
}: {
  noun: string;
  options: { id: string; name: string }[];
  onOpen: (name: string) => void;
}) {
  const [name, setName] = useState("");
  const hints = nameHints(name, options);
  return (
    <div className="grid gap-3">
      <TextInput aria-label={`Название: ${noun}`} value={name} placeholder="Название" onChange={(event) => setName(event.target.value)} />
      {hints.length > 0 ? (
        <div className="grid gap-1 text-sm">
          <p className="text-muted">Проверьте существующие записи. Совпадение названия новую запись не объединяет.</p>
          {hints.map((item) => <p key={item.id}>{item.id} · {item.name}</p>)}
        </div>
      ) : null}
      <Button disabled={!name.trim()} onClick={() => onOpen(name.trim())}>Открыть карточку</Button>
    </div>
  );
}

export function RelatedRecordLink({
  kind, id, focus, className, children,
}: {
  kind: "risk" | "process" | "control" | "kri" | "it" | "os" | "incident";
  id: string;
  focus?: string;
  className?: string;
  children: ReactNode;
}) {
  const classNames = cn("underline-offset-2 hover:underline", className);
  if (kind === "risk") return <Link data-card-navigation="related" to="/risks/$id" params={{ id }} className={classNames}>{children}</Link>;
  if (kind === "process") return <Link data-card-navigation="related" to="/processes/$id" params={{ id }} search={{ sub: focus ?? "" }} className={classNames}>{children}</Link>;
  if (kind === "control") return <Link data-card-navigation="related" to="/controls/$id" params={{ id }} className={classNames}>{children}</Link>;
  if (kind === "kri") return <Link data-card-navigation="related" to="/kri" search={{ card: id }} className={classNames}>{children}</Link>;
  if (kind === "incident") return <Link data-card-navigation="related" to="/incidents" search={{ card: id }} className={classNames}>{children}</Link>;
  return <Link data-card-navigation="related" to="/assets" search={{ card: `${kind}:${id}` }} className={classNames}>{children}</Link>;
}
