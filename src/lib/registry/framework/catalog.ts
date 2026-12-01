export const FRAMEWORKS = {
  COSO_IC: { shortTitle: "COSO IC", title: "COSO Internal Control (2013)", source: "https://www.coso.org/internal-control" },
  COSO_ERM: { shortTitle: "COSO ERM", title: "COSO ERM (2017)", source: "https://www.coso.org/guidance-erm" },
  GOST_57580_3: { shortTitle: "ГОСТ 57580.3", title: "ГОСТ Р 57580.3-2022", source: "https://meganorm.ru/mega_doc/norm/gost-r_gosudarstvennyj-standart/8/gost_r_57580_3-2022_natsionalnyy_standart_rossiyskoy.html" },
  GOST_57580_4: { shortTitle: "ГОСТ 57580.4", title: "ГОСТ Р 57580.4-2022", source: "https://protect.gost.ru/gost/details/0df3a6b8-41cc-4f51-8d05-e4c5662525b9" },
  ISO_31000: { shortTitle: "ISO 31000", title: "ISO 31000:2018", source: "https://www.iso.org/standard/65694.html" },
  ISO_22301: { shortTitle: "ISO 22301", title: "ISO 22301:2019", source: "https://www.iso.org/standard/75106.html" },
  CBR_716P: { shortTitle: "716-П", title: "Положение Банка России № 716-П", source: "https://cbr.ru/about_br/publ/vestnik-search/?stext=716-%D0%9F" },
  CBR_787P: { shortTitle: "787-П", title: "Положение Банка России № 787-П (архив)", source: "https://cbr.ru/about_br/publ/vestnik-search/?stext=787-%D0%9F" },
  CBR_850P: { shortTitle: "850-П", title: "Положение Банка России № 850-П", source: "https://cbr.ru/about_br/publ/vestnik-search/?stext=850-%D0%9F" },
  CBR_757P: { shortTitle: "757-П", title: "Положение Банка России № 757-П", source: "https://cbr.ru/about_br/publ/vestnik-search/?stext=757-%D0%9F" },
  CBR_779P: { shortTitle: "779-П", title: "Положение Банка России № 779-П", source: "https://cbr.ru/about_br/publ/vestnik-search/?stext=779-%D0%9F" },
} as const;

export type FrameworkCode = keyof typeof FRAMEWORKS;
export type MeasureInput = {
  frameworkCode: FrameworkCode;
  clauseCode: string;
  title: string;
  description: string;
  applicability: string;
  sortOrder: number;
  active: boolean;
};
export type Measure = MeasureInput & { id: number };

export function isFrameworkCode(value: unknown): value is FrameworkCode {
  return typeof value === "string" && Object.hasOwn(FRAMEWORKS, value);
}

export function measureReference(code: FrameworkCode, clause: string) {
  return `${FRAMEWORKS[code].shortTitle} · ${clause}`;
}

function boundedText(value: unknown, limit: number, label: string, required = false) {
  const result = typeof value === "string" ? value.trim() : "";
  if ((required && !result) || result.length > limit) throw new Error(`Проверьте поле «${label}»`);
  return result;
}

export function validateMeasure(input: unknown): MeasureInput {
  const row = input as Partial<MeasureInput> | null;
  if (!row || !isFrameworkCode(row.frameworkCode)) throw new Error("Выберите документ из справочника");
  if (typeof row.sortOrder !== "number" || !Number.isInteger(row.sortOrder) || row.sortOrder < 0 || row.sortOrder > 1000000) {
    throw new Error("Порядок должен быть целым числом от 0 до 1 000 000");
  }
  if (typeof row.active !== "boolean") throw new Error("Укажите, активна ли мера");
  return {
    frameworkCode: row.frameworkCode,
    clauseCode: boundedText(row.clauseCode, 80, "Пункт", true),
    title: boundedText(row.title, 240, "Мера", true),
    description: boundedText(row.description, 2000, "Описание"),
    applicability: boundedText(row.applicability, 1000, "Применимость"),
    sortOrder: row.sortOrder,
    active: row.active,
  };
}

export const MEASURE_SHEET = "Меры стандартов";
const HEADERS = ["Код документа", "Пункт", "Мера", "Описание", "Применимость", "Порядок", "Активна"];

export function measureGrid(measures: MeasureInput[]): string[][] {
  return [HEADERS, ...measures.map(row => [row.frameworkCode, row.clauseCode, row.title, row.description,
    row.applicability, String(row.sortOrder), row.active ? "Да" : "Нет"])];
}

export function parseMeasureRows(rows: Record<string, string>[]): MeasureInput[] {
  if (!rows.length || rows.length > 2000) throw new Error("В книге должно быть от 1 до 2000 мер");
  const seen = new Set<string>();
  return rows.map((row, index) => {
    try {
      if (!HEADERS.every(header => Object.hasOwn(row, header))) throw new Error("Используйте заголовки из выгрузки справочника");
      const state = row["Активна"].trim().toLowerCase();
      const measure = validateMeasure({
        frameworkCode: row["Код документа"].trim().toUpperCase(), clauseCode: row["Пункт"], title: row["Мера"],
        description: row["Описание"], applicability: row["Применимость"], sortOrder: Number(row["Порядок"]),
        active: state === "да" ? true : state === "нет" ? false : undefined,
      });
      const key = JSON.stringify([measure.frameworkCode, measure.clauseCode]);
      if (seen.has(key)) throw new Error("Пункт этого документа повторяется");
      seen.add(key);
      return measure;
    } catch (error) {
      throw new Error(`Строка ${index + 2}. ${error instanceof Error ? error.message : "Некорректная мера"}`);
    }
  });
}
