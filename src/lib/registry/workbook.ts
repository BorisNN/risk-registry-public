export type SheetGrid = {
  name: string;
  columns: string[];
  rows: string[][];
};

export const SHEETS: { name: string; columns: string[]; example: string[] }[] = [
  {
    name: "Процессы",
    columns: [
      "ID",
      "Код связи",
      "Название",
      "Описание",
      "Владелец",
      "ПДн",
      "Технологический процесс",
      "Комментарий",
      "Направление",
      "Подразделения",
    ],
    example: [
      "(пример)",
      "ЗАКР-ПЕР",
      "Закрытие периода",
      "Ежемесячное закрытие книг",
      "Петров П.П.",
      "Нет",
      "Не связан",
      "",
      "Финансы и Закупки",
      "Бухгалтерия",
    ],
  },
  {
    name: "Подпроцессы",
    columns: [
      "ID",
      "Код связи",
      "ID процесса",
      "Процесс",
      "Название",
      "Описание",
      "Владелец",
      "ПДн",
      "Технологический процесс",
      "Комментарий",
    ],
    example: ["(пример)", "ЗАКР-СВЕР", "", "Закрытие периода", "Сверка остатков", "", "Петров П.П.", "Нет", "Не связан", ""],
  },
  {
    name: "Риски",
    columns: [
      "ID",
      "Код связи",
      "Название",
      "Описание",
      "Владелец",
      "Уровень до",
      "Уровень после",
      "Комментарий",
      "Тип риска",
      "Статус",
      "Процесс",
      "Подпроцесс",
      "Подразделение",
      "Периметр и исключения",
      "Причины",
      "Рисковое событие",
      "Последствия",
      "Источник выявления",
      "Основание и ссылка",
      "Следующий пересмотр",
    ],
    example: [
      "(пример)",
      "РИСК-ПРОВ",
      "Ошибка в проводке",
      "Ручной ввод",
      "Петров П.П.",
      "Средний",
      "Низкий",
      "",
      "Операционный",
      "На оценке",
      "Закрытие периода",
      "Сверка остатков",
    ],
  },
  {
    name: "Контроли",
    columns: [
      "ID",
      "Код связи",
      "Название",
      "Описание",
      "Периодичность",
      "Исполнитель",
      "Источник",
      "Комментарий",
      "Тип контроля",
      "Риск",
      "Цель контроля",
      "Порядок выполнения",
      "Охват контроля",
      "Владелец контроля",
      "Проверяющий",
      "Тип действия",
      "Автоматизация",
      "Триггер и срок",
      "Критерий исключения",
      "Подтверждение выполнения",
      "Где хранится подтверждение",
      "Действия при отклонении",
      "Статус реализации",
      "Основание контроля",
      "ИТ",
    ],
    example: [
      "(пример)",
      "КНТР-ДВОЙН",
      "Двойная проверка",
      "Вторая подпись",
      "Ежемесячно",
      "Иванова А.А.",
      "Регламент",
      "",
      "Ручной",
      "Ошибка в проводке",
    ],
  },
  {
    name: "Индикаторы",
    columns: [
      "ID",
      "Код связи",
      "Название",
      "Метрика",
      "Периодичность",
      "Владелец",
      "Источник",
      "Пороги",
      "Комментарий",
      "Тип индикатора",
      "Риск",
    ],
    example: [
      "(пример)",
      "ИНД-РУЧН",
      "Доля ручных проводок",
      "% от всех",
      "Ежемесячно",
      "Петров П.П.",
      "Учётная система",
      "Жёлтый: 5, Красный: 15",
      "",
      "Ручной",
      "Ошибка в проводке",
    ],
  },
  {
    name: "ИТ",
    columns: [
      "ID",
      "Код связи",
      "Название",
      "Описание",
      "Владелец",
      "ПДн",
      "Технологический процесс",
      "Комментарий",
      "Процесс",
      "Подпроцесс",
    ],
    example: ["(пример)", "ИТ-1С", "1С", "Учёт", "Сидоров С.С.", "Да", "Не связан", "", "Закрытие периода", ""],
  },
  {
    name: "Аутсорс",
    columns: [
      "ID",
      "Код связи",
      "Название",
      "Описание",
      "Владелец",
      "ПДн",
      "Технологический процесс",
      "Комментарий",
      "Процесс",
      "Подпроцесс",
    ],
    example: ["(пример)", "АУТ-АРХ", "Архив", "Хранение", "Смирнов К.К.", "Нет", "Не связан", "", "Закрытие периода", ""],
  },
  {
    name: "ИИ",
    columns: ["ID", "Код связи", "Название", "Цель использования", "Процесс"],
    example: ["(пример)", "ИИ-СВЕР", "Помощник сверки", "Подсветка расхождений", "Закрытие периода"],
  },
  {
    name: "Справочники",
    columns: ["Тип", "Значение"],
    example: ["(пример)", "Типы рисков", "Операционный"],
  },
  {
    name: "Оргструктура",
    columns: ["Сотрудник", "Подразделение"],
    example: ["(пример)", "Петров П.П.", "Бухгалтерия"],
  },
  {
    name: "Сессии",
    columns: ["ID", "Инициатор", "Направление", "Подразделение", "Дата"],
    example: ["(пример)", "Петров П.П.", "Финансы и Закупки", "Бухгалтерия", ""],
  },
  {
    name: "Рекомендации",
    columns: ["Код связи", "Название", "Текст", "Владелец", "Срок", "Статус", "Процесс", "Риск", "Номер Pyrus", "Уровень риска", "Результат постконтроля"],
    example: ["РЕК-СВЕР", "(пример)", "Вторая подпись на расхождениях", "Петров П.П.", "2026-12-01", "Открыта", "ЗАКР-ПЕР", "РИСК-ПРОВ", "", "Высокий", ""],
  },
  {
    name: "Инциденты",
    columns: [
      "Код связи",
      "Название",
      "Описание",
      "Риск",
      "Дата события",
      "Дата выявления",
      "Статус",
      "Подразделение",
      "Последствия",
      "Срок",
      "Ответственный",
      "Номер",
      "Процесс",
      "Контроль",
    ],
    example: [
      "ИНЦ-ПРОВ",
      "(пример)",
      "Проводка без второй подписи",
      "РИСК-ПРОВ",
      "2026-11-04",
      "2026-11-04",
      "Открыт",
      "Бухгалтерия",
      "",
      "2026-11-18",
      "Петров П.П.",
      "",
      "ЗАКР-ПЕР",
      "КНТР-ДВОЙН",
    ],
  },
];

