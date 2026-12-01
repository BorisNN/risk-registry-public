import * as Dialog from "@radix-ui/react-dialog";
import { Suspense, useContext, useEffect, useId, useLayoutEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Link } from "@tanstack/react-router";
import { CardActionSlot, CardContent, CardDirtyScope, CardFrame, CardStep, InlineCardForm, OpenRelated, canLeaveCards, cardRegistry, clickedInternalLink, linkedCard, type CardTarget } from "./card-navigation";
import { confirmDiscard, savingCards } from "./card-draft";
import { existingStep } from "@/lib/registry/related-card";
import { cn } from "@/lib/cn";

export const fieldClass =
  "h-11 w-full rounded-sm border border-line-strong bg-surface px-3 text-sm text-ink outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-faint focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20";

export const areaClass =
  "min-h-24 w-full rounded-sm border border-line-strong bg-surface px-3 py-2 text-sm text-ink outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-faint focus-visible:border-accent focus-visible:ring-2 focus-visible:ring-accent/20";

export function Button({
  variant = "primary",
  className,
  type = "button",
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "ghost" | "danger";
}) {
  const styles = {
    primary: "bg-accent text-accent-fg hover:bg-accent/90",
    secondary: "border border-line-strong bg-surface hover:bg-accent-soft",
    ghost: "hover:bg-accent-soft",
    danger: "border border-danger/30 bg-danger-soft text-danger hover:bg-danger-soft/80",
  }[variant];
  return (
    <button
      type={type}
      {...props}
      className={cn(
        "inline-flex h-11 items-center justify-center gap-2 rounded-sm px-4 text-sm font-medium transition-colors duration-150 disabled:cursor-not-allowed disabled:opacity-50",
        styles,
        className,
      )}
    />
  );
}

export function RequiredNote({ text }: { text?: string }) {
  return (
    <p className="rounded-sm border border-line bg-accent-soft px-3 py-2 text-sm">
      {text ?? (
        <>
          Обязательно только <span className="font-medium">название</span>. Остальные поля можно оставить пустыми и заполнить позже.
        </>
      )}
    </p>
  );
}

export function Field({
  label,
  children,
  hint,
}: {
  label: string;
  children: ReactNode;
  hint?: string;
}) {
  return (
    <label className="grid gap-1.5 text-sm">
      <span className="font-medium">{label}</span>
      {children}
      {hint ? <span className="text-xs text-muted">{hint}</span> : null}
    </label>
  );
}

export function TextInput(props: React.InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cn(fieldClass, props.className)} />;
}

export function TextArea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cn(areaClass, props.className)} />;
}

export function SelectInput(props: React.SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cn(fieldClass, props.className)} />;
}

export function CardActions({ children }: { children: ReactNode }) {
  const slot = useContext(CardActionSlot);
  if (slot === undefined) return <>{children}</>;
  return slot ? createPortal(children, slot) : null;
}

export function ModalStepButton({
  title, children, disabled,
}: {
  title: string;
  children: (close: () => void) => ReactNode;
  disabled?: boolean;
}) {
  const openStep = useContext(CardStep);
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button variant="secondary" className="w-fit whitespace-normal" disabled={disabled} onClick={() => {
        if (openStep) openStep(title, children);
        else setOpen(true);
      }}>{title}</Button>
      {open ? <Modal open title={title} onClose={() => setOpen(false)}>{children(() => setOpen(false))}</Modal> : null}
    </>
  );
}

type ModalProps = {
  open: boolean;
  onClose: () => void;
  title: string;
  children?: ReactNode;
  wide?: boolean;
  card?: CardTarget;
  inlineCard?: boolean;
};

type ModalStep = {
  key: number;
  title: string;
  card?: CardTarget;
  content?: (close: () => void) => ReactNode;
  trigger?: HTMLElement | null;
  dirty: Set<symbol>;
};

export function Modal(props: ModalProps) {
  const inline = useContext(InlineCardForm);
  if (!props.open) return null;
  if (inline && props.inlineCard) return <>{props.children}</>;
  return <OpenModal {...props} />;
}

