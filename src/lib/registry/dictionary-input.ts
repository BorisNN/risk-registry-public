import { z } from "zod";

const kind = z.string().trim().min(1, "Укажите тип справочника").max(40, "Допустимо до 40 символов");
const value = z.string().trim().min(1, "Укажите значение").max(300, "Допустимо до 300 символов");

export const dictionaryValueSchema = z.strictObject({ kind, value });
export const dictionaryRenameSchema = z.strictObject({ kind, from: value, to: value });
export type DictionaryValue = z.infer<typeof dictionaryValueSchema>;
export type DictionaryRename = z.infer<typeof dictionaryRenameSchema>;
