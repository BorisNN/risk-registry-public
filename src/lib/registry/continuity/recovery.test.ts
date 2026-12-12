import assert from "node:assert/strict";
import test from "node:test";
import { canonicalPlanKind } from "./kind.ts";
import { recoveryOutlook } from "./recovery.ts";

test("ОНиВД и BCP — один вид, DR остаётся отдельно", () => {
  assert.equal(canonicalPlanKind("ONIVD"), "BCP");
  assert.equal(canonicalPlanKind("ОНиВД"), "BCP");
  assert.equal(canonicalPlanKind("BCP"), "BCP");
  assert.equal(canonicalPlanKind("DR"), "DR");
  assert.throws(() => canonicalPlanKind("другой"), /тип плана/);
});

test("общий срок не подменяется минимумом локальных ЦВВ", () => {
  const missing = recoveryOutlook([
    { id: "a", title: "Остановить приём", after: [], parallelGroup: "", minutes: null, resource: "" },
    { id: "b", title: "Поднять резерв", after: ["a"], parallelGroup: "", minutes: 20, resource: "" },
  ]);
  assert.equal(missing.possible, false);
  assert.equal(missing.minutes, null);
  assert.match(missing.reason, /невозможен/);

  const clash = recoveryOutlook([
    { id: "a", title: "Площадка А", after: [], parallelGroup: "", minutes: 30, resource: "зал" },
    { id: "b", title: "Площадка Б", after: [], parallelGroup: "", minutes: 10, resource: "зал" },
  ]);
  assert.equal(clash.possible, false);
  assert.equal(clash.minutes, null);
  assert.equal(clash.conflicts.length, 1);

  const chain = recoveryOutlook([
    { id: "a", title: "Площадка А", after: [], parallelGroup: "", minutes: 30, resource: "зал" },
    { id: "b", title: "Площадка Б", after: ["a"], parallelGroup: "", minutes: 10, resource: "зал" },
  ]);
  assert.equal(chain.possible, true);
  assert.equal(chain.minutes, 40);
  assert.deepEqual(chain.path, ["Площадка А", "Площадка Б"]);
});