function OpenModal({ onClose, title, children, wide = false, card }: ModalProps) {
  const [steps, setSteps] = useState<ModalStep[]>(() => [{ key: 0, title, card, dirty: new Set() }]);
  const current = steps[steps.length - 1]!;
  const [actionSlot, setActionSlot] = useState<HTMLDivElement | null>(null);
  const serial = useRef(0);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const currentBody = useRef<HTMLDivElement>(null);
  const scrollPositions = useRef(new Map<number, number>());
  const restoreFocus = useRef<HTMLElement | null>(null);
  const openedFrom = useRef(typeof document !== "undefined" && document.activeElement instanceof HTMLElement ? document.activeElement : null);

  useLayoutEffect(() => {
    if (current.key === 0 && !scrollPositions.current.has(current.key)) return;
    if (currentBody.current) currentBody.current.scrollTop = scrollPositions.current.get(current.key) ?? 0;
    (restoreFocus.current ?? titleRef.current)?.focus({ preventScroll: true });
    restoreFocus.current = null;
  }, [current.key]);

  function dismiss() {
    if (savingCards.size) return;
    if (!confirmDiscard(current.dirty.size > 0)) return;
    if (steps.length === 1) {
      onClose();
    } else {
      restoreFocus.current = current.trigger ?? null;
      scrollPositions.current.delete(current.key);
      setSteps(steps.slice(0, -1));
    }
  }

  function push(step: Pick<ModalStep, "title" | "card" | "content">) {
    scrollPositions.current.set(current.key, currentBody.current?.scrollTop ?? 0);
    setSteps((stack) => [...stack, {
      ...step,
      key: ++serial.current,
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      dirty: new Set(),
    }]);
  }

  function openTarget(target: CardTarget) {
    const idx = existingStep(steps.map((step) => ({
      kind: step.card?.kind ?? "",
      id: step.card?.id,
      draftKey: step.card?.draftKey,
    })), target);
    if (idx >= 0) {
      if (idx === steps.length - 1) return;
      restoreFocus.current = steps[idx]?.trigger ?? null;
      setSteps(steps.slice(0, idx + 1));
      return;
    }
    push({ title: cardRegistry[target.kind].title, card: target });
  }

  function follow(event: MouseEvent<HTMLDivElement>) {
    const target = linkedCard(event);
    if (!target) {
      const url = clickedInternalLink(event)?.url;
      if (url && (url.pathname !== window.location.pathname || url.search !== window.location.search) && !canLeaveCards()) {
        event.preventDefault();
      }
      return;
    }
    event.preventDefault();
    openTarget(target);
  }

  const registry = current.card && cardRegistry[current.card.kind];
  return (
    <Dialog.Root open onOpenChange={(next) => !next && dismiss()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-40 bg-ink/40" />
        <Dialog.Content
          onClickCapture={follow}
          onOpenAutoFocus={(event) => { if (card) { event.preventDefault(); titleRef.current?.focus(); } }}
          onCloseAutoFocus={(event) => { event.preventDefault(); openedFrom.current?.focus({ preventScroll: true }); }}
          aria-describedby={undefined}
          className={cn(
            "fixed top-1/2 left-1/2 z-50 flex max-h-[calc(100dvh-2rem)] -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-2xl border border-line bg-surface",
            wide || card || steps.length > 1 ? "w-[min(960px,calc(100%-2rem))]" : "w-[min(640px,calc(100%-2rem))]",
          )}
        >
          <header className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-6">
            <div className="min-w-0">
              <Dialog.Title ref={titleRef} tabIndex={-1} className="text-xl outline-none">{current.key === 0 ? title : current.title}</Dialog.Title>
            </div>
            <Button variant="secondary" onClick={dismiss}>{steps.length > 1 ? "Назад" : "Закрыть"}</Button>
          </header>
          {steps.map((step) => (
            <div key={step.key} ref={step === current ? currentBody : undefined}
              className="min-h-0 overflow-y-auto overscroll-contain p-4 sm:p-6" hidden={step !== current}>
              <CardDirtyScope.Provider value={step.dirty}>
                <CardFrame.Provider value={dismiss}>
                  <CardStep.Provider value={(stepTitle, content) => push({ title: stepTitle, content })}>
                    <OpenRelated.Provider value={openTarget}>
                    <CardActionSlot.Provider value={step === current ? actionSlot : null}>
                    {step.card ? <Suspense fallback={<PageSkeleton />}><CardContent target={step.card} /></Suspense> :
                      step.content ? step.content(dismiss) : children}
                    </CardActionSlot.Provider>
                    </OpenRelated.Provider>
                  </CardStep.Provider>
                </CardFrame.Provider>
              </CardDirtyScope.Provider>
            </div>
          ))}
          <div ref={setActionSlot} className="shrink-0 border-t border-line px-4 py-3 empty:hidden sm:px-6" />
          {registry ? (
            <footer className="shrink-0 border-t border-line px-4 py-3 text-sm sm:px-6">
              <Link to={registry.path} data-card-navigation="page" className="underline underline-offset-2"
                onClick={(event) => { if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
                  if (!canLeaveCards()) event.preventDefault();
                  else onClose(); }}>
                Перейти в раздел «{registry.label}»
              </Link>
            </footer>
          ) : null}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

export function LevelBadge({ level }: { level: string }) {
  const tone =
    level === "Высокий"
      ? "bg-danger-soft text-danger"
      : level === "Средний"
        ? "bg-warn-soft text-warn"
        : level === "Низкий"
          ? "bg-ok-soft text-ok"
          : "bg-line text-muted";
  return (
    <span className={cn("inline-flex items-center rounded-full px-2.5 py-1 text-xs font-medium", tone)}>
      {level || "—"}
    </span>
  );
}

export function StatusBadge({ status }: { status: string }) {
  return (
    <span className="inline-flex items-center rounded-full bg-accent-soft px-2.5 py-1 text-xs font-medium text-accent">
      {status || "—"}
    </span>
  );
}

export function PageHeader({
  kicker,
  title,
  lede,
  actions,
}: {
  kicker?: string;
  title: string;
  lede?: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
      <div className="max-w-2xl">
        {kicker ? <p className="text-sm font-medium text-muted">{kicker}</p> : null}
        <h1 className="mt-1 text-3xl">{title}</h1>
        {lede ? <p className="mt-2 text-sm text-muted">{lede}</p> : null}
      </div>
      {actions ? <div className="flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function TabBar({
  tabs,
  value,
  onChange,
}: {
  tabs: readonly string[];
  value: string;
  onChange: (tab: string) => void;
}) {
  return (
    <div className="flex gap-2 overflow-x-auto">
      {tabs.map((tab) => (
        <button
          key={tab}
          type="button"
          onClick={() => onChange(tab)}
          className={cn(
            "h-11 shrink-0 rounded-sm px-3 text-sm",
            tab === value ? "bg-accent text-accent-fg" : "bg-surface text-muted",
          )}
        >
          {tab}
        </button>
      ))}
    </div>
  );
}

export function Panel({ children, className }: { children: ReactNode; className?: string }) {
  return <section className={cn("rounded-xl border border-line bg-surface p-4", className)}>{children}</section>;
}

export const recordLinkClass = "font-medium underline decoration-current underline-offset-2";

export function DiscloseButton({ open, label, onClick }: { open: boolean; label: string; onClick: () => void }) {
  return (
    <button type="button" aria-expanded={open} aria-label={open ? `Свернуть: ${label}` : `Раскрыть: ${label}`} className="inline-flex h-11 w-11 items-center justify-center rounded-sm text-muted hover:bg-accent-soft" onClick={onClick}>
      {open ? "▾" : "▸"}
    </button>
  );
}

export function TableWrap({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-line bg-surface">
      <table className="w-full min-w-[720px] border-collapse text-left text-sm">{children}</table>
    </div>
  );
}

export function Th({ children, className }: { children?: ReactNode; className?: string }) {
  return <th className={cn("px-3 py-3 font-medium text-muted", className)}>{children}</th>;
}

export function Td({ children, className, colSpan }: { children?: ReactNode; className?: string; colSpan?: number }) {
  return <td colSpan={colSpan} className={cn("border-t border-line px-3 py-3 align-top", className)}>{children}</td>;
}

export function EmptyState({ title, body, action }: { title: string; body: string; action?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line-strong bg-surface px-6 py-12 text-center">
      <h2 className="text-2xl">{title}</h2>
      <p className="mx-auto mt-2 max-w-md text-sm text-muted">{body}</p>
      {action ? <div className="mt-5 flex justify-center">{action}</div> : null}
    </div>
  );
}

export function PageSkeleton() {
  return (
    <div className="grid gap-3" aria-hidden="true">
      <div className="h-8 w-48 animate-pulse rounded-sm bg-line" />
      <div className="h-24 animate-pulse rounded-xl bg-line" />
      <div className="h-48 animate-pulse rounded-xl bg-line" />
    </div>
  );
}

export function ErrorNote({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <Panel>
      <p className="text-sm text-danger">{message}</p>
      {onRetry ? (
        <Button variant="secondary" className="mt-3" onClick={onRetry}>
          Повторить
        </Button>
      ) : null}
    </Panel>
  );
}

export function DictInput({
  label,
  value,
  onChange,
  options,
  placeholder,
  hint,
  disabled,
  optional = false,
  loading = false,
  error = "",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: string[];
  placeholder?: string;
  hint?: string;
  disabled?: boolean;
  optional?: boolean;
  loading?: boolean;
  error?: string;
}) {
  const listId = useId();
  const boxRef = useRef<HTMLDivElement>(null);
  const menuRef = useRef<HTMLUListElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [box, setBox] = useState({ top: 0, left: 0, width: 0 });
  const needle = query.trim().toLowerCase();
  const shown = needle ? options.filter((option) => option.toLowerCase().includes(needle)) : options;

  useLayoutEffect(() => {
    if (!open || !boxRef.current) return;
    function place() {
      const rect = boxRef.current?.getBoundingClientRect();
      if (!rect) return;
      setBox({ top: rect.bottom + 4, left: rect.left, width: rect.width });
    }
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open, shown.length, query]);

  useEffect(() => {
    if (!open) return;
    document.getElementById(`${listId}-${active}`)?.scrollIntoView({ block: "nearest" });
  }, [open, active, listId, shown.length]);

  useEffect(() => {
    if (!open) return;
    function onPointer(event: PointerEvent) {
      const target = event.target as Node;
      if (boxRef.current?.contains(target) || menuRef.current?.contains(target)) return;
      setOpen(false);
      setQuery("");
    }
    document.addEventListener("pointerdown", onPointer);
    return () => document.removeEventListener("pointerdown", onPointer);
  }, [open]);

  function openList() {
    if (disabled) return;
    setQuery("");
    const index = options.findIndex((option) => option === value);
    setActive(index >= 0 ? index : 0);
    setOpen(true);
  }

  function closeList() {
    setOpen(false);
    setQuery("");
  }

  function choose(option: string) {
    onChange(option);
    setQuery("");
    setOpen(false);
  }

  function clear() {
    onChange("");
    setQuery("");
    setOpen(false);
  }

  return (
    <Field label={label} hint={hint}>
      <div ref={boxRef} className="relative">
        <input
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={open && shown[active] ? `${listId}-${active}` : undefined}
          value={open ? query : value}
          placeholder={open ? (value ? `Сейчас: ${value}` : placeholder) : placeholder}
          disabled={disabled}
          onFocus={openList}
          onChange={(event) => {
            if (disabled) return;
            setQuery(event.target.value);
            setActive(0);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              if (!open) openList();
              else if (shown.length) setActive((index) => Math.min(shown.length - 1, index + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) openList();
              else setActive((index) => Math.max(0, index - 1));
            } else if (event.key === "Enter" && open) {
              event.preventDefault();
              const option = shown[active];
              if (option) choose(option);
            } else if (event.key === "Escape") {
              event.preventDefault();
              closeList();
            } else if (event.key === "Tab") {
              closeList();
            }
          }}
          className={cn(fieldClass, optional && value ? "pr-20" : "pr-11")}
        />
        <div className="absolute top-0 right-0 flex h-11">
          {optional && value ? (
            <button
              type="button"
              aria-label="Очистить"
              disabled={disabled}
              className="flex h-11 w-9 items-center justify-center text-muted"
              onMouseDown={(event) => event.preventDefault()}
              onClick={clear}
            >
              ×
            </button>
          ) : null}
          <button
            type="button"
            aria-label={open ? "Скрыть список" : "Показать все варианты"}
            disabled={disabled}
            className="flex h-11 w-11 items-center justify-center text-muted"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => { if (open) closeList(); else openList(); }}
          >
            ▾
          </button>
        </div>
      </div>
      {open && !disabled ? createPortal(
        <ul
          ref={menuRef}
          id={listId}
          role="listbox"
          style={{ top: box.top, left: box.left, width: box.width }}
          className="fixed z-[70] grid max-h-60 overflow-auto rounded-sm border border-line-strong bg-surface py-1 shadow-lg"
        >
          {value ? <li className="px-3 py-1 text-xs text-muted">Сохранено: {value}. Закрытие без выбора его не меняет.</li> : null}
          {query ? (
            <li>
              <button type="button" className="flex min-h-11 w-full items-center px-3 text-left text-sm text-muted" onMouseDown={(event) => event.preventDefault()} onClick={() => { setQuery(""); setActive(0); }}>
                Показать все варианты
              </button>
            </li>
          ) : null}
          {loading ? <li className="px-3 py-2 text-sm text-muted">Загружаем варианты…</li> : null}
          {error ? <li className="px-3 py-2 text-sm text-danger">{error}</li> : null}
          {!loading && !error ? shown.map((option, index) => (
            <li key={`${option}-${index}`} id={`${listId}-${index}`} role="option" aria-selected={option === value}>
              <button
                type="button"
                className={cn("flex min-h-11 w-full items-center px-3 text-left text-sm hover:bg-accent-soft", index === active && "bg-accent-soft", option === value && "font-medium")}
                onMouseDown={(event) => event.preventDefault()}
                onMouseEnter={() => setActive(index)}
                onClick={() => choose(option)}
              >
                {option}{option === value ? " · выбрано" : ""}
              </button>
            </li>
          )) : null}
          {!loading && !error && shown.length === 0 ? <li className="px-3 py-2 text-sm text-muted">Нет вариантов</li> : null}
        </ul>,
        document.body,
      ) : null}
    </Field>
  );
}
