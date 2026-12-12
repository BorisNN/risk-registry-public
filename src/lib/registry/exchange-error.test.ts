import assert from "node:assert/strict";
import test from "node:test";
import { exchangeError, responseFor } from "./exchange-error.ts";

test("явный статус обмена сохраняется", () => {
  const mapped = responseFor(exchangeError(413, "Тело запроса больше 2 МБ"));
  assert.equal(mapped.status, 413);
  assert.equal(mapped.message, "Тело запроса больше 2 МБ");
});

test("отказ роли остаётся 403 с понятным текстом", () => {
  const mapped = responseFor(new Error("Для вашей роли это действие закрыто"));
  assert.equal(mapped.status, 403);
  assert.match(mapped.message, /роли/);
});

test("деловая проверка — 400", () => {
  const mapped = responseFor(new Error("Укажите название риска"));
  assert.equal(mapped.status, 400);
  assert.match(mapped.message, /название/);
});

test("текст базы не уходит вызывающей системе", () => {
  const mapped = responseFor(new Error('duplicate key value violates unique constraint "risks_pkey"'));
  assert.equal(mapped.status, 500);
  assert.equal(mapped.message, "Обмен не выполнен");
  assert.doesNotMatch(mapped.message, /duplicate|risks_pkey/);
});
