import { useState } from "react";
import { toast } from "sonner";
import { Button, Field, SelectInput, TextArea, TextInput } from "@/components/ui";
import { saveReassessment } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import type { Reassessment } from "@/lib/registry/types";
import { EFFECTIVENESS, suggestResidual } from "@/lib/registry/access";

export function ReassessmentPanel({
  riskId,
  before,
  after,
  controls,
  current,
  canEdit,
  onChanged,
}: {
  riskId: string;
  before: string;
  after: string;
  controls: { id: string; name: string }[];
  current: Reassessment | null;
  canEdit: boolean;
  onChanged: () => Promise<void>;
}) {
  const [results, setResults] = useState<Record<string, string>>({});
  const [comments, setComments] = useState<Record<string, string>>({});
  const [residual, setResidual] = useState(current?.residual || after || "");
  const [manual, setManual] = useState(false);
  const [justification, setJustification] = useState("");
  const [busy, setBusy] = useState(false);
  const suggested = suggestResidual(before, after, Object.values(results));
  const shown = manual ? residual : (suggested || current?.residual || after || "Средний");

  async function save() {
    setBusy(true);
    try {
      await saveReassessment({
        data: {
          riskId,
          assessedOn: new Date().toISOString().slice(0, 10),
          residual: shown,
          justification,
          reviews: controls.map((item) => ({ controlId: item.id, result: results[item.id] ?? "", comment: comments[item.id] ?? "" })),
        },
      });
      setJustification("");
      await onChanged();
      toast.success("Переоценка записана, остаточный уровень обновлён");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-3">
      <p className="text-sm text-muted">
        Зафиксируйте экспертную переоценку риска и её обоснование. При расчёте приоритет имеют оценки эффективности из карточек контролей.
        {current ? ` Последняя переоценка: ${current.assessedOn || "дата не указана"}, ${current.residual}, ${current.authorLabel}.` : " Переоценки ещё не было."}
        {current?.previous ? ` Предыдущая: ${current.previous.assessedOn || "—"}, ${current.previous.residual}, ${current.previous.authorLabel}.` : ""}
      </p>
      {current?.reviews.length ? (
        <ul className="grid gap-1 text-sm">
          {current.reviews.map((item) => <li key={item.controlId}>{item.result}{item.comment ? ` · ${item.comment}` : ""}</li>)}
        </ul>
      ) : null}
      {canEdit ? (
        <>
          {controls.map((item) => (
            <div key={item.id} className="grid gap-2 sm:grid-cols-2">
              <Field label={item.name}>
                <SelectInput value={results[item.id] ?? ""} onChange={(event) => setResults({ ...results, [item.id]: event.target.value })}>
                  <option value="">Оценка</option>
                  {EFFECTIVENESS.map((option) => <option key={option}>{option}</option>)}
                </SelectInput>
              </Field>
              <Field label="Комментарий">
                <TextInput value={comments[item.id] ?? ""} onChange={(event) => setComments({ ...comments, [item.id]: event.target.value })} />
              </Field>
            </div>
          ))}
          {controls.length === 0 ? <p className="text-sm text-muted">Контролей на риске нет. Остаточный уровень всё равно можно зафиксировать.</p> : null}
          <Field label="Остаточный уровень" hint={suggested ? `Расчётный уровень: «${suggested}». Выбор другого уровня требует обоснования.` : "При отсутствии оценок используется уровень из карточки риска."}>
            <SelectInput aria-label="Остаточный уровень" value={shown} onChange={(event) => { setManual(true); setResidual(event.target.value); }}>
              {["Высокий", "Средний", "Низкий"].map((level) => <option key={level}>{level}</option>)}
            </SelectInput>
          </Field>
          <Field label="Обоснование" hint="Обязательно для сохранения переоценки.">
            <TextArea value={justification} onChange={(event) => setJustification(event.target.value)} />
          </Field>
          <Button onClick={save} disabled={busy}>{busy ? "Записываем…" : "Зафиксировать переоценку"}</Button>
        </>
      ) : null}
    </div>
  );
}

