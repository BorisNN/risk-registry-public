import assert from "node:assert/strict";
import test from "node:test";
import { biaGate } from "./bia-gate.ts";

const processes = [
  { id: "A", name: "Без кода", code: "" },
  { id: "B", name: "С кодом", code: "ТП-1" },
];

test("процесс без кода не блокирует другой процесс", () => {
  const gate = biaGate({
    canAuthor: true,
    selectedId: "B",
    processes,
    rows: [],
  });
  assert.equal(gate.banner, null);
  assert.deepEqual(gate.foreignMissing.map((item) => item.id), ["A"]);
});

test("у выбранного процесса без кода ссылка ведёт к нему", () => {
  const gate = biaGate({ canAuthor: true, selectedId: "A", processes, rows: [{ id: 4, processId: "B", status: "draft" }] });
  assert.equal(gate.banner?.code, "no-code");
  assert.equal(gate.banner?.processId, "A");
});

test("незавершённую оценку можно открыть, чужое действие не предлагается без права", () => {
  const draft = biaGate({
    canAuthor: true,
    selectedId: "B",
    processes,
    rows: [{ id: 9, processId: "B", status: "draft" }],
  });
  assert.equal(draft.banner?.code, "open-draft");
  assert.equal(draft.banner?.draftId, 9);
  const reader = biaGate({ canAuthor: false, processes, rows: [] });
  assert.equal(reader.banner?.code, "no-author");
  assert.match(reader.banner?.body ?? "", /чтения/);
});
