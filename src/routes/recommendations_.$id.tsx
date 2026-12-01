import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, LevelBadge, PageHeader, PageSkeleton, Panel, SelectInput, StatusBadge, TextArea, TextInput } from "@/components/ui";
import { changeRecommendationMonitoring, getAccess, getRecommendationCard, saveRecommendationFn } from "@/lib/registry/api";
import { RECOMMENDATION_EVENT_LABEL, formatDateTime } from "@/lib/registry/audit-view";
import { messageOf } from "@/lib/registry/format";
import type { RecommendationCard } from "@/lib/registry/types";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/recommendations_/$id")({
  component: RecommendationRoute,
});

function RecommendationRoute() {
  const { id } = Route.useParams();
  return (
    <Shell>
      <RecommendationScreen id={id} />
    </Shell>
  );
}

const WORK_STATUS = ["Открыта", "В работе", "Выполнена"];

function payload(card: RecommendationCard) {
  return {
    id: card.id, title: card.title, body: card.body, owner: card.owner, dueOn: card.dueOn, status: card.status,
    pyrusRef: card.pyrusRef, processId: card.processId, riskId: card.riskId, riskLevel: card.riskLevel,
  };
}

export function RecommendationScreen({ id }: { id: string }) {
  const card = useAuthedQuery(["recommendation-card", id], () => getRecommendationCard({ data: id }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const refresh = useRefresh();
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [dueOn, setDueOn] = useState("");
  const [dueReason, setDueReason] = useState("");
  const [escalation, setEscalation] = useState("");
  const [decision, setDecision] = useState("");
  const canPlan = Boolean(access.data?.isAdmin || access.data?.allows["act.plan"]);
  const canReview = Boolean(access.data?.isAdmin || access.data?.allows["act.review"]);
  if (card.isPending) return <PageSkeleton />;
  if (card.isError) return <ErrorNote message={messageOf(card.error)} onRetry={() => card.refetch()} />;
  const rec = card.data;
  if (!rec) return <EmptyState title="Рекомендация не найдена" body="Возможно, её переместили в архив." action={<Link to="/recommendations">К рекомендациям</Link>} />;

  async function run(work: () => Promise<unknown>, done: string) {
    setBusy(true);
    try {
      await work();
      await card.refetch();
      await refresh();
      toast.success(done);
      return true;
    } catch (error) {
      toast.error(messageOf(error));
      return false;
    } finally {
      setBusy(false);
    }
  }
  const save = (changes: Record<string, unknown>, done: string) =>
    run(() => saveRecommendationFn({ data: { ...payload(rec), ...changes } }), done);

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker={`Рекомендация ${rec.id}`}
        title={rec.title}
        lede="Рекомендация живёт как мониторинг до закрытия: фиксируйте ход исполнения, переносы срока с причиной и эскалации. Постконтроль и закрытие — решение руководителя СУРиВК."
        actions={<Link to="/recommendations" className="text-sm underline-offset-2 hover:underline">Все рекомендации</Link>}
      />
      {rec.overdue || rec.escalated ? (
        <Panel className="grid gap-1 border-danger/40 bg-danger-soft">
          {rec.overdue ? <p className="font-medium text-danger">Просрочена на {rec.overdueDays} дн.</p> : null}
          {rec.escalated ? <p className="text-sm text-danger">Эскалация руководителю СУРиВК: {rec.escalationReasons.join("; ")}</p> : null}
          {rec.escalationNote ? <p className="text-sm">Комментарий эскалации: {rec.escalationNote}</p> : null}
        </Panel>
      ) : null}
      <Panel className="grid gap-3">
        <div className="flex flex-wrap items-center gap-2">
          <StatusBadge status={rec.status} />
          <LevelBadge level={rec.riskLevel} />
          <span className="text-sm">Срок: {rec.dueOn || "—"}</span>
          {rec.owner ? <span className="text-sm text-muted">· Ответственный: {rec.owner}</span> : null}
        </div>
        {rec.body ? <p className="text-sm whitespace-pre-wrap">{rec.body}</p> : null}
        <ul className="grid gap-1 text-sm">
          {rec.auditId ? <li>Проверка: <Link data-card-navigation="related" to="/audits/$id" params={{ id: rec.auditId }} className="underline-offset-2 hover:underline">{rec.auditName || rec.auditId}</Link></li> : null}
          {rec.test ? <li>Тест-основание: {rec.test.name} · оценка {rec.test.score ?? "—"} · {rec.test.result}</li> : null}
          {rec.continuityLineId ? <li><Link data-card-navigation="related" to="/plan/lines/$id" params={{ id: String(rec.continuityLineId) }} className="underline">Испытание непрерывности</Link></li> : null}
          {rec.processId ? <li>Процесс: <Link data-card-navigation="related" to="/processes/$id" params={{ id: rec.processId }} className="underline-offset-2 hover:underline">{rec.processName || rec.processId}</Link></li> : null}
          {rec.riskName ? <li>Риск: {rec.riskName}</li> : null}
          {rec.followupNote ? <li>Постконтроль{rec.verifiedOn ? ` · ${rec.verifiedOn}` : ""}: {rec.followupNote}</li> : null}
          <li className="text-muted">Последний мониторинг: {rec.monitoredAt ? formatDateTime(rec.monitoredAt) : "ещё не было"} · Автор: {rec.authorLabel || "—"}</li>
        </ul>
      </Panel>

      {rec.open && canPlan ? (
        <div className="grid gap-4 lg:grid-cols-2">
          <Panel className="grid gap-3">
            <h2 className="text-xl">Ход исполнения</h2>
            <Field label="Результат мониторинга">
              <TextArea value={note} placeholder="Что сделано, что мешает, о чём договорились с владельцем" onChange={(event) => setNote(event.target.value)} />
            </Field>
            <Button disabled={busy || !note.trim()} onClick={async () => {
              if (await run(() => changeRecommendationMonitoring({ data: { id: rec.id, action: "note", note } }), "Запись мониторинга добавлена")) setNote("");
            }}>Записать результат мониторинга</Button>
            <Field label="Статус исполнения">
              <SelectInput value={rec.status} disabled={busy} onChange={(event) => save({ status: event.target.value }, "Статус обновлён")}>
                {WORK_STATUS.map((status) => <option key={status}>{status}</option>)}
              </SelectInput>
            </Field>
            <p className="text-sm text-muted">Когда исполнение готово к постконтролю, поставьте «Выполнена». Подтвердит или отклонит рекомендацию руководитель СУРиВК.</p>
          </Panel>
          <Panel className="grid gap-3">
            <h2 className="text-xl">Перенос срока</h2>
            <Field label="Новый срок"><TextInput type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} /></Field>
            <Field label="Причина переноса">
              <TextArea value={dueReason} placeholder="Обязательно: почему срок меняется" onChange={(event) => setDueReason(event.target.value)} />
            </Field>
            <Button disabled={busy || !dueOn || dueOn === rec.dueOn || !dueReason.trim()} onClick={async () => {
              if (await save({ dueOn, dueReason }, "Срок перенесён, причина записана в историю")) { setDueOn(""); setDueReason(""); }
            }}>Перенести срок</Button>
            {!rec.escalatedAt ? (
              <>
                <h2 className="text-xl">Эскалация</h2>
                <Field label="Почему нужна помощь руководителя СУРиВК">
                  <TextArea value={escalation} onChange={(event) => setEscalation(event.target.value)} />
                </Field>
                <Button variant="secondary" disabled={busy || !escalation.trim()} onClick={async () => {
                  if (await run(() => changeRecommendationMonitoring({ data: { id: rec.id, action: "escalate", note: escalation } }), "Рекомендация эскалирована руководителю")) setEscalation("");
                }}>Эскалировать руководителю</Button>
              </>
            ) : null}
          </Panel>
        </div>
      ) : null}

      {rec.open && canReview ? (
        <Panel className="grid gap-3">
          <h2 className="text-xl">Решение руководителя СУРиВК</h2>
          <Field label={rec.status === "Выполнена" ? "Результат постконтроля или причина отклонения" : "Комментарий к решению"}>
            <TextArea value={decision} onChange={(event) => setDecision(event.target.value)} />
          </Field>
          <div className="flex flex-wrap gap-2">
            <Button disabled={busy || rec.status !== "Выполнена" || !decision.trim()} onClick={async () => {
              if (await save({ status: "Подтверждена", followupNote: decision }, "Исполнение подтверждено, рекомендация закрыта")) setDecision("");
            }}>Подтвердить исполнение</Button>
            <Button variant="danger" disabled={busy || !decision.trim()} onClick={async () => {
              if (await save({ status: "Отклонена", followupNote: decision }, "Рекомендация отклонена")) setDecision("");
            }}>Отклонить</Button>
            {rec.escalatedAt ? (
              <Button variant="secondary" disabled={busy || !decision.trim()} onClick={async () => {
                if (await run(() => changeRecommendationMonitoring({ data: { id: rec.id, action: "resolve", note: decision } }), "Решение по эскалации записано")) setDecision("");
              }}>Записать решение по эскалации</Button>
            ) : null}
          </div>
          <p className="text-sm text-muted">
            Подтвердить можно рекомендацию в статусе «Выполнена». Решение пишется в историю с вашим именем.
          </p>
        </Panel>
      ) : null}
      {!rec.open ? <p className="text-sm text-muted">Рекомендация закрыта. Мониторинг завершён; изменить её может только руководитель СУРиВК в списке рекомендаций.</p> : null}

      <Panel className="grid gap-2">
        <h2 className="text-xl">История</h2>
        <ol className="grid gap-2 text-sm">
          {rec.history.map((event) => (
            <li key={event.id} className="border-l-2 border-line pl-3">
              <span className="text-muted">{formatDateTime(event.createdAt)} · {event.actorLabel || "—"} · </span>
              <span className="font-medium">{RECOMMENDATION_EVENT_LABEL[event.kind] ?? event.kind}</span>
              {event.kind === "created" ? `: ${event.toStatus}${event.toDue ? `, срок ${event.toDue}` : ""}` : null}
              {event.kind === "status" || event.kind === "closed" || event.kind === "pyrus" ? `: ${event.fromStatus} → ${event.toStatus}` : null}
              {event.kind === "due" ? `: ${event.fromDue || "—"} → ${event.toDue || "—"}` : null}
              {event.note ? <span className="block whitespace-pre-wrap">{event.note}</span> : null}
            </li>
          ))}
        </ol>
      </Panel>
    </div>
  );
}
