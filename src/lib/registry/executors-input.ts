import { z } from "zod";

const id = z.string().max(40, "Допустимо до 40 символов");

// clip() превращает нестроку в "", поэтому процесс из массива пропускал проверку состава
// и читал исполнителей подразделения без владельца выбранного процесса.
const executorsBody = z.strictObject({
  unitId: id.optional(),
  registryId: id.optional(),
  processId: id.optional(),
});

export const loadExecutorsSchema = z.preprocess((value) => value ?? {}, executorsBody);
