import assert from "node:assert/strict";
import test from "node:test";
import { parseRegistryDocument } from "./document.ts";

test("частичный документ версии 1 принимается", () => {
  const doc = parseRegistryDocument({ version: 1, risks: [{ id: "RS-1", name: "Срыв срока" }] });
  assert.equal(doc.version, 1);
  assert.equal(doc.risks.length, 1);
  assert.deepEqual(doc.processes, []);
  assert.deepEqual(doc.links.controlRisks, []);
});

test("другая версия и не-объект отклоняются", () => {
  assert.throws(() => parseRegistryDocument({ version: 2 }), /version: 1/);
  assert.throws(() => parseRegistryDocument([]), /объектом JSON/);
  assert.throws(() => parseRegistryDocument({ version: 1, controls: { name: "нет" } }), /controls: ожидался список/);
});

test("плохой код и подписи на входе", () => {
  assert.throws(() => parseRegistryDocument({ version: 1, risks: [{ id: "риск 1", name: "А" }] }), /Недопустимый код/);
  const doc = parseRegistryDocument({
    version: 1,
    acceptanceActs: [{ id: "1", person: "Не должно записаться" }],
  });
  assert.deepEqual(doc.acceptanceActs, []);
});

test("список длиннее лимита отклоняется", () => {
  const risks = Array.from({ length: 2001 }, (_, index) => ({ name: `Риск ${index}` }));
  assert.throws(() => parseRegistryDocument({ version: 1, risks }), /не больше 2000/);
});
