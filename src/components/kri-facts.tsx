import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { getKriFactCard, putKriFact } from "@/lib/registry/appetite/api";
import { signalKind } from "@/lib/registry/appetite/model";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

type FactData = NonNullable<Awaited<ReturnType<typeof getKriFactCard>>>;

export function KriFacts({ id, canOpenLimits }: { id: string; canOpenLimits?: boolean }) {
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["kri-facts", userId, id], () => getKriFactCard({ data: id }));
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  if (query.isPending) return <p className="text-sm text-muted" role="status">Загружаем фактические значения</p>;
  if (!query.data) return <p className="text-sm text-muted">Карточка сигнала недоступна для вашей роли.</p>;
  return <FactsPanel id={id} data={query.data} canOpenLimits={canOpenLimits} />;
}

function signalReading(data: FactData) {
  const latest = data.rows[0];
  if (!data.version) return { state: "Сигнал не рассчитан: нет утверждённых лимитов", detail: "Текстовое описание порогов справочное и в сравнение не входит." };
  const version = `Утверждённая версия «${data.version.title}» №${data.version.version}, действует с ${data.version.effective}.`;
  if (!data.limit) return { state: "Сигнал не рассчитан: в действующей версии нет лимита этого КИР", detail: `${version} Текстовое описание порогов в сравнение не входит.` };
  const direction = data.limit.direction === "above" ? "больше" : "меньше";
  const threshold = `Применённый порог: сигнальный — ${direction} ${data.limit.signal} ${data.limit.unit}, контрольный — ${direction} ${data.limit.control} ${data.limit.unit}. ${version}`;
  if (!latest) return { state: "Измерения нет", detail: threshold };
  if (!data.factLimit || latest.unit !== data.factLimit.unit) {
    return { state: "Сигнал не рассчитан: единица измерения факта не совпадает с лимитом на дату измерения", detail: threshold };
  }
  const level = signalKind(latest.value, data.factLimit);
  const state = level === "appetite_breach"
    ? "Нарушен контрольный порог"
    : level === "appetite_signal"
      ? "Нарушен сигнальный порог"
      : "Показатель в пределах сигнального порога";
  return { state, detail: `${threshold} Последнее измерение ${latest.day}: ${latest.value} ${latest.unit}.` };
}

function FactsPanel({ id, data, canOpenLimits }: { id: string; data: FactData; canOpenLimits?: boolean }) {
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(data.today);
  const [value, setValue] = useState("");
  const [unit, setUnit] = useState(data.limit?.unit ?? data.rows[0]?.unit ?? "");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useRefresh();
  const latest = data.rows[0];
  const lockedUnit = day === data.today ? data.limit?.unit : undefined;
  const reading = signalReading(data);
  async function save() {
    setBusy(true);
    setError("");
    try {
      await putKriFact({ data: { kriId: id, day, value: Number(value), unit: lockedUnit ?? unit, comment } });
      await refresh();
      toast.success("Факт КИР сохранён");
      setOpen(false);
      setValue("");
      setComment("");
    } catch (failure) { setError(messageOf(failure)); }
    finally { setBusy(false); }
  }
  return <section className="grid gap-3 rounded-sm border border-line p-3" aria-label="Факты КИР">
    <h3 className="font-medium">Сигнал и измерения</h3>
    <p className="text-sm font-medium">{reading.state}</p>
    <p className="text-sm text-muted">{reading.detail}</p>
    {canOpenLimits ? <Link to="/appetite" className="text-sm underline underline-offset-2">Открыть версии риск-аппетита</Link> : <p className="text-sm text-muted">Утвердить лимиты может уполномоченная роль. Пороги операционной надёжности и сроки восстановления сюда не подставляются.</p>}
    {latest ? <p className="text-sm">Последний факт · {latest.day} · {latest.value} {latest.unit}</p> : null}
    {data.editable && !open ? <Button variant="secondary" className="justify-self-start" onClick={() => setOpen(true)}>Внести факт</Button> : null}
    {data.editable && open ? <form className="grid gap-3" onSubmit={e => { e.preventDefault(); if (!busy && value.trim()) void save(); }}>
      <fieldset disabled={busy} className="grid gap-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Дата измерения"><TextInput type="date" required max={data.today} value={day} onChange={e => setDay(e.target.value)} /></Field>
          <Field label="Значение"><TextInput required type="number" step="0.000001" value={value} onChange={e => setValue(e.target.value)} /></Field>
          <Field label="Единица измерения"><TextInput required maxLength={40} readOnly={!!lockedUnit} value={lockedUnit ?? unit} onChange={e => setUnit(e.target.value)} /></Field>
        </div>
        <Field label="Комментарий"><TextArea maxLength={2000} value={comment} onChange={e => setComment(e.target.value)} /></Field>
      </fieldset>
      {error ? <ErrorNote message={error} /> : null}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" disabled={busy}>{busy ? "Сохраняем…" : "Сохранить факт"}</Button>
        <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Отмена</Button>
      </div>
    </form> : null}
    {data.rows.length ? <details><summary className="cursor-pointer text-sm">Журнал фактов · {data.rows.length}</summary>
      <TableWrap><thead><tr><Th>Дата измерения</Th><Th>Значение</Th><Th>Автор</Th><Th>Комментарий</Th></tr></thead>
        <tbody>{data.rows.map(row => <tr key={row.id}><Td>{row.day}</Td><Td>{row.value} {row.unit}</Td><Td>{row.author}</Td><Td>{row.comment || "—"}</Td></tr>)}</tbody>
      </TableWrap>
    </details> : null}
  </section>;
}