export const DICT_LABELS: Record<string, string> = {
  employee: "Сотрудники",
  direction: "Направления",
  unit: "Подразделения",
  risk_type: "Типы рисков",
  control_type: "Типы контролей",
  kri_type: "Типы индикаторов",
  level: "Уровни",
  status: "Статусы",
  frequency: "Периодичность",
  pd: "ПДн",
  tp: "Технологические процессы",
};

const LABEL_TO_KIND = Object.fromEntries(
  Object.entries(DICT_LABELS).flatMap(([kind, label]) => [
    [label.toLowerCase(), kind],
    [kind, kind],
  ]),
);

export function kindFromLabel(value: string): string {
  return LABEL_TO_KIND[value.trim().toLowerCase()] ?? value.trim();
}

export function templateGrids(): SheetGrid[] {
  return [
    {
      name: "Как заполнять",
      columns: ["Подсказка"],
      rows: [
        ["Один файл. В книге xlsx каждый раздел — отдельный лист. В CSV разделы идут подряд, каждый начинается со строки # Название. Строку с пометкой «(пример)» при загрузке пропускаем."],
        ["Колонку ID можно не заполнять: это внутренний номер. Для связи строк придумайте свой короткий код в «Код связи» и повторите его на других листах. Подойдёт и точное название."],
        ["Столбца нет — поле не меняется. Пустая ячейка очищает это поле. Тот же код связи или то же название обновляет карточку. Загрузка ничего не удаляет и не ставит дату самооценки."],
        ["Справочники грузятся листом «Справочники»: тип и значение. Рекомендации и инциденты — отдельные разделы. Процесс, риск и контроль указываются своим кодом или названием. У инцидента обязательны название и риск."],
      ],
    },
    ...SHEETS.map((sheet) => ({
      name: sheet.name,
      columns: sheet.columns,
      rows: [sheet.example],
    })),
  ];
}

