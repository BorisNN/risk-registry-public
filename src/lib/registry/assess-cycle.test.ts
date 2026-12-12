import assert from "node:assert/strict";
import test from "node:test";
import {
  annualTotals,
  canIssueTask,
  canReachUnit,
  classifyPeriod,
  completeTaskDecision,
  countsTowardAnnual,
  coverageLabel,
  coverageOf,
  dueChangePlan,
  isOverdue,
  issueGaps,
  assessmentRows,
  levelDrift,
  nextWorkDraft,
  ownerAssignment,
  parallelDecision,
  taskProgress,
  yearAfterDue,
  type WorkNode,
} from "./assess-cycle.ts";

test("год не берётся из названия и не следует за сроком в следующем году", () => {
  assert.deepEqual(classifyPeriod("2026-11-01", "2026-12-31"), { year: 2026, classification: "annual" });
  assert.deepEqual(classifyPeriod("2026-11-01", "2027-01-15"), { year: null, classification: "unclassified" });
  assert.equal(yearAfterDue(2026, "2027-02-01"), 2026);
});

test("выдача задания доступна организатору с правом самооценки", () => {
  assert.equal(canIssueTask({ organize: false, act: true }), false);
  assert.equal(canIssueTask({ organize: true, act: true }), true);
  assert.equal(canIssueTask({ organize: true, act: false }), false);
});

test("доступ к чужому подразделению есть у организатора", () => {
  assert.equal(canReachUnit({ organize: false, member: false }), false);
  assert.equal(canReachUnit({ organize: true, member: false }), true);
});

test("владелец без одной учётной записи не назначается", () => {
  assert.equal(ownerAssignment([]).ok, false);
  assert.equal(ownerAssignment([{ userId: "a", canWork: true }, { userId: "b", canWork: true }]).ok, false);
  assert.equal(ownerAssignment([{ userId: "a", canWork: false }]).ok, false);
  assert.deepEqual(ownerAssignment([{ userId: "a", canWork: true }]), { ok: true, userId: "a" });
});

test("выдача требует состав, основание, исполнителя и доступ", () => {
  const base = { kind: "unscheduled" as const, reason: "Сбой", executorId: "u", dueOn: "2026-12-01", startedOn: "2026-11-11", itemCount: 1, executorCanWork: true };
  assert.equal(issueGaps(base), null);
  assert.match(issueGaps({ ...base, reason: "" }) ?? "", /основание/);
  assert.match(issueGaps({ ...base, itemCount: 0 }) ?? "", /состав/);
  assert.match(issueGaps({ ...base, executorCanWork: false }) ?? "", /не расширяет/);
  assert.match(issueGaps({ ...base, dueOn: "2026-11-01" }) ?? "", /раньше/);
});

test("новое задание учитывает подпроцессы, историческое сохраняет прежний прогресс", () => {
  assert.equal(coverageOf(2, 2, "unit"), "full");
  assert.equal(coverageOf(1, 2, "unit"), "selected");
  assert.equal(coverageLabel("selected"), "Выбранные объекты состава");
  const rows: WorkNode[] = [
    node("p1", "process", "P1", ""),
    ...["S1", "S2", "S3"].map((id) => ({ ...node(id, "subprocess", id, "P1"), workUnit: false })),
  ];
  assert.deepEqual(assessmentRows(rows).map((row) => row.entityId), ["P1", "S1", "S2", "S3"]);
  assert.equal(taskProgress(rows).active, 1);
  const current: WorkNode[] = rows.map((row, index) => ({
    ...row, workUnit: true, workState: index === 1 ? "completed" : "not_started",
  }));
  assert.equal(taskProgress(current).label, "1 из 4");
  assert.equal(completeTaskDecision(current), "open");
  assert.equal(completeTaskDecision(current.map((row) => ({
    ...row, inclusion: row.entityId === "S1" ? "active" : "excluded",
  }))), "complete");
});

test("обновление строки не затирает несохранённый комментарий", () => {
  const draft = { conclusion: "Черновик", comment: "Не сохранено" };
  const row = { conclusion: "", comment: "" };
  const fresh = { conclusion: "С сервера", comment: "Тоже с сервера" };
  assert.equal(nextWorkDraft(draft, row, fresh, false), draft);
  assert.deepEqual(nextWorkDraft(draft, row, fresh, true), { conclusion: fresh.conclusion, comment: fresh.comment });
  assert.deepEqual(nextWorkDraft(row, row, fresh, false), { conclusion: fresh.conclusion, comment: fresh.comment });
});

test("выбор одного подпроцесса не добавляет группирующую строку родителя", () => {
  const rows: WorkNode[] = [
    { ...node("g", "process", "P1", "P1"), workUnit: false },
    { ...node("s", "subprocess", "S1", "P1"), workUnit: true, parentName: "Платежи" },
  ];
  const [row] = assessmentRows(rows);
  assert.equal(assessmentRows(rows).length, 1);
  assert.equal(row.entityId, "S1");
  assert.equal(row.parentName, "Платежи");
  assert.equal(taskProgress(rows).active, 1);
});

test("внеплановый результат не входит в годовой прогресс", () => {
  const annual = { kind: "annual" as const, rows: [{ inclusion: "active" as const, workState: "completed" as const, workUnit: true }] };
  const extra = { kind: "unscheduled" as const, rows: [{ inclusion: "active" as const, workState: "not_started" as const, workUnit: true }] };
  assert.equal(countsTowardAnnual("unscheduled"), false);
  assert.deepEqual(annualTotals([annual, extra]), { active: 1, completed: 1 });
});

test("пустое задание не завершено на 100, просрочка не подменяет статус и год", () => {
  assert.equal(completeTaskDecision([]), "open");
  assert.equal(completeTaskDecision([{ inclusion: "excluded", workState: "completed", workUnit: true }]), "cancel-instead");
  assert.equal(taskProgress([{ inclusion: "excluded", workState: "completed", workUnit: true }]).percent, null);
  assert.equal(isOverdue("issued", "2026-11-01", "2026-11-11"), true);
  assert.equal(isOverdue("completed", "2026-11-01", "2026-11-11"), false);
  assert.deepEqual(dueChangePlan(2026, "2027-01-20", "2026-11-11", "перенос"), { ok: true, year: 2026 });
});

test("повтор сети не создаёт второе задание, новое параллельное требует подтверждения", () => {
  assert.equal(parallelDecision({ sameRequest: true, overlaps: 2, confirm: false }), "idempotent");
  assert.equal(parallelDecision({ sameRequest: false, overlaps: 1, confirm: false }), "confirm");
  assert.equal(parallelDecision({ sameRequest: false, overlaps: 1, confirm: true }), "allow");
});

test("снимок хранит прежний уровень риска", () => {
  const drift = levelDrift(
    [{ id: "R", name: "Отказ", levelBefore: "Высокий", levelAfter: "Средний" }],
    [{ id: "R", name: "Отказ сегодня", levelBefore: "Низкий", levelAfter: "Низкий" }],
  );
  assert.equal(drift[0].was, "Высокий → Средний");
  assert.equal(drift[0].now, "Низкий → Низкий");
});

function node(id: string, entityKind: "process" | "subprocess", entityId: string, parentProcessId: string): WorkNode {
  return { id, entityKind, entityId, parentProcessId, name: entityId, workUnit: true, inclusion: "active", workState: "not_started" };
}
