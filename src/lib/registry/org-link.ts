import { z } from "zod";

const name = z.string().trim().min(1, "Укажите название").max(200, "Допустимо до 200 символов");
export const orgLinkSchema = z.strictObject({ employee: name, unit: name });
export type OrgLink = z.infer<typeof orgLinkSchema>;
