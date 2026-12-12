import assert from "node:assert/strict";
import test from "node:test";
import { summarizeWorkplace } from "./workplace-analytics.ts";

test("сравнивает сохранённые уровни и отдельно учитывает пропуски", () => {
  const stats = summarizeWorkplace([
    { id: "1", levelBefore: "Критический", levelAfter: "Низкий" },
    { id: "2", levelBefore: "Средний", levelAfter: "Средний" },
    { id: "3", levelBefore: "Низкий", levelAfter: "Высокий" },
    { id: "4", levelBefore: "", levelAfter: "Низкий" },
    { id: "5", levelBefore: "Высокий", levelAfter: "Не оценено" },
    { id: "6", levelBefore: "Высокий", levelAfter: "" },
  ], null);
  assert.deepEqual(stats.change, { lower: 1, same: 1, higher: 1, unknown: 3 });
  assert.deepEqual(stats.residual.map(({ count }) => count), [0, 1, 1, 2, 2]);
  assert.equal(stats.controls, null);
});

test("считает уникальные риски и контроли, учитывает отрицательную оценку при снижении риска", () => {
  const risk = { id: "1", levelBefore: "Высокий", levelAfter: "Низкий" };
  const failed = { id: "a", riskId: "1", surResult: "Результативный", auditResult: "Нерезультативный" };
  const stats = summarizeWorkplace([risk, risk, { ...risk, id: "2" }], [
    failed, failed, { ...failed, riskId: "2" }, { ...failed, id: "b" },
    { ...failed, id: "c", surResult: "Частично результативный", auditResult: "" },
    { ...failed, id: "d", auditResult: "" },
    { ...failed, id: "e", surResult: "", auditResult: "Не оценён" },
    { ...failed, id: "f", riskId: "вне периметра" },
  ]);
  assert.equal(stats.riskCount, 2);
  assert.equal(stats.change.lower, 2);
  assert.deepEqual(stats.controls, { total: 5, counts: { works: 1, partial: 1, failed: 2, none: 1 }, risksWithFailedControls: 2 });
});

test("различает отсутствие связанных контролей и отсутствие оценок", () => {
  const risk = { id: "1", levelBefore: "", levelAfter: "" };
  assert.equal(summarizeWorkplace([risk], []).controls?.total, 0);
  const stats = summarizeWorkplace([risk], [{ id: "a", riskId: "1", surResult: "", auditResult: "" }]);
  assert.equal(stats.controls?.total, 1);
  assert.equal(stats.controls?.counts.none, 1);
});
