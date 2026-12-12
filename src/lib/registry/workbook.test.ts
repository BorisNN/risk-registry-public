import assert from "node:assert/strict";
import test from "node:test";
import { columnValue, mergeField } from "./workbook.ts";

test("пустая ячейка очищает поле, отсутствующий столбец сохраняет", () => {
  const row = { Описание: "", Владелец: "Петров" };
  assert.deepEqual(columnValue(row, "Описание"), { seen: true, value: "" });
  assert.deepEqual(columnValue(row, "Направление"), { seen: false, value: "" });
  assert.equal(mergeField(row, "было", "Описание"), "");
  assert.equal(mergeField(row, "финансы", "Направление"), "финансы");
  assert.equal(mergeField(row, "старый", "Владелец"), "Петров");
});

test("CSV сохраняет текст и обезвреживает формулы в заголовках и данных", async () => {
  const { gridsToCsv, parseCsvTable } = await import("./workbook.ts");
  const cells = ['=1+1', '+1', '-1', '@x', 'a;b', 'a"b', 'a\nb'];
  const csv = gridsToCsv([{ name: "Риски", columns: cells, rows: [cells] }]);
  const expected = ["'=1+1", "'+1", "'-1", "'@x", ...cells.slice(4)];
  assert.deepEqual(parseCsvTable(csv.slice(csv.indexOf("\n") + 1)).slice(0, 2), [expected, expected]);
});
