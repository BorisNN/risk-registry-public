import assert from "node:assert/strict";
import test from "node:test";
import { blankRisk } from "./draft.ts";
import { subprocessPath } from "./format.ts";

test("новый риск самооценки — черновик без подставленной оценки", () => {
  const risk = blankRisk();
  assert.equal(risk.status, "Черновик");
  assert.equal(risk.levelBefore, "Не оценено");
  assert.equal(risk.levelAfter, "Не оценено");
});

test("путь подпроцесса включает код и 32 уровня", () => {
  const processes = [{ id: "PR-1", name: "Платежи" }];
  const rows = Array.from({ length: 32 }, (_, index) => ({
    id: `S${index}`,
    parentId: "PR-1",
    parentSubId: index === 0 ? "" : `S${index - 1}`,
    name: `Уровень ${index + 1}`,
    code: index === 31 ? "OIS-1" : "",
  }));
  const path = subprocessPath(rows, processes, "S31");
  assert.match(path, /^OIS-1 · Платежи › Уровень 1 › /);
  assert.match(path, /Уровень 32$/);
  assert.equal(path.split(" › ").length, 33);
});
