import assert from "node:assert/strict";
import { test } from "node:test";
import {
  PLACES,
  REGISTRIES,
  dependentWarning,
  existingStep,
  identityAfterSave,
  isDraftKey,
  isServerId,
  keepStamp,
  makeDraftKey,
  makeRequestKey,
  nameHints,
  planRelatedSave,
  riskLinkScope,
  shouldMergeByName,
} from "./related-card.ts";

test("a saved source links atomically and does not rewrite itself", () => {
  assert.deepEqual(planRelatedSave(true), { mode: "save-and-link", touchesSource: false });
  assert.deepEqual(planRelatedSave(false), { mode: "local-draft", touchesSource: false });
});

test("draft keys are not server ids and retries keep one identity", () => {
  const draft = makeDraftKey();
  const request = makeRequestKey();
  assert.equal(isDraftKey(draft), true);
  assert.equal(isServerId(draft), false);
  assert.equal(isServerId("RS-12"), true);
  assert.match(request, /^[A-Za-z0-9_-]{8,80}$/);
  assert.equal(identityAfterSave("", "RS-4"), "RS-4");
  assert.equal(identityAfterSave("RS-4", "RS-4"), "RS-4");
  assert.throws(() => identityAfterSave("RS-4", "RS-5"));
});

test("a dirty card does not adopt a newer server stamp", () => {
  assert.equal(keepStamp("v1", "v2", true), "v1");
  assert.equal(keepStamp("v1", "v2", false), "v2");
});

test("the same object in the stack is reused", () => {
  const steps = [
    { kind: "process", id: "PR-1" },
    { kind: "risk", id: "", draftKey: "draft-a" },
    { kind: "control", id: "CTRL-1" },
  ];
  assert.equal(existingStep(steps, { kind: "risk", draftKey: "draft-a" }), 1);
  assert.equal(existingStep(steps, { kind: "control", id: "CTRL-1" }), 2);
  assert.equal(existingStep(steps, { kind: "risk", id: "RS-9" }), -1);
});

test("equal names are hints, not a merge", () => {
  const rows = [
    { id: "RS-1", name: "Сбой платежей" },
    { id: "RS-2", name: "Иной сбой" },
  ];
  assert.deepEqual(nameHints("сбой платежей", rows).map((row) => row.id), ["RS-1"]);
  assert.equal(shouldMergeByName(), false);
});

test("risk scope does not follow the resource picker", () => {
  const scope = riskLinkScope("SUB-2", "SUB-9");
  assert.equal(scope.subprocessId, "SUB-2");
  assert.equal(scope.ignoresResourceScope, true);
});

test("cancelling a source names dependent drafts", () => {
  assert.equal(dependentWarning(0), null);
  assert.match(dependentWarning(2) ?? "", /2/);
});

test("every inventoried place has a decision", () => {
  const ids = new Set<string>();
  for (const place of PLACES) {
    assert.equal(ids.has(place.id), false, place.id);
    ids.add(place.id);
    assert.ok(place.file && place.from && place.to && place.relation && place.reason, place.id);
    assert.ok(place.decision === "unify" || place.decision === "keep");
  }
  assert.ok(PLACES.length >= 20);
  for (const row of REGISTRIES) assert.ok(row.open && row.note);
});
