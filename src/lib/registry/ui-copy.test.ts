import assert from "node:assert/strict";
import test from "node:test";
import { qualityLabel, reportLinks } from "./ui-copy.ts";

test("ссылка отчёта берётся из метаданных, агрегат остаётся текстом", () => {
  const links = reportLinks("matrix", [["R-1", "Отказ", "Высокий", "Средний", "Нет контролей", "", "Нет индикаторов"]]);
  assert.deepEqual(links[0][0], { kind: "risk", id: "R-1" });
  assert.equal(links[0][4], null);
  const infra = reportLinks("infra", [["Платежи", "ИТ-система", "АБС", "Иванов", ""]]);
  assert.deepEqual(infra[0], [null, null, null, null, null]);
  const map = reportLinks("map", [["P-1", "Платежи", "Иванов", "S-9", "Проверка"]]);
  assert.deepEqual(map[0][3], { kind: "process", id: "P-1", focus: "S-9" });
  const orphan = reportLinks("orphans", [["ИТ без процесса", "IT-1", "Шлюз"]]);
  assert.equal(orphan[0][1], null);
});

test("технический код качества не показывается сырым и готовая подпись не переводится повторно", () => {
  assert.equal(qualityLabel("owner"), "Владелец");
  assert.equal(qualityLabel("Владелец"), "Владелец");
  assert.equal(qualityLabel("unknown_code"), "Реквизит");
});
