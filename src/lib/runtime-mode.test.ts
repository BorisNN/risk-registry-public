import assert from "node:assert/strict";
import test from "node:test";
import { assertSafeProductionStart, productionStartupProblems, trainingModeActive, UnsafeProductionStartError } from "./runtime-mode.ts";

test("RR-151: рабочая сборка не запускается без базы или с выключенным входом и пишет причину", () => {
  const logs: string[] = [];
  const log = (message: string) => logs.push(message);
  assert.throws(() => assertSafeProductionStart({ NODE_ENV: "production", DATABASE_URL: "", VITE_AUTH_ENABLED: "true" }, log), UnsafeProductionStartError);
  assert.match(logs.at(-1)!, /DATABASE_URL пуста/);
  assert.throws(() => assertSafeProductionStart({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x", VITE_AUTH_ENABLED: "false" }, log), UnsafeProductionStartError);
  assert.match(logs.at(-1)!, /VITE_AUTH_ENABLED=false/);
  assert.equal(productionStartupProblems({ NODE_ENV: "production", VITE_AUTH_ENABLED: "false" }).length, 2);
  assert.doesNotThrow(() => assertSafeProductionStart({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x", VITE_AUTH_ENABLED: "true" }, log));
  assert.doesNotThrow(() => assertSafeProductionStart({ NODE_ENV: "production", DATABASE_URL: "postgres://db/x" }, log));
  assert.doesNotThrow(() => assertSafeProductionStart({ NODE_ENV: "development", VITE_AUTH_ENABLED: "false" }, log));
  assert.equal(logs.length, 2);
});

test("RR-151: учебный режим только по явному флагу, без базы, с выключенным входом и не в рабочей сборке", () => {
  const base = { VITE_AUTH_ENABLED: "false", DATABASE_URL: "", NODE_ENV: "development" };
  assert.equal(trainingModeActive(base), false);
  assert.equal(trainingModeActive({ ...base, VITE_TRAINING_MODE: "1" }), false);
  assert.equal(trainingModeActive({ ...base, VITE_TRAINING_MODE: "true" }), true);
  assert.equal(trainingModeActive({ ...base, VITE_TRAINING_MODE: "true", DATABASE_URL: "postgres://db/x" }), false);
  assert.equal(trainingModeActive({ ...base, VITE_TRAINING_MODE: "true", VITE_AUTH_ENABLED: "true" }), false);
  assert.equal(trainingModeActive({ ...base, VITE_TRAINING_MODE: "true", NODE_ENV: "production" }), false);
});
