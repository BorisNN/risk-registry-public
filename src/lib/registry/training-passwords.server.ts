/**
 * Пароли учебных учётных записей. Только сервер и автотесты: в клиентскую сборку
 * модуль не попадает, экран входа получает пароли через `listTrainingLogins`
 * и только в учебном режиме (RR-151, Н7).
 */
import type { TEST_ACCOUNTS } from "./test-accounts";

export const TRAINING_PASSWORDS: Record<keyof typeof TEST_ACCOUNTS, string> = {
  orlova: "Orlova123",
  sokolov: "Sokolov1",
  volkov: "Volkov123",
  kuznetsova: "Kuznec123",
  admin: "Admin1234",
  user: "User12345",
  sur: "Sur12345",
  head: "Head12345",
  auditor: "Audit1234",
  eio: "Eio123456",
};

export function trainingPassword(key: keyof typeof TEST_ACCOUNTS): string {
  return TRAINING_PASSWORDS[key];
}
