import assert from "node:assert/strict";
import test from "node:test";
import { classifyOwnerTexts, directoryConnection, parseDirectorySnapshot, planDirectorySync, previewRoleGrant, type EmployeeRow } from "./directory.ts";
import { DIRECTORY_SAMPLE } from "./directory-sample.ts";

const local = (id: string, name: string, unit = "", email = ""): EmployeeRow => ({
  id, name, unit, email, title: "", active: true, provider: "local", externalKey: "", managerEmployeeId: "",
});

test("каталог без параметров не подключён и не показывает секрет", () => {
  const secret = "directory-token-secret";
  const status = directoryConnection({ DIRECTORY_TOKEN: secret });
  assert.equal(status.status, "unconfigured");
  assert.equal(status.title, "Подключение не настроено");
  assert.equal(status.live, false);
  assert.equal(JSON.stringify(status).includes(secret), false);
  assert.equal(status.missing.some((item) => item.includes("Адрес чтения каталога")), true);
});

test("переименование сохраняет id, однофамильцы не сливаются", () => {
  const stored = [local("EMP-1", "Иванов Иван", "СУР", "ivanov@corp.test")];
  const plan = planDirectorySync(stored, [
    { externalKey: "ad-1", name: "Иванов Иван Петрович", email: "ivanov@corp.test", title: "Аналитик", unitName: "СУР", unitExternalKey: "ou-sur", managerExternalKey: "", active: true, issuer: "", subject: "" },
    { externalKey: "ad-2", name: "Иванов Иван Петрович", email: "other@corp.test", title: "", unitName: "ИТ", unitExternalKey: "ou-it", managerExternalKey: "", active: true, issuer: "", subject: "" },
  ], { provider: "file", authoritative: false });
  assert.equal(plan.actions.find((item) => item.op === "link") && (plan.actions.find((item) => item.op === "link") as { id: string }).id, "EMP-1");
  assert.equal(plan.actions.some((item) => item.op === "create"), true);
  assert.equal(plan.distinguished.length, 1);
  assert.equal(plan.blocked.length, 0);
});

test("два локальных однофамильца не связываются автоматически", () => {
  const stored = [local("EMP-1", "Иванов", "СУР"), local("EMP-2", "Иванов", "СУР")];
  const plan = planDirectorySync(stored, [
    { externalKey: "ad-1", name: "Иванов", email: "", title: "", unitName: "СУР", unitExternalKey: "", managerExternalKey: "", active: true, issuer: "", subject: "" },
  ], { provider: "file", authoritative: false });
  assert.equal(plan.actions.some((item) => item.op === "link" || item.op === "update"), false);
  assert.equal(plan.blocked.length, 1);
});

test("полный снимок снимает отсутствующего с назначений и не трогает локального", () => {
  const stored: EmployeeRow[] = [
    { ...local("EMP-1", "Был в каталоге"), provider: "file", externalKey: "ad-old", active: true },
    local("EMP-2", "Локальный"),
  ];
  const full = planDirectorySync(stored, [], { provider: "file", authoritative: true });
  assert.deepEqual(full.actions.map((item) => item.op), ["disable"]);
  const partial = planDirectorySync(stored, [], { provider: "file", authoritative: false });
  assert.equal(partial.actions.length, 0);
});

test("совпадение ФИО не записывается, пока его не подтвердили", () => {
  const report = classifyOwnerTexts([
    { entity: "process", id: "P-1", field: "owner", raw: "Иванов", employeeId: "" },
    { entity: "risk", id: "R-1", field: "owner", raw: "Иванов", employeeId: "" },
    { entity: "kri", id: "K-1", field: "owner", raw: "Петров", employeeId: "EMP-9" },
  ], [{ id: "EMP-1", name: "Иванов" }, { id: "EMP-2", name: "Иванов" }]);
  assert.equal(report.linked, 1);
  assert.equal(report.ambiguous.length, 2);
  assert.equal(report.unmatched.length, 0);
});

test("неподтверждённая группа и пустой состав никому не выдают право", () => {
  const empty = previewRoleGrant("sur", [], [{ userId: "u1", email: "a@corp.test", role: "owner", admin: false, profiles: [] }]);
  assert.equal(empty.grant.length, 0);
  const waiting = previewRoleGrant("it", ["new@corp.test"], []);
  assert.deepEqual(waiting.waiting, ["new@corp.test"]);
  assert.equal(waiting.grant.length, 0);
  const admin = previewRoleGrant("sur", ["admin@corp.test"], [{ userId: "u", email: "admin@corp.test", role: "owner", admin: true, profiles: [] }]);
  assert.equal(admin.grant.length, 0);
  assert.equal(admin.protected.length, 1);
});

test("снимок файла не притворяется Active Directory", () => {
  const snapshot = parseDirectorySnapshot({ people: [{ externalKey: "1", name: "Сидоров" }], authoritative: false });
  assert.equal(snapshot.provider, "file");
  assert.equal(snapshot.people[0]?.name, "Сидоров");
});

test("учебный каталог готов к замене снимком AD, Keycloak или Pyrus", () => {
  const snapshot = parseDirectorySnapshot(DIRECTORY_SAMPLE);
  assert.equal(snapshot.provider, "file");
  const keys = snapshot.people.map((person) => person.externalKey);
  assert.equal(new Set(keys).size, keys.length);
  const workers = snapshot.people.filter((person) => person.active && ["person:orlova", "person:sokolov", "person:volkov", "person:kuznetsova", "person:belov"].includes(person.externalKey));
  assert.equal(workers.every((person) => person.email.includes("@") && person.unitExternalKey.startsWith("ou:")), true);
  assert.equal(snapshot.people.some((person) => person.email === ""), true);
  assert.equal(snapshot.people.filter((person) => person.name === "Иванов Иван Петрович").length, 2);
  const plan = planDirectorySync([], snapshot.people, { provider: "file", authoritative: true });
  assert.equal(plan.blocked.length, 0);
  assert.equal(plan.distinguished.length, 1);
  assert.equal(snapshot.groups.length, 2);
});
