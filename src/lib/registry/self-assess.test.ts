import assert from "node:assert/strict";
import test from "node:test";
import {
  WINDOW_EDIT_CREATES_PERIOD,
  assessedOnEffect,
  attentionOf,
  canComplete,
  coverageNote,
  driftOf,
  exclusionNeedsReason,
  filterRegistry,
  legacyDateCompletesPeriod,
  nextWorkState,
  planInclude,
  summarize,
  transitionError,
  versionGate,
  type AssessAttention,
} from "./self-assess.ts";

test("процессы и подпроцессы не склеиваются в один счётчик", () => {
  const summary = summarize([
    { entityKind: "process", inclusion: "active", workState: "completed" },
    { entityKind: "process", inclusion: "active", workState: "not_started" },
    { entityKind: "subprocess", inclusion: "active", workState: "completed" },
  ], 5);
  assert.equal(summary.processes, 2);
  assert.equal(summary.subprocessUnits, 1);
  assert.equal(summary.nestedSubprocesses, 5);
  assert.equal(summary.units, 3);
  assert.notEqual(summary.units, summary.processes + summary.nestedSubprocesses);
  assert.equal(summary.completed, 2);
});

test("повторное включение не создаёт вторую активную строку", () => {
  const existing = [
    { entityKind: "process" as const, entityId: "P-1", inclusion: "active" as const },
    { entityKind: "process" as const, entityId: "P-2", inclusion: "excluded" as const },
  ];
  const plan = planInclude(existing, [
    { kind: "process", id: "P-1" },
    { kind: "process", id: "P-1" },
    { kind: "process", id: "P-2" },
    { kind: "process", id: "P-3" },
  ]);
  assert.deepEqual(plan.map((item) => [item.id, item.action]), [
    ["P-1", "skip"],
    ["P-2", "reinclude"],
    ["P-3", "insert"],
  ]);
});

test("повтор запроса при устаревшей версии не дублирует уже включённое", () => {
  assert.equal(versionGate(3, 3, false), "apply");
  assert.equal(versionGate(2, 3, true), "idempotent");
  assert.equal(versionGate(2, 3, false), "conflict");
});

test("просмотр не начинает работу, сохранение и завершение разделены", () => {
  assert.equal(nextWorkState("view", "not_started"), "not_started");
  assert.equal(assessedOnEffect("view", "process"), "none");
  assert.equal(nextWorkState("start", "not_started"), "in_progress");
  assert.equal(assessedOnEffect("start", "process"), "none");
  assert.equal(nextWorkState("save", "not_started"), "in_progress");
  assert.equal(assessedOnEffect("save", "process"), "none");
  assert.equal(transitionError("save", "completed", "active"), "Завершённый результат не переписывается. Нужен явный пересмотр");
  assert.equal(canComplete("  "), false);
  assert.equal(canComplete("Рассмотрено"), true);
  assert.equal(nextWorkState("complete", "in_progress"), "completed");
  assert.equal(assessedOnEffect("complete", "process"), "shift-process");
  assert.equal(assessedOnEffect("complete", "subprocess"), "none");
  assert.equal(transitionError("revise", "in_progress", "active"), "Пересмотр доступен только для завершённой строки");
  assert.equal(nextWorkState("revise", "completed"), "in_progress");
});

test("окно самооценки и старая дата не подменяют период", () => {
  assert.equal(WINDOW_EDIT_CREATES_PERIOD, false);
  assert.equal(legacyDateCompletesPeriod(), false);
});

test("исключение начатой строки требует основание и не стирает класс результата", () => {
  assert.equal(exclusionNeedsReason("not_started"), false);
  assert.equal(exclusionNeedsReason("in_progress"), true);
  assert.equal(exclusionNeedsReason("completed"), true);
});

test("заполненность не рисует прогресс, система не становится ошибкой", () => {
  const flags = attentionOf({
    inclusion: "active",
    workState: "not_started",
    sourceState: "active",
    owner: "Орлова",
    hasAnyUnit: true,
    relation: "member",
    riskCount: 2,
    controlCount: 1,
    periodDue: "2026-12-01",
    today: "2026-11-11",
  });
  assert.deepEqual(flags, []);
  const manual = attentionOf({
    inclusion: "active",
    workState: "in_progress",
    sourceState: "active",
    owner: "",
    hasAnyUnit: true,
    relation: "none",
    riskCount: 0,
    controlCount: 0,
    periodDue: "2026-11-01",
    today: "2026-11-11",
  });
  assert.deepEqual(manual.map((item) => item.tone), ["required", "advice", "overdue", "advice", "advice"]);
  assert.equal(manual.some((item) => item.text.includes("систем")), false);
  const otherUnit = attentionOf({
    inclusion: "active",
    workState: "not_started",
    sourceState: "active",
    owner: "Орлова",
    hasAnyUnit: true,
    relation: "none",
    riskCount: 1,
    controlCount: 1,
    periodDue: "",
    today: "2026-11-11",
  });
  assert.equal(otherUnit.some((item) => item.text === "Подразделение не указано"), false);
  assert.equal(otherUnit[0]?.text, "Нет связи с выбранным подразделением");
});

test("завершённый снимок не подменяется текущими связями", () => {
  const drift = driftOf(
    { risks: [{ id: "R-1", name: "Было" }], controls: [], systems: [], subprocesses: [], capturedAt: "2026-10-01" },
    { risks: [{ id: "R-2", name: "Стало" }], controls: [{ id: "C-1", name: "Новый" }] },
  );
  assert.deepEqual(drift.removedRisks, [{ id: "R-1", name: "Было" }]);
  assert.deepEqual(drift.addedRisks, [{ id: "R-2", name: "Стало" }]);
  assert.equal(drift.addedRisks.some((item) => item.id === "R-2" && item.name === "Было"), false);
  const hidden = driftOf(
    { risks: [{ id: "R-1", name: "Было" }], controls: [], systems: [], subprocesses: [], capturedAt: "2026-10-01" },
    null,
  );
  assert.equal(hidden.currentHidden, true);
  assert.deepEqual(hidden.addedRisks, []);
});

test("фильтр таблицы не выкидывает строки из состава", () => {
  const rows = [
    row("Платежи", "active", "not_started", []),
    row("Кадры", "active", "completed", [{ tone: "advice", text: "Нет связанных рисков" }]),
    row("Архив", "excluded", "completed", []),
  ];
  const filtered = filterRegistry(rows, { query: "плат", status: "active", attention: "all" });
  assert.equal(filtered.shown.length, 1);
  assert.equal(filtered.activeTotal, 2);
  assert.equal(rows.length, 3);
  const overdue = filterRegistry(rows, { query: "", status: "active", attention: "advice" });
  assert.equal(overdue.shown.length, 1);
  assert.equal(overdue.activeTotal, 2);
});

test("покрытие подпроцесса объясняется, а не имитируется", () => {
  assert.match(coverageNote("process"), /своего статуса самооценки не имеют/);
  assert.match(coverageNote("subprocess"), /включен явно|включён явно/);
});

function row(
  name: string,
  inclusion: "active" | "excluded",
  workState: "not_started" | "in_progress" | "completed",
  attention: AssessAttention[],
) {
  return { name, code: "", path: name, owner: "", entityId: name, inclusion, workState, attention };
}
