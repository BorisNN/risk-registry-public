import assert from "node:assert/strict";
import test from "node:test";
import { limitComparison } from "./stress-compare.ts";

test("нет лимита — сравнение не выполнено, а не «в пределах»", () => {
  assert.equal(limitComparison(false, false, false), "Сравнение не выполнено");
  assert.equal(limitComparison(false, null, true), "Сравнение не выполнено");
  assert.equal(limitComparison(true, null, false), "Сравнение не выполнено");
  assert.match(limitComparison(true, false, true), /В пределах лимита/);
  assert.match(limitComparison(true, false, true), /Экспертная/);
  assert.equal(limitComparison(true, true, false), "Лимит нарушен");
});
