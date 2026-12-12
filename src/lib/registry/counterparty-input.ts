import { z } from "zod";

const text = (max: number) => z.string().max(max, `Допустимо до ${max} символов`);
const requiredText = (max: number, message: string) => text(max).refine((value) => Boolean(value.trim()), message);

// clip() превращает нестроку в "", поэтому ИНН из массива записывал контрагента
// без ИНН и не находил уже существующего с тем же названием и этим ИНН.
export const saveCounterpartySchema = z.strictObject({
  name: text(300).refine((value) => Boolean(value.trim()), "Укажите контрагента"),
  inn: text(40).optional(),
});

// clip() превращает нестроку в "", поэтому номер или контрагент из массива
// не находил договор, а вид и сроки из массива записывались пустыми.
export const saveContractSchema = z.strictObject({
  counterpartyId: requiredText(40, "Укажите контрагента и номер договора"),
  number: requiredText(200, "Укажите контрагента и номер договора"),
  kind: text(80).optional(),
  startsOn: text(40).optional(),
  endsOn: text(40).optional(),
  terms: text(4000).optional(),
});
