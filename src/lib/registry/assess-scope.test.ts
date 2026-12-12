import assert from "node:assert/strict";
import test from "node:test";
import {
  canSeeRecord,
  filterAssess,
  groupCatalogHits,
  linkConfirm,
  matchesQuery,
  openPlan,
  relationText,
  unitRelation,
  type AssessRecord,
  type AssessUser,
} from "./assess-scope.ts";

const user: AssessUser = { id: "u1", label: "Орлова", email: "orlova@example.com", unitIds: ["OU-K"] };

function process(patch: Partial<AssessRecord> = {}): AssessRecord {
  return {
    kind: "process",
    id: "PR-1",
    parentId: "",
    name: "Проведение платежей",
    code: "PAY",
    path: "Проведение платежей",
    owner: "Другой",
    createdBy: "other",
    assessedOn: "2026-10-01",
    prevAssessedOn: "",
    riskCount: 1,
    controlCount: 1,
    systemCount: 1,
    relations: [{ unitId: "OU-K", relation: "member" }],
    ...patch,
  };
}

function sub(patch: Partial<AssessRecord> = {}): AssessRecord {
  return {
    kind: "subprocess",
    id: "SPR-1",
    parentId: "PR-1",
    name: "Подтверждение",
    code: "PAY-2",
    path: "Проведение платежей › Подтверждение",
    owner: "Другой",
    createdBy: "other",
    assessedOn: "",
    prevAssessedOn: "",
    riskCount: 0,
    controlCount: 0,
    systemCount: 0,
    relations: [{ unitId: "OU-K", relation: "member" }],
    ...patch,
  };
}

test("поиск не зависит от регистра и лишних пробелов и различает одноимённые id", () => {
  const row = process();
  assert.equal(matchesQuery(row, "  ПЛАТЕЖ  "), true);
  assert.equal(matchesQuery(row, "pay-2"), false);
  assert.equal(matchesQuery(sub(), "pay-2"), true);
  const sameName = [process({ id: "PR-1" }), process({ id: "PR-9", code: "OTHER", relations: [] })];
  const hits = filterAssess({ records: sameName, user, orgWide: true, scope: "org", unitId: "OU-K", query: "платеж", limit: 10 }).hits;
  assert.deepEqual(hits.map((item) => item.id), ["PR-1", "PR-9"]);
});

test("локальная область берёт только явную связь и не подменяет её участием", () => {
  const parent = process({ relations: [] });
  const child = sub();
  assert.equal(unitRelation([], "OU-K"), "none");
  const local = filterAssess({
    records: [parent, child],
    user,
    orgWide: false,
    scope: "unit",
    unitId: "OU-K",
    query: "",
    limit: 10,
  });
  assert.deepEqual(local.hits.map((item) => item.id), ["SPR-1"]);
  assert.equal(local.hits[0]?.path.includes("Проведение платежей"), true);
});

test("без подразделения локальный режим не показывает чужой список", () => {
  const outsider = process({ relations: [{ unitId: "OU-X", relation: "primary" }], createdBy: "other", owner: "Чужой" });
  const local = filterAssess({
    records: [outsider],
    user: { ...user, unitIds: [] },
    orgWide: false,
    scope: "unit",
    unitId: "",
    query: "",
    limit: 10,
  });
  assert.equal(local.hits.length, 0);
});

test("вся организация не раскрывает объект вне прав", () => {
  const hidden = process({ relations: [{ unitId: "OU-X", relation: "member" }] });
  const own = process({ id: "PR-OWN", createdBy: "u1", relations: [] });
  assert.equal(canSeeRecord(hidden, user, false, [hidden]), false);
  const org = filterAssess({
    records: [hidden, own],
    user,
    orgWide: false,
    scope: "org",
    unitId: "OU-K",
    query: "",
    limit: 10,
  });
  assert.deepEqual(org.hits.map((item) => item.id), ["PR-OWN"]);
});

test("ограничение выдачи просит уточнить запрос", () => {
  const records = [process({ id: "PR-1" }), process({ id: "PR-2", name: "Платежи два" })];
  const result = filterAssess({ records, user, orgWide: true, scope: "org", unitId: "", query: "платеж", limit: 1 });
  assert.equal(result.truncated, true);
  assert.equal(result.hits.length, 1);
});

test("подпроцесс процесса подразделения находится вместе с родителем", () => {
  const parent = process();
  const child = sub({ relations: [] });
  const local = filterAssess({
    records: [parent, child],
    user,
    orgWide: true,
    scope: "unit",
    unitId: "OU-K",
    query: "подтверждение",
    limit: 10,
  });
  assert.equal(local.hits[0]?.id, "SPR-1");
  assert.equal(local.hits[0]?.relation, "context");
});
test("подпроцесс без родителя в выдаче не пропадает из каталога", () => {
  const grouped = groupCatalogHits([
    { kind: "process" as const, id: "PR-1", parentId: "", name: "Платежи", path: "Платежи" },
    { kind: "subprocess" as const, id: "SPR-1", parentId: "PR-1", name: "Проверка", path: "Платежи › Проверка" },
    { kind: "subprocess" as const, id: "SPR-9", parentId: "PR-9", name: "Подтверждение", path: "Проведение платежей › Подтверждение" },
  ]);
  assert.deepEqual(grouped.branches.map((item) => [item.process.id, item.children.map((child) => child.id)]), [["PR-1", ["SPR-1"]]]);
  assert.equal(grouped.loose[0]?.parentId, "PR-9");
  assert.equal(grouped.loose[0]?.children[0]?.id, "SPR-9");
});
test("открытие и повторная связь не назначают ответственность", () => {
  assert.deepEqual(openPlan(), { assignsOwner: false, writesUnitLink: false, stampsAssessment: false });
  assert.equal(unitRelation([{ unitId: "OU-K", relation: "primary" }], "OU-K"), "primary");
  assert.match(relationText("member", "Казначейство"), /Участвует подразделение/);
  assert.match(linkConfirm("subprocess", "Подтверждение", "Платежи › Подтверждение", "Казначейство"), /не ответственность за весь/);
});
