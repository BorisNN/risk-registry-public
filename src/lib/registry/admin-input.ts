import { z } from "zod";
import { isAppRole } from "./access.ts";

const email = z.string().trim().min(1, "Укажите почту коллеги").max(200, "Допустимо до 200 символов").email("Укажите почту коллеги");
const identifier = (max: number) => z.string().min(1, "Выберите запись").max(max, `Допустимо до ${max} символов`);
const role = z.string().refine(isAppRole, "Выберите роль");
const archiveKinds = ["process", "subprocess", "risk", "control", "kri", "it", "os", "transfer", "ai", "incident", "plan"];

export const archiveCommandSchema = z.strictObject({
  kind: z.string().refine(kind => archiveKinds.includes(kind), "Неизвестный тип записи"),
  id: identifier(200),
});
export const adminEmailSchema = email;
export const adminIdSchema = identifier(200);
export const roleAssignmentSchema = z.strictObject({ email, role });
export const expertProfileSchema = z.strictObject({
  email,
  kind: z.string().refine(kind => kind === "it" || kind === "is", "Выберите профиль ИТ или ИБ"),
  enabled: z.boolean().optional(),
});
export const apiKeyIssueSchema = z.strictObject({
  label: z.string().trim().min(2, "Назовите ключ").max(120, "Допустимо до 120 символов"),
  scope: z.string().refine(scope => scope === "read" || scope === "write", "Выберите область ключа"),
});
export const apiKeyIdSchema = identifier(40);
