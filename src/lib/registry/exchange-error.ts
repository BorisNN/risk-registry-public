/** Ошибка границы обмена: статус HTTP задан явно, а не угадан по тексту. */
export type MarkedError = Error & { exchangeStatus: number };

export function exchangeError(status: number, message: string): MarkedError {
  const error = new Error(message) as MarkedError;
  error.exchangeStatus = status;
  return error;
}

function markedStatus(error: unknown): number | undefined {
  if (!(error instanceof Error)) return undefined;
  const status = (error as MarkedError).exchangeStatus;
  return typeof status === "number" ? status : undefined;
}

function forbiddenMessage(message: string): boolean {
  return (
    message.startsWith("Для вашей роли") ||
    message.startsWith("Справочники изменяет") ||
    message.startsWith("Справочники и оргструктуру") ||
    message.startsWith("Ключи выпускает") ||
    message.startsWith("Удалять записи") ||
    message.startsWith("Вернуть из архива")
  );
}

/** Деловое сообщение записи, а не текст драйвера базы. */
function clientMessage(message: string): boolean {
  if (!message || message.length > 300) return false;
  if (/postgres|syntax error|relation |column |duplicate key|violates|econn|password authentication/i.test(message)) {
    return false;
  }
  return (
    message.startsWith("Укажите") ||
    message.startsWith("Выберите") ||
    message.startsWith("Заполните") ||
    message.startsWith("Для передачи") ||
    message.startsWith("Сначала сохраните") ||
    message.startsWith("Нельзя убрать") ||
    message.startsWith("Неизвестный") ||
    message.startsWith("Не удалось прочитать") ||
    message.startsWith("Подпроцесс") ||
    message.startsWith("Закрытие инцидента") ||
    message.startsWith("В карте проверок") ||
    message.startsWith("Отметьте") ||
    message.startsWith("Назовите ключ") ||
    message.includes("не найден") ||
    message.includes("не указан") ||
    message.includes("не относится") ||
    message.includes("уже отозван") ||
    message.includes(": ожидался") ||
    message.includes(": не больше") ||
    message.includes("Недопустимый") ||
    message.includes("version") ||
    message.includes("объектом JSON") ||
    message.includes("не является JSON")
  );
}

/**
 * Что можно отдать вызывающей системе.
 * Неизвестная ошибка становится 500 без текста базы: SQL наружу не уходит.
 */
export function responseFor(error: unknown): { status: number; message: string } {
  const status = markedStatus(error);
  if (error instanceof Error && status) return { status, message: error.message || "Ошибка обмена" };
  const message = error instanceof Error && error.message ? error.message : "";
  if (forbiddenMessage(message)) return { status: 403, message };
  if (clientMessage(message)) return { status: 400, message };
  return { status: 500, message: "Обмен не выполнен" };
}
