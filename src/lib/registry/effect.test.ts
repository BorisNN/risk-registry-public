import assert from "node:assert/strict";
import test from "node:test";
import { effectiveAfter } from "./effect.ts";

test("нерезультативный контроль не снижает остаточный риск", () => {
  const applied = effectiveAfter("Высокий", "Низкий", ["Нерезультативный"]);
  assert.equal(applied.level, "Высокий");
});

test("частичный контроль снижает не больше чем на ступень", () => {
  assert.equal(effectiveAfter("Высокий", "Низкий", ["Частично результативный"]).level, "Средний");
  assert.equal(effectiveAfter("Средний", "Низкий", ["Частично результативный"]).level, "Низкий");
});

test("результативный контроль принимает заявленное снижение", () => {
  assert.equal(effectiveAfter("Высокий", "Низкий", ["Результативный", "Нерезультативный"]).level, "Низкий");
});

test("без оценки остаётся заявленный уровень", () => {
  assert.equal(effectiveAfter("Высокий", "Средний", ["", "ещё не смотрели"]).level, "Средний");
});