function csvCell(value: string): string {
  if (/[";\n\r]/.test(value)) return `"${value.replaceAll('"', '""')}"`;
  return value;
}

export function gridsToCsv(grids: SheetGrid[]): string {
  return `${grids
    .map((grid) => {
      const body = [grid.columns.join(";"), ...grid.rows.map((row) => row.map((cell) => csvCell(cell ?? "")).join(";"))].join(
        "\n",
      );
      return `# ${grid.name}\n${body}`;
    })
    .join("\n\n")}\n`;
}

export function parseCsvTable(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = "";
  let quoted = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i += 1) {
    const char = src[i];
    if (quoted) {
      if (char === '"') {
        if (src[i + 1] === '"') {
          cell += '"';
          i += 1;
        } else quoted = false;
      } else cell += char;
    } else if (char === '"') quoted = true;
    else if (char === ";") {
      row.push(cell.trim());
      cell = "";
    } else if (char === "\n") {
      row.push(cell.trim());
      rows.push(row);
      row = [];
      cell = "";
    } else if (char !== "\r") cell += char;
  }
  if (cell.length || row.length) {
    row.push(cell.trim());
    rows.push(row);
  }
  return rows.filter((item) => item.some((value) => value !== ""));
}

export function rowsToObjects(columns: string[], rows: string[][]): Record<string, string>[] {
  return rows
    .map((row) => {
      const obj: Record<string, string> = {};
      columns.forEach((column, index) => {
        obj[column] = row[index] ?? "";
      });
      return obj;
    })
    .filter((obj) => !Object.values(obj).includes("(пример)") && Object.values(obj).some((value) => value.trim()));
}

export function parseCsvWorkbook(text: string): Record<string, Record<string, string>[]> {
  const table = parseCsvTable(text);
  const out: Record<string, Record<string, string>[]> = {};
  let name = "";
  let columns: string[] = [];
  let bucket: string[][] = [];

  function flush() {
    if (!name || !columns.length) return;
    out[name] = [...(out[name] ?? []), ...rowsToObjects(columns, bucket)];
  }

  for (const row of table) {
    const first = row[0] ?? "";
    if (first.startsWith("#") && row.length === 1) {
      flush();
      name = first.replace(/^#\s*/, "").trim();
      columns = [];
      bucket = [];
      out[name] ??= [];
      continue;
    }
    if (!name) continue;
    if (!columns.length) {
      columns = row;
      continue;
    }
    bucket.push(row);
  }
  flush();

  if (!Object.keys(out).length && table.length > 1) {
    const header = table[0]?.map((cell) => cell.toLowerCase()) ?? [];
    const legacy =
      header.some((cell) => cell.includes("направлен")) &&
      header.some((cell) => cell.includes("процесс") || cell.includes("назван"));
    if (legacy) {
      const columns = table[0] ?? [];
      out["Процессы"] = rowsToObjects(columns, table.slice(1)).map((row) => ({
        ID: row.ID ?? row["Код"] ?? "",
        Название: row["Название"] ?? row["Процесс"] ?? row["Название процесса"] ?? "",
        Описание: row["Описание"] ?? "",
        Владелец: row["Владелец"] ?? "",
        ПДн: row["ПДн"] ?? row["IsPD"] ?? "",
        "Технологический процесс": row["Технологический процесс"] ?? row["ТП"] ?? row["IsTP"] ?? "",
        Комментарий: row["Комментарий"] ?? "",
        Направление: row["Направление"] ?? "",
        Подразделения: row["Подразделения"] ?? row["Подразделение"] ?? "",
        ПО: row["ПО"] ?? row["Программное обеспечение"] ?? "",
      }));
    }
  }
  return out;
}

export function cell(row: Record<string, string>, ...keys: string[]): string {
  const hit = columnValue(row, ...keys);
  return hit.seen ? hit.value : "";
}

/** Колонка есть в строке, даже если ячейка пустая. Нет ключа — столбца в файле не было. */
export function columnValue(row: Record<string, string>, ...keys: string[]): { seen: boolean; value: string } {
  for (const key of keys) {
    if (Object.prototype.hasOwnProperty.call(row, key)) {
      const value = (row[key] ?? "").trim();
      if (value === "(пример)") return { seen: false, value: "" };
      return { seen: true, value };
    }
  }
  return { seen: false, value: "" };
}

/** Пустая ячейка очищает поле. Столбца нет — остаётся прежнее значение. */
export function mergeField(row: Record<string, string>, current: string, ...keys: string[]): string {
  const hit = columnValue(row, ...keys);
  return hit.seen ? hit.value : current;
}

