import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const requiredText = (max: number, message: string) => text(max).refine((value) => Boolean(value.trim()), message);

// clip() превращает нестроку в "", поэтому ожидаемый результат и основание
// из массива записывались пустыми, а запрос всё равно создавался.
export const saveExpertRequestSchema = z.strictObject({
  kind: z.string().refine((kind) => kind === "it" || kind === "is", "Выберите профиль ИТ или ИБ"),
  subjectKind: z.string().refine((kind) => kind === "risk" || kind === "process", "Выберите риск или процесс"),
  subjectId: requiredText(40, "Нужны объект, вопрос и срок"),
  question: requiredText(2000, "Нужны объект, вопрос и срок"),
  expected: text(1000).optional(),
  reason: text(200).optional(),
  dueOn: requiredText(40, "Нужны объект, вопрос и срок"),
});
