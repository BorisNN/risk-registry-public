import assert from "node:assert/strict";
import { test } from "node:test";
import { resolveCardTarget, resolveRelatedCardTarget } from "./card-target.ts";

function target(path: string) {
  const { pathname, searchParams } = new URL(path, "https://registry.test");
  return resolveCardTarget(pathname, searchParams);
}

test("record deep links retain the type and exact identifier", () => {
  assert.deepEqual(target("/controls/CTRL-9"), { kind: "control", id: "CTRL-9" });
  assert.deepEqual(target("/kri/KRI-2"), { kind: "kri", id: "KRI-2" });
  assert.deepEqual(target("/processes/PR-1?sub=SUB-3"), { kind: "process", id: "PR-1", focus: "SUB-3" });
  assert.deepEqual(target("/plan/lines/23"), { kind: "line", id: "23" });
  assert.deepEqual(target("/assets?card=it%3AIT-4"), { kind: "asset", id: "it:IT-4" });
  assert.deepEqual(target("/incidents?card=INC-1"), { kind: "incident", id: "INC-1" });
  assert.deepEqual(target("/acceptances?card=AC-4"), { kind: "acceptance", id: "AC-4" });
  assert.deepEqual(target("/stress?run=19"), { kind: "stressRun", id: "19" });
  assert.deepEqual(target("/bcp?id=4&process=PR-1"), { kind: "bcp", id: "4" });
  assert.deepEqual(target("/bia?id=4"), { kind: "biaVersion", id: "4" });
});

test("plain registries, new-record routes and report links keep their navigation", () => {
  for (const path of [
    "/risks",
    "/risks/new?process=PR-1",
    "/audits/new",
    "/incidents",
    "/assets?filter=it",
    "/reports/0420721?card=X",
    "/bcp?id=NaN",
    "/risks/%E0",
  ]) {
    assert.equal(target(path), undefined, path);
  }
});

test("the same record URL opens in a dialog only from an explicit relationship", () => {
  const params = new URLSearchParams();
  for (const [path, kind, id] of [
    ["/processes/PR-PAY", "process", "PR-PAY"],
    ["/risks/RS-0002", "risk", "RS-0002"],
    ["/recommendations/REC-1", "recommendation", "REC-1"],
  ]) {
    assert.equal(resolveRelatedCardTarget(undefined, path, params), undefined);
    assert.equal(resolveRelatedCardTarget("page", path, params), undefined);
    assert.deepEqual(resolveRelatedCardTarget("related", path, params), { kind, id });
  }
});

test("связи самооценки разрешаются в карточки по точному типу и ID", () => {
  for (const [path, kind, id] of [
    ["/risks/R-1", "risk", "R-1"],
    ["/controls/C-1", "control", "C-1"],
    ["/assets?card=it%3AA-1", "asset", "it:A-1"],
    ["/assets?card=os%3AA-1", "asset", "os:A-1"],
    ["/kri?card=K-1", "kri", "K-1"],
  ]) {
    const { pathname, searchParams } = new URL(path, "https://registry.test");
    assert.deepEqual(resolveRelatedCardTarget("related", pathname, searchParams), { kind, id });
  }
});
