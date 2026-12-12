import { z } from "zod";

const id = z.string().max(40, "Допустимо до 40 символов").refine((value) => Boolean(value.trim()), "Выберите запись");

// clip() превращает нестроку в "", поэтому процесс из массива читал ветку с пустым идентификатором.
export const loadCompositionBranchSchema = z.strictObject({
  unitId: id,
  processId: id,
});
