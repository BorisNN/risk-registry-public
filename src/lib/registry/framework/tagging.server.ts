import { getSql } from "@/lib/db";
import { exchangeError } from "@/lib/registry/exchange-error";
import { requireCoverageEditor, visibleKinds } from "./coverage.server";
import { applyTags, listTagBatches, previewTags, rollbackTags } from "./tagging-data";
import { isTagKind, tagPage, tagSelections } from "./tagging";

async function taggingAccess(userId: string) {
  const access = await requireCoverageEditor(userId);
  const kinds = visibleKinds(access).filter(isTagKind);
  return { actor: { id: userId, label: access.label }, kinds };
}

function validate<T>(run: () => T) {
  try { return run(); }
  catch (error) { throw exchangeError(400, (error as Error).message); }
}

export async function fetchTagPreview(userId: string, input: { kind?: unknown; page?: unknown }) {
  const { kinds } = await taggingAccess(userId);
  const page = validate(() => tagPage(input?.page));
  if (input?.kind !== undefined && !isTagKind(input.kind)) throw exchangeError(400, "Проверьте тип карточки");
  return previewTags(await getSql(), input?.kind === undefined ? kinds : kinds.filter(kind => kind === input.kind), page);
}

export async function fetchTagJournal(userId: string, page: unknown) {
  const { kinds } = await taggingAccess(userId);
  return listTagBatches(await getSql(), kinds, validate(() => tagPage(page)));
}

export async function applyTagSelection(userId: string, input: unknown) {
  const { actor, kinds } = await taggingAccess(userId);
  const selected = validate(() => tagSelections(input));
  if (selected.some(row => !kinds.includes(row.entityKind))) throw exchangeError(403, "Одна из карточек недоступна");
  return (await getSql()).transaction(tx => applyTags(tx, actor, selected));
}

export async function rollbackTagBatch(userId: string, id: unknown) {
  const { actor, kinds } = await taggingAccess(userId);
  if (typeof id !== "number" || !Number.isInteger(id) || id < 1 || id > 2147483647) throw exchangeError(400, "Проверьте номер пачки");
  return (await getSql()).transaction(async tx => {
    const result = await rollbackTags(tx, actor, kinds, id);
    if (!result) throw exchangeError(404, "Пачка не найдена");
    return result;
  });
}
