import { useState } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, Panel, SelectInput, TextArea, TextInput } from "@/components/ui";
import { addRouteObserver, assignRouteSeat, decideRouteSeat, getCatalogs, getRouteCase, reassignRouteSeat, revokeRouteSeat, startRouteCase } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

const SEAT = { owner: "Владелец", executor: "Исполнитель", observer: "Наблюдатель", expert: "Эксперт", approver: "Согласующий", final: "Утверждающий" };

export function RoutePanel({ subjectKind, subjectId, note, decisionFor }: { subjectKind: "acceptance" | "bia" | "continuity" | "stress" | "common" | "stress_run"; subjectId: string; note?: string; decisionFor?: string }) {
  const refresh = useRefresh();
  const query = useAuthedQuery(["route", subjectKind, subjectId], () => getRouteCase({ data: { subjectKind, subjectId } }));
  const catalogs = useAuthedQuery(["catalogs", ["employees"]], () => getCatalogs({ data: ["employees"] }));
  const [employeeId, setEmployeeId] = useState("");
  const [reason, setReason] = useState("");
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const people = (catalogs.data?.employees ?? []).filter((item) => item.active);
  const routeCase = query.data?.case;
  const participants = (query.data?.participants ?? []).filter((row) => !decisionFor || row.id === decisionFor);

  async function run(action: () => Promise<unknown>, ok: string) {
    if (busy) return;
    setBusy(true);
    try {
      await action();
      await refresh();
      toast.success(ok);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Panel className="grid gap-3">
      <h2 className="text-xl">Маршрут</h2>
      <p className="text-sm text-muted">{note || "Один механизм для принятия, BIA, плана непрерывности и стресс-сценария. Наблюдатель не голосует. Пустое место не считается согласованием. Эта команда не меняет статус предметной карточки и не продлевает принятие."}</p>
      {query.isError ? <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} /> : null}
      {!routeCase && !decisionFor ? <Button disabled={busy} onClick={() => void run(() => startRouteCase({ data: { subjectKind, subjectId } }), "Маршрут открыт")}>Открыть маршрут</Button> : null}
      {routeCase ? <p className="text-sm">Состояние маршрута: {routeCase.status === "approved" ? "этапы пройдены" : routeCase.status === "returned" ? "есть возврат" : routeCase.status === "rejected" ? "отклонено" : "идёт"} · шаблон №{routeCase.templateVersion}</p> : null}
      {decisionFor && query.isPending ? <p role="status" className="text-sm text-muted">Загружаем задание</p> : null}
      {decisionFor && query.data && !participants.length ? <p className="text-sm text-muted">Задание больше недоступно.</p> : null}
      {decisionFor && participants.length ? <Field label="Комментарий решения">
        <TextArea value={comment} onChange={(event) => setComment(event.target.value)} />
      </Field> : null}
      <ul className="grid gap-2 text-sm">
        {participants.map((row) => (
          <li key={row.id} className="grid gap-1 border-t border-line pt-2">
            <span className="font-medium">{row.title || SEAT[row.seat as keyof typeof SEAT] || row.seat}{row.mandatory ? " · обязательный" : ""}</span>
            <span className="text-muted">{row.label || "сотрудник не назначен"} · {row.status}{row.employeeActive ? "" : row.employeeId ? " · учётная запись неактивна" : ""}</span>
            {row.comment ? <span>{row.comment}</span> : null}
            {!decisionFor && row.seat !== "observer" && ["waiting", "pending", "needs_review"].includes(row.status) ? (
              <Button variant="secondary" disabled={busy || !employeeId} onClick={() => void run(() => assignRouteSeat({ data: { participantId: row.id, employeeId } }), "Сотрудник назначен")}>Назначить выбранного</Button>
            ) : null}
            {(!decisionFor || routeCase?.status === "running" || routeCase?.status === "returned") && ["pending", "needs_review"].includes(row.status) && ["approver", "expert", "final"].includes(row.seat) ? (
              <span className="flex flex-wrap gap-2">
                <Button variant="secondary" disabled={busy} onClick={() => void run(() => decideRouteSeat({ data: { participantId: row.id, decision: "approved", comment } }), row.seat === "final" ? "Утверждение записано" : "Согласование записано")}>{row.seat === "final" ? "Утвердить" : "Согласовать"}</Button>
                <Button variant="secondary" disabled={busy} onClick={() => void run(() => decideRouteSeat({ data: { participantId: row.id, decision: "returned", comment } }), "Возврат записан")}>Замечания</Button>
                <Button variant="ghost" disabled={busy} onClick={() => void run(() => decideRouteSeat({ data: { participantId: row.id, decision: "rejected", comment } }), "Отказ записан")}>Отклонить</Button>
              </span>
            ) : null}
            {decisionFor ? null : row.addedAfterStart && !row.mandatory ? (
              <Button variant="ghost" disabled={busy || reason.trim().length < 10} onClick={() => void run(() => revokeRouteSeat({ data: { participantId: row.id, reason } }), "Место снято. Обязательный этап так снять нельзя.")}>Снять добавленное место</Button>
            ) : row.seat !== "observer" && row.employeeId ? (
              <Button variant="ghost" disabled={busy || reason.trim().length < 10 || !employeeId} onClick={() => void run(() => reassignRouteSeat({ data: { participantId: row.id, employeeId, reason } }), "Место переназначено")}>Переназначить с основанием</Button>
            ) : null}
          </li>
        ))}
      </ul>
      {routeCase && !decisionFor ? (
        <div className="grid gap-2 sm:grid-cols-2">
          <Field label="Сотрудник из каталога">
            <SelectInput value={employeeId} onChange={(event) => setEmployeeId(event.target.value)}>
              <option value="">Выберите</option>
              {people.map((item) => <option key={item.id} value={item.id}>{item.name}{item.unit ? ` · ${item.unit}` : ""}</option>)}
            </SelectInput>
          </Field>
          <Field label="Основание переназначения">
            <TextInput value={reason} onChange={(event) => setReason(event.target.value)} />
          </Field>
          <Field label="Комментарий решения">
            <TextArea value={comment} onChange={(event) => setComment(event.target.value)} />
          </Field>
          <Button variant="secondary" disabled={busy || !employeeId} onClick={() => void run(() => addRouteObserver({ data: { caseId: routeCase.id, employeeId } }), "Наблюдатель добавлен. Маршрут заново не запущен.")}>Добавить наблюдателя</Button>
        </div>
      ) : null}
      {!decisionFor && query.data?.events?.length ? (
        <ul className="grid gap-1 text-xs text-muted">
          {query.data.events.slice(0, 6).map((event) => <li key={event.id}>{event.actorLabel}: {event.detail}</li>)}
        </ul>
      ) : null}
    </Panel>
  );
}

