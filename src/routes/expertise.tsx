import { useState } from "react";
import { Link, createFileRoute } from "@tanstack/react-router";
import { toast } from "sonner";
import { Shell } from "@/components/shell";
import { Button, EmptyState, ErrorNote, Field, PageHeader, PageSkeleton, Panel, TableWrap, Td, TextArea, TextInput, Th } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { answerExpertRequest, getAccess, getCatalogs, listExpertQueue, reassignExpertRequest, saveExpertRequest } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export const Route = createFileRoute("/expertise")({
  component: () => (
    <Shell>
      <ExpertiseScreen />
    </Shell>
  ),
});

const KIND = { it: "Специалист ИТ", is: "Специалист ИБ" } as const;
const RESULT = { confirm: "Подтверждаю", remark: "Замечание", return: "Возвращаю на доработку" } as const;

function ExpertiseScreen() {
  const query = useAuthedQuery(["expert-queue"], () => listExpertQueue());
  const catalogs = useAuthedQuery(["catalogs", ["processes", "risks"]], () => getCatalogs({ data: ["processes", "risks"] }));
  const access = useAuthedQuery(["access"], () => getAccess());
  const userId = useCurrentUserState().user?.id ?? "";
  const refresh = useRefresh();
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<"it" | "is">("it");
  const [subjectKind, setSubjectKind] = useState<"risk" | "process">("risk");
  const [subjectId, setSubjectId] = useState("");
  const [question, setQuestion] = useState("");
  const [expected, setExpected] = useState("");
  const [reason, setReason] = useState("Затронута ИТ-система");
  const [dueOn, setDueOn] = useState("");
  const [busy, setBusy] = useState(false);
  if (query.isPending) return <PageSkeleton />;
  if (query.isError) return <ErrorNote message={messageOf(query.error)} onRetry={() => query.refetch()} />;
  const requests = query.data?.requests ?? [];
  const canRequest = Boolean(query.data?.canRequest);
  const options = subjectKind === "risk" ? catalogs.data?.risks ?? [] : catalogs.data?.processes ?? [];

  async function create() {
    setBusy(true);
    try {
      await saveExpertRequest({ data: { kind, subjectKind, subjectId, question, expected, reason, dueOn } });
      setOpen(false);
      setQuestion("");
      await refresh();
      toast.success("Запрос отправлен. Право принять риск им не выдаётся.");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="grid gap-6">
      <PageHeader
        kicker="Профильное участие"
        title="Экспертиза ИТ и ИБ"
        lede="Назначение видит только свой профиль. Заключение не открывает обзор СУР и не заменяет решение о принятии риска. Членство в подразделении само по себе профиль не даёт."
        actions={canRequest ? <Button onClick={() => setOpen((value) => !value)}>Запросить экспертизу</Button> : undefined}
      />
      {open ? (
        <Panel className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Профиль">
              <select className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" value={kind} onChange={(event) => setKind(event.target.value === "is" ? "is" : "it")}>
                <option value="it">Специалист ИТ</option>
                <option value="is">Специалист ИБ</option>
              </select>
            </Field>
            <Field label="Повод">
              <select className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" value={reason} onChange={(event) => setReason(event.target.value)}>
                <option>Затронута ИТ-система</option>
                <option>Восстановление или резервирование</option>
                <option>Информационный риск</option>
                <option>Критичный облачный сервис</option>
                <option>Иной вопрос</option>
              </select>
            </Field>
          </div>
          <Field label="Объект">
            <select className="h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" value={subjectKind} onChange={(event) => { setSubjectKind(event.target.value === "process" ? "process" : "risk"); setSubjectId(""); }}>
              <option value="risk">Риск</option>
              <option value="process">Процесс</option>
            </select>
            <select className="mt-2 h-11 rounded-sm border border-line-strong bg-surface px-3 text-sm" value={subjectId} onChange={(event) => setSubjectId(event.target.value)}>
              <option value="">Выберите</option>
              {options.slice(0, 200).map((item) => <option key={item.id} value={item.id}>{item.id} · {item.name}</option>)}
            </select>
          </Field>
          <Field label="Вопрос"><TextArea value={question} onChange={(event) => setQuestion(event.target.value)} /></Field>
          <Field label="Ожидаемый результат"><TextInput value={expected} onChange={(event) => setExpected(event.target.value)} /></Field>
          <Field label="Срок"><TextInput type="date" value={dueOn} onChange={(event) => setDueOn(event.target.value)} /></Field>
          <Button disabled={busy} onClick={() => void create()}>{busy ? "Отправляем…" : "Отправить запрос"}</Button>
        </Panel>
      ) : null}
      {requests.length === 0 ? <EmptyState title="Назначений нет" body="Открытый запрос появится у специалистов выбранного профиля. Чужой профиль его не видит." /> : (
        <TableWrap>
          <thead><tr><Th>Назначение</Th><Th>Объект</Th><Th>Срок</Th><Th>Состояние</Th><Th></Th></tr></thead>
          <tbody>
            {requests.map((row) => {
              const holders = (access.data?.expertHolders ?? []).filter((item) => item.kind === row.kind);
              const mine = Boolean(access.data?.profiles?.includes(row.kind as "it" | "is") && (!row.assigneeId || row.assigneeId === userId));
              return (
                <tr key={row.id}>
                  <Td>
                    <span className="font-medium">{KIND[row.kind as "it" | "is"] ?? row.kind}</span>
                    <span className="mt-1 block text-xs text-muted">{row.reason || "Повод не указан"} · {row.question}</span>
                    {row.answer ? <span className="mt-1 block text-xs">{RESULT[row.result as keyof typeof RESULT] ?? row.result}: {row.answer}</span> : null}
                  </Td>
                  <Td>
                    {row.subjectKind === "risk" ? <Link data-card-navigation="related" to="/risks/$id" params={{ id: row.subjectId }} className="underline underline-offset-2">{row.subjectName}</Link> : <Link data-card-navigation="related" to="/processes/$id" params={{ id: row.subjectId }} className="underline underline-offset-2">{row.subjectName}</Link>}
                  </Td>
                  <Td>{row.dueOn || "—"}{row.assigneeLabel ? ` · ${row.assigneeLabel}` : " · не взят"}</Td>
                  <Td>{row.status === "answered" ? "Заключение дано" : row.status === "returned" ? "Возвращено на доработку" : "Открыто"}</Td>
                  <Td>
                    {mine && row.status === "open" ? <AnswerBox id={row.id} /> : null}
                    {!row.assigneeId && mine ? <Button variant="secondary" onClick={() => void reassignExpertRequest({ data: { id: row.id, assigneeId: userId } }).then(() => refresh()).catch((error) => toast.error(messageOf(error)))}>Взять в работу</Button> : null}
                    {holders.length > 0 && (canRequest || mine) ? (
                      <select className="mt-2 h-11 max-w-full rounded-sm border border-line-strong bg-surface px-2 text-sm" defaultValue="" onChange={(event) => {
                        const assigneeId = event.target.value;
                        if (!assigneeId) return;
                        void reassignExpertRequest({ data: { id: row.id, assigneeId } }).then(() => refresh()).catch((error) => toast.error(messageOf(error)));
                      }}>
                        <option value="">Переназначить</option>
                        {holders.map((item) => <option key={item.userId} value={item.userId}>{item.label}</option>)}
                      </select>
                    ) : null}
                  </Td>
                </tr>
              );
            })}
          </tbody>
        </TableWrap>
      )}
    </div>
  );
}

function AnswerBox({ id }: { id: string }) {
  const refresh = useRefresh();
  const [result, setResult] = useState("confirm");
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  return (
    <form className="grid gap-2" onSubmit={(event) => {
      event.preventDefault();
      setBusy(true);
      void answerExpertRequest({ data: { id, result, answer } })
        .then(async () => { await refresh(); toast.success("Заключение записано отдельно от решения о принятии риска"); })
        .catch((error) => toast.error(messageOf(error)))
        .finally(() => setBusy(false));
    }}>
      <select className="h-11 rounded-sm border border-line-strong bg-surface px-2 text-sm" value={result} onChange={(event) => setResult(event.target.value)}>
        <option value="confirm">Подтверждаю</option>
        <option value="remark">Замечание</option>
        <option value="return">Возвращаю на доработку</option>
      </select>
      <TextArea value={answer} placeholder="Вывод по существу, не короткая отметка" onChange={(event) => setAnswer(event.target.value)} />
      <Button type="submit" disabled={busy}>{busy ? "Записываем…" : "Записать заключение"}</Button>
    </form>
  );
}

