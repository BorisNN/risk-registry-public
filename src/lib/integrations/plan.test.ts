import assert from "node:assert/strict";
import test from "node:test";
import { IT_FIELDS, IT_OBJECT_KINDS, OR_INCIDENT_FIELDS } from "../registry/template-catalog.ts";
import { incidentDue, mergeTemplateValues, promoteItIdentity, shiftAssessed, syncIncidentCard, incidentCardFields } from "../registry/template-profile.ts";
import { collectAlerts, incidentPyrusFields, keycloakPlan, parseDue, planPyrusLink, pyrusPlan } from "./plan.ts";

test("шаблоны ИТ и операционного инцидента на месте", () => {
  assert.equal(IT_OBJECT_KINDS.length, 31);
  assert.equal(IT_FIELDS.length, 137);
  assert.equal(OR_INCIDENT_FIELDS.length, 26);
  assert.equal(new Set(IT_FIELDS.map((field) => field.key)).size, 137);
  assert.equal(new Set(OR_INCIDENT_FIELDS.map((field) => field.key)).size, 26);
  assert.equal(IT_FIELDS.find((field) => field.key === "c42")?.label, "Keycloak id");
});

test("пустая строка стирает поле шаблона, чужой ключ и пропуск не трогают", () => {
  const next = mergeTemplateValues({ c42: "был", c33: "pyrus", лишнее: "нет" }, { c42: "", чужой: "мимо" }, "it");
  assert.deepEqual(next, { c33: "pyrus" });
  assert.equal(mergeTemplateValues({ recordedBy: "Анна" }, undefined, "incident").recordedBy, "Анна");
});

test("срок и идентификаторы читаются из карточки", () => {
  assert.equal(incidentDue({ measureDue: "2026-11-03", deadline: "2026-12-01" }), "2026-11-03");
  assert.equal(incidentDue({ deadline: "04.11.2026 07:48:16" }), "04.11.2026 07:48:16");
  assert.deepEqual(promoteItIdentity({ c42: "kc", c50: "задача" }), { keycloakId: "kc", pyrusId: "задача" });
  assert.deepEqual(promoteItIdentity({ c33: "пользователь", c50: "задача" }), { keycloakId: "", pyrusId: "пользователь" });
});

test("инцидент не дублирует поля шаблона, дата оценки сдвигается", () => {
  const card = syncIncidentCard(
    { eventDate: "старая", surStatus: "на разборе", deadline: "другой" },
    { happenedOn: "2026-11-03", description: "сбой", dueOn: "2026-11-18", assignee: "Иванов", externalNo: "ОР-1" },
  );
  assert.equal(card.eventDate, "2026-11-03");
  assert.equal(card.eventText, "сбой");
  assert.equal(card.measureDue, "2026-11-18");
  assert.equal(card.deadline, "2026-11-18");
  assert.equal(card.surStatus, "на разборе");
  assert.equal(incidentCardFields().some((field) => field.key === "eventDate" || field.key === "deadline"), false);
  assert.deepEqual(shiftAssessed("2026-05-01", "2026-01-01", "2026-11-03"), { assessedOn: "2026-11-03", prevAssessedOn: "2026-05-01" });
  assert.deepEqual(shiftAssessed("2026-11-03", "2026-05-01", "2026-11-03"), { assessedOn: "2026-11-03", prevAssessedOn: "2026-05-01" });
});

test("Keycloak и Pyrus не готовы без секретов и не отдают секрет", () => {
  const secret = "super-secret-value";
  const keycloak = keycloakPlan({ KEYCLOAK_CLIENT_SECRET: secret });
  assert.equal(keycloak.ready, false);
  assert.equal(JSON.stringify(keycloak).includes(secret), false);
  assert.equal(pyrusPlan({ PYRUS_LOGIN: "bot" }).ready, false);
  const full = keycloakPlan({
    KEYCLOAK_ISSUER: "https://sso.example/realms/corp",
    KEYCLOAK_CLIENT_ID: "riskbase",
    KEYCLOAK_CLIENT_SECRET: secret,
    BETTER_AUTH_URL: "https://risk.example",
  });
  assert.equal(full.ready, true);
  assert.equal(full.issuer, "https://sso.example/realms/corp");
  assert.equal(JSON.stringify(full).includes(secret), false);
});

test("сроки считаются локально, заготовка Pyrus не шлёт сеть", () => {
  assert.equal(parseDue("03.11.2026"), "2026-11-03");
  assert.equal(parseDue("04.11.2026 07:48:16"), "2026-11-04");
  const alerts = collectAlerts(
    [
      { entity: "incident", id: "INC-1", title: "Сбой", dueOn: "01.11.2026", purpose: "инцидент" },
      { entity: "transfer", id: "TR-1", title: "Договор", dueOn: "2026-11-20", purpose: "договор" },
      { entity: "recommendation", id: "R-1", title: "Задача", dueOn: "2026-11-10", purpose: "задача" },
    ],
    "2026-11-03",
  );
  assert.deepEqual(
    alerts.map((item) => item.title),
    ["Сбой", "Задача"],
  );
  assert.equal(alerts[0]?.overdue, true);
  const draft = planPyrusLink({
    entity: "incident",
    entityId: "INC-1",
    purpose: "incident",
    title: "Сбой",
    dueOn: "2026-11-03",
    fields: incidentPyrusFields({ eventText: "Не прошла выплата", source: "" }),
  });
  assert.equal(draft.status, "pending");
  assert.equal(draft.fields.length, 1);
  assert.equal(draft.fields[0]?.label.includes("риск"), true);
});
