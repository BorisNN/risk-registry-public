import type { Sql } from "../db";
import { can } from "./dictionary-access";
import { ensureDict, removeDictionaryValue, renameDictionaryValue } from "./dictionary-data";
import { dictionaryRenameSchema, dictionaryValueSchema, type DictionaryRename, type DictionaryValue } from "./dictionary-input";

async function authorize(userId: string, kind: string) {
  const { fetchEffectiveAccess } = await import("./store");
  if (!can(await fetchEffectiveAccess(userId), "write", "dictionary", kind)) {
    throw new Error(kind === "risk_type" || kind === "risk_subtype"
      ? "Типы рисков меняют сотрудник СУР и администратор"
      : "Справочники изменяет администрация");
  }
}

async function mutate(userId: string, kind: string, work: (sql: Sql) => Promise<void>, transaction?: Sql) {
  const { withRegistryImportTransaction } = await import("./store");
  const run = async (sql: Sql) => {
    await authorize(userId, kind);
    await work(sql);
  };
  return transaction ? run(transaction) : withRegistryImportTransaction(run);
}

export function addDictionary(userId: string, input: DictionaryValue, transaction?: Sql) {
  const value = dictionaryValueSchema.parse(input);
  return mutate(userId, value.kind, sql => ensureDict(sql, value.kind, value.value), transaction);
}

export function removeDictionary(userId: string, input: DictionaryValue, transaction?: Sql) {
  const value = dictionaryValueSchema.parse(input);
  return mutate(userId, value.kind, sql => removeDictionaryValue(sql, userId, value), transaction);
}

export function renameDictionary(userId: string, input: DictionaryRename, transaction?: Sql) {
  const value = dictionaryRenameSchema.parse(input);
  return mutate(userId, value.kind, sql => renameDictionaryValue(sql, value), transaction);
}
