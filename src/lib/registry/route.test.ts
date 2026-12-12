import assert from "node:assert/strict";
import test from "node:test";
import { acceptanceGaps, classifyFileLink, materialAcceptanceChange, routeFinished, stageOpen, stageOutcome } from "./route.ts";

test("ссылка на файл отличает https, UNC и папку", () => {
  assert.equal(classifyFileLink("").value, "");
  assert.equal(classifyFileLink("https://files.example/risk/decision.pdf").kind, "https");
  assert.throws(() => classifyFileLink("https://files.example/risk/"), /папк/);
  assert.throws(() => classifyFileLink("https://files.example/folder"), /папк/);
  assert.equal(classifyFileLink("\\\\srv\\share\\decision.pdf").kind, "unc");
  assert.throws(() => classifyFileLink("\\\\srv\\share\\"), /папк/);
});

test("доступ по адресу сам по себе не считается проверкой", () => {
  const gaps = acceptanceGaps({ title: "Решение", number: "1", decidedOn: "2026-01-01", origin: "external", fileUrl: "https://files.example/a.pdf", riskIds: ["RS-1"], reviewOn: "2026-06-01", conditions: "лимит", indefinite: true });
  assert.ok(gaps.includes("ответственный из каталога"));
  assert.equal(gaps.includes("ссылка на файл"), false);
});

test("пустое место и наблюдатель не считаются согласованием", () => {
  assert.equal(stageOutcome([{ seat: "observer", status: "approved", active: true }], true, "one", 1), "empty");
  assert.equal(stageOutcome([{ seat: "approver", status: "pending", active: false }], true, "one", 1), "empty");
  assert.equal(stageOutcome([{ seat: "approver", status: "approved", active: true }, { seat: "observer", status: "pending", active: true }], true, "one", 1), "approved");
  assert.equal(stageOutcome([
    { seat: "approver", status: "approved", active: true },
    { seat: "approver", status: "pending", active: true },
  ], true, "quorum", 2), "pending");
  assert.equal(stageOutcome([{ seat: "expert", status: "approved", active: true }], false, "one", 1), "approved");
});

test("обязательный ранний этап блокирует следующий, параллельные нет", () => {
  const rules = [
    { position: 1, parallelGroup: "", mandatory: true, mode: "one", quorum: 1 },
    { position: 2, parallelGroup: "profile", mandatory: false, mode: "one", quorum: 1 },
    { position: 2, parallelGroup: "profile", mandatory: false, mode: "one", quorum: 1 },
    { position: 3, parallelGroup: "", mandatory: true, mode: "one", quorum: 1 },
  ];
  const open = new Map([[1, "approved"], [2, "skipped"]]);
  assert.equal(stageOpen(rules, 2, "profile", new Map()), false);
  assert.equal(stageOpen(rules, 2, "profile", new Map([[1, "approved"]])), true);
  assert.equal(stageOpen(rules, 3, "", new Map([[1, "pending"]])), false);
  assert.equal(stageOpen(rules, 3, "", open), true);
});

test("смена условий — новая версия, повтор сигнала не создаёт второе основание", () => {
  const changed = materialAcceptanceChange({ conditions: "лимит", decidedOn: "2026-01-01" }, { conditions: "другой", decidedOn: "2026-01-01" });
  assert.deepEqual(changed, ["условия"]);
  assert.equal(routeFinished([{ mandatory: true, outcome: "approved" }, { mandatory: false, outcome: "empty" }]), true);
  assert.equal(routeFinished([{ mandatory: true, outcome: "empty" }]), false);
});
