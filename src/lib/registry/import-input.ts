import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);

// A body that is not a list used to become [] and still write an import audit row.
// String(["book.xlsx"]) is "book.xlsx", so a one-element array must not pass as a file name.
export const importProcessRowSchema = z.strictObject({
  direction: text(200),
  unit: text(200),
  name: text(300),
  comment: text(4000),
  software: text(2000),
});

export const importProcessesSchema = z.array(importProcessRowSchema).max(500, "Не больше 500 строк за один вызов");

export const workbookUploadSchema = z.strictObject({
  filename: text(300).refine((value) => Boolean(value.trim()), "Укажите имя файла"),
  contentBase64: z.string().min(1, "Файл пуст").max(14_000_000, "Файл больше 10 МБ"),
});
