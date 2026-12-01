import { useState } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, Modal, SelectInput, TextArea, TextInput } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { messageOf } from "@/lib/registry/format";
import { getOnEventOptions, saveOnEvent } from "@/lib/registry/on/events-api";
import { EVENT_KINDS, type EventInput, type SavedEvent } from "@/lib/registry/on/events";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export function blankEvent(base?: { id: string; name: string; description: string; externalNo?: string }): EventInput {
  return { incidentId: base?.id, name: base?.name ?? "", comment: base?.description ?? "", externalNo: base?.externalNo ?? "",
    code: "", kind: "downtime", startedAt: "", endedAt: "", open: false, degradationPct: "", affectsMetrics: true,
    recovery: "", rootCause: "", target: null, assetId: "" };
}

export function OnEventEditor({ initial, owner, editable, close }: {
  initial: EventInput | SavedEvent; owner: boolean; editable: boolean; close: () => void;
}) {
  const [row, setRow] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const userId = useCurrentUserState().user?.id ?? "";
  const query = useAuthedQuery(["on-event-options", userId], () => getOnEventOptions(), editable);
  const refresh = useRefresh();
  const { targets, codes } = query.data ?? { targets: [], codes: [] };
  const selected = targets.find(t => t.kind === row.target?.kind && t.id === row.target.id);
  const options = codes.filter(code => (code.active || code.code === row.code) && (!selected || code.code === selected.code));
  const patch = <K extends keyof EventInput>(key: K, value: EventInput[K]) => setRow(prev => ({ ...prev, [key]: value }));
  const active = Boolean(editable && query.data && !busy);
  const scopeKey = row.target ? `${row.target.kind}:${row.target.id}` : "";

  async function save() {
    setBusy(true);
    setError("");
    try {
      await saveOnEvent({ data: row });
      await refresh();
      toast.success("Событие сохранено");
      close();
    } catch (failure) { setError(messageOf(failure)); }
    finally { setBusy(false); }
  }

  return <Modal inlineCard open onClose={() => { if (!busy) close(); }} wide title={"reportedBy" in initial ? "Событие операционной надёжности" : "Регистрация события операционной надёжности"}>
    <form className="grid gap-4" onSubmit={event => { event.preventDefault(); if (active) void save(); }}>
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {editable && query.isPending ? <p role="status" className="text-sm text-muted">Загружаем справочники</p> : null}
      {owner && query.data && !targets.length ? <p className="text-sm text-muted">Для ваших процессов пока не назначены коды ТПр. Обратитесь к СУРиВК.</p> : null}
      {"reportedBy" in initial ? <p className="text-sm text-muted">
        Зарегистрировал {initial.reportedBy || "—"} · {initial.durationMinutes === null ? "Восстановление не зафиксировано" : `${new Intl.NumberFormat("ru", { maximumFractionDigits: 2 }).format(initial.durationMinutes)} мин`}
      </p> : null}
      {"rtoBreached" in initial && initial.rtoBreached ? <p className="text-sm font-medium text-danger">Превышено целевое время восстановления (ЦВВ)</p> : null}
      <fieldset disabled={!active} className="grid gap-3">
        <Field label="Что произошло"><TextInput required value={row.name} onChange={e => patch("name", e.target.value)} maxLength={300} /></Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Процесс или подпроцесс"><SelectInput required={owner} value={scopeKey} onChange={e => {
            const target = targets.find(t => `${t.kind}:${t.id}` === e.target.value);
            setRow({ ...row, target: target ? { kind: target.kind, id: target.id } : null,
              code: target?.code ?? (owner ? "" : row.code), assetId: "" });
          }}>
            <option value="">{owner ? "Выберите свой процесс" : "Не указан"}</option>
            {scopeKey && !selected ? <option value={scopeKey}>{row.target?.id}</option> : null}
            {targets.map(item => <option key={`${item.kind}:${item.id}`} value={`${item.kind}:${item.id}`}>{item.name} · {item.code}</option>)}
          </SelectInput></Field>
          <Field label="Код ТПр"><SelectInput required value={row.code} onChange={e => patch("code", e.target.value)}>
            <option value="">Выберите код</option>
            {row.code && !options.some(option => option.code === row.code) ? <option value={row.code}>{row.code}</option> : null}
            {options.map(code => <option key={code.code} value={code.code}>{code.code} · {code.title}</option>)}
          </SelectInput></Field>
          <Field label="Тип события"><SelectInput value={row.kind} onChange={e => patch("kind", e.target.value as EventInput["kind"])}>
            {Object.entries(EVENT_KINDS).filter(([key]) => !owner || key !== "other" || row.kind === "other")
              .map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </SelectInput></Field>
          {row.kind === "degradation" ? <Field label="Фактическая доля деградации, %">
            <TextInput required={owner} inputMode="decimal" value={row.degradationPct} onChange={e => patch("degradationPct", e.target.value)} />
          </Field> : null}
          <Field label="Начало по Москве"><TextInput type="datetime-local" step="1" required value={row.startedAt} onChange={e => patch("startedAt", e.target.value)} /></Field>
          {!row.open ? <Field label="Восстановление по Москве"><TextInput type="datetime-local" step="1" required value={row.endedAt} onChange={e => patch("endedAt", e.target.value)} /></Field> : null}
        </div>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={row.open} onChange={e => setRow({ ...row, open: e.target.checked, endedAt: "" })} />
          Событие продолжается
        </label>
        {selected || row.assetId ? <Field label="Связанная ИТ-система"><SelectInput value={row.assetId} onChange={e => patch("assetId", e.target.value)}>
          <option value="">Не указана</option>
          {row.assetId && !selected?.assets.some(asset => asset.id === row.assetId) ? <option value={row.assetId}>{row.assetId}</option> : null}
          {selected?.assets.map(asset => <option key={asset.id} value={asset.id}>{asset.name}</option>)}
        </SelectInput></Field> : null}
        <Field label="Внешний номер"><TextInput maxLength={80} value={row.externalNo} onChange={e => patch("externalNo", e.target.value)} /></Field>
        <Field label="Описание"><TextArea maxLength={4000} value={row.comment} onChange={e => patch("comment", e.target.value)} /></Field>
        <Field label="Действия по восстановлению"><TextArea maxLength={4000} value={row.recovery} onChange={e => patch("recovery", e.target.value)} /></Field>
        {!owner ? <>
          <Field label="Корневая причина"><TextArea maxLength={4000} value={row.rootCause} onChange={e => patch("rootCause", e.target.value)} /></Field>
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={row.affectsMetrics} onChange={e => patch("affectsMetrics", e.target.checked)} />
            Учитывать в показателях операционной надёжности
          </label>
        </> : null}
      </fieldset>
      {error ? <ErrorNote message={error} /> : null}
      {editable ? <Button className="justify-self-start" type="submit" disabled={!active || (owner && !targets.length)}>
        {busy ? "Сохраняем…" : "Сохранить событие"}
      </Button> : null}
    </form>
  </Modal>;
}
