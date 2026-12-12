import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const employeeId = z.string().trim().max(40, "Допустимо до 40 символов").refine((value) => Boolean(value), "Выберите сотрудника");

// clip() превращает нестроку в "", поэтому подразделение из массива
// записывало сотрудника без подразделения и не находило уже существующего.
export const saveEmployeeSchema = z.strictObject({
  name: text(200).refine((value) => Boolean(value.trim()), "Укажите имя сотрудника"),
  unit: text(200).optional(),
});

// input.active !== false считает «false», 0 и [false] включением.
// clip() превращает нестроку в "", поэтому идентификатор из массива всё равно уходил в запись.
export const setEmployeeActiveSchema = z.strictObject({
  id: employeeId,
  active: z.boolean(),
});
