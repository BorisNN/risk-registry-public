/**
 * Загрузка итогов проверки и рекомендаций из книги (XLSX или CSV) в конкретную проверку.
 *
 * Порядок: шаблон → разбор → проверка строк с ошибками по каждой строке → предпросмотр → запись в одной транзакции.
 * Загрузка только заполняет тесты и добавляет рекомендации; результаты по-прежнему передаёт руководителю
 * сотрудник СУРиВК, и согласует их руководитель. Модуль без алиасов `@/` — грузится в тестах напрямую.
 */

import { logDecision, recordRecommendationEvents, type Actor, type Sql } from "./programs.ts";

export const IMPORT_SHEETS = { tests: "Тесты", recommendations: "Рекомендации", help: "Как заполнить" } as const;
/** Столбцы описания теста («Задача проверки» … «Исполнитель») — для справки, при загрузке не меняются. */
export const TEST_COLUMNS = ["Проверка", "Строка", "Процесс", "Контроль или тест", "Критичный", "Задача проверки", "Методы", "Источники информации",
  "Выборка", "Исполнитель", "Отметка", "Оценка", "Как проверяли", "Доказательства", "Результат"];
export const REC_COLUMNS = ["Проверка", "Строка теста", "Рекомендация", "Текст", "Владелец", "Срок", "Уровень риска", "Процесс", "Номер Pyrus", "Создать задачу в Pyrus"];
const EXAMPLE = "(пример)";
const MAX_ROWS = 2000;

type Grid = { name: string; columns: string[]; rows: string[][] };
type Sheets = Record<string, Record<string, string>[]>;

type AuditRow = { id: string; name: string; status: string; startedOn: string | null; submittedOn: string | null; completedOn: string | null };
type ItemRow = {
  id: number; processId: string; processName: string; name: string; critical: boolean;
  checked: string; score: number | null; method: string; result: string; evidence: string;
  objective: string; methods: unknown; sources: string; sample: string; performerLabel: string;
};

export type ImportIssue = { sheet: string; row: number; message: string };
export type TestChange = { row: number; itemId: number; name: string; processName: string; checked: string; score: number | null; method: string; evidence: string; result: string; changed: boolean };
export type RecDraft = { row: number; title: string; body: string; owner: string; dueOn: string; riskLevel: string; testId: number | null; processId: string; processName: string; pyrusRef: string; createPyrus: boolean };
export type ImportPreview = {
  auditId: string;
  auditName: string;
  ready: boolean;
  blocker: string;
  tests: TestChange[];
  recommendations: RecDraft[];
  skipped: ImportIssue[];
  errors: ImportIssue[];
};

function cell(row: Record<string, string>, name: string): string {
  const value = row[name];
  return typeof value === "string" ? value.trim() : value === undefined || value === null ? "" : String(value).trim();
}

/** Дата из книги: ГГГГ-ММ-ДД, ДД.ММ.ГГГГ или дата-время из XLSX. Пустая строка, если не распознана. */
export function importDate(value: string): string {
  const raw = value.trim();
  let iso = "";
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?$/.exec(raw);
  const ruMatch = /^(\d{1,2})\.(\d{1,2})\.(\d{4})$/.exec(raw);
  if (isoMatch) iso = `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;
  else if (ruMatch) iso = `${ruMatch[3]}-${ruMatch[2].padStart(2, "0")}-${ruMatch[1].padStart(2, "0")}`;
  if (!iso || !Number.isFinite(Date.parse(iso)) || new Date(iso).toISOString().slice(0, 10) !== iso) return "";
  return iso;
}

function importScore(value: string): number | null | "bad" {
  if (!value) return null;
  const number = Number(value.replace(",", "."));
  return [0, 1, 2].includes(number) ? number : "bad";
}

async function loadAudit(sql: Sql, auditId: string, lock: boolean) {
  const audit = (await sql.query<AuditRow>(`
    select id, name, status, started_on::text as "startedOn", submitted_on::text as "submittedOn", completed_on::text as "completedOn"
    from audit_plans where id = $1 and archived_at is null${lock ? " for update" : ""}`, [auditId]))[0];
  if (!audit) throw new Error("Проверка не найдена");
  const items = await sql<ItemRow>`
    select id, process_id as "processId", process_name as "processName",
           coalesce(nullif(test_name, ''), control_name) as name, critical, checked, score, method, result, evidence,
           objective, methods, sources, sample, performer_label as "performerLabel"
    from audit_plan_items
    where plan_id = ${auditId} and included and (control_id <> '' or test_name <> '')
    order by process_name, id
  `;
  return { audit, items };
}

function blockerOf(audit: AuditRow): string {
  if (audit.completedOn) return "Проверка завершена. Итоги больше не меняются";
  if (audit.submittedOn) return "Результаты у руководителя СУРиВК. Загрузка доступна после возврата на доработку";
  if (audit.status !== "Утверждён" || !audit.startedOn) return "Загрузить итоги можно после утверждения плана тестирования и начала проверки";
  return "";
}

/** Шаблон книги для проверки: строки тестов с текущими значениями и лист рекомендаций. */
export async function importTemplate(sql: Sql, auditId: string): Promise<Grid[]> {
  const { audit, items } = await loadAudit(sql, auditId, false);
  const processes = [...new Map(items.map((item) => [item.processId, item.processName])).values()];
  return [
    {
      name: IMPORT_SHEETS.tests,
      columns: TEST_COLUMNS,
      rows: items.map((item) => [audit.id, String(item.id), item.processName, item.name, item.critical ? "да" : "",
        item.objective, (Array.isArray(item.methods) ? item.methods : []).join("; "), item.sources, item.sample, item.performerLabel,
        item.checked, item.score === null ? "" : String(item.score), item.method, item.evidence, item.result]),
    },
    {
      name: IMPORT_SHEETS.recommendations,
      columns: REC_COLUMNS,
      rows: [[audit.id, items[0] ? String(items[0].id) : "", EXAMPLE, "Строка-пример не загружается", "Владелец процесса",
        "2026-12-31", "Средний", processes[0] ?? "", "", ""]],
    },
    {
      name: IMPORT_SHEETS.help,
      columns: ["Порядок заполнения"],
      rows: [
        [`Книга для проверки ${audit.id} «${audit.name}». Не меняйте столбцы «Проверка» и «Строка».`],
        ["Лист «Тесты»: «Отметка» — Проверен или Не проверялся. Для «Проверен» укажите оценку 0, 1 или 2 и «Как проверяли» (что сделали, какую выборку взяли)."],
        ["«Доказательства» — ссылки, номера документов, рабочие файлы. Столбцы с задачей, методами, источниками, выборкой и исполнителем — из плана тестирования, при загрузке не меняются."],
        ["В карточке теста запишется, кто загрузил результат и когда."],
        ["Оценка: 0 — контроль результативен, 1 — частично, 2 — нерезультативен. «Результат» заполните всегда, для пропуска — причину."],
        ["Пустые «Отметка» и «Результат» оставляют строку без изменений."],
        ["Лист «Рекомендации»: срок (ГГГГ-ММ-ДД) и уровень риска (Высокий, Средний, Низкий) обязательны."],
        ["«Создать задачу в Pyrus» — «да», чтобы после загрузки создать задачу Pyrus (если обмен с Pyrus включён)."],
        ["«Строка теста» — номер строки теста с оценкой 1 или 2 из листа «Тесты». Строку «(пример)» удалите или оставьте: она не загружается."],
        ["После загрузки проверьте итоги в карточке проверки и передайте их руководителю СУРиВК."],
      ],
    },
  ];
}

/** Разбор и проверка книги. Ничего не записывает. */
export async function previewAuditImport(sql: Sql, auditId: string, sheets: Sheets, lock = false): Promise<ImportPreview> {
  const { audit, items } = await loadAudit(sql, auditId, lock);
  const errors: ImportIssue[] = [];
  const skipped: ImportIssue[] = [];
  const tests: TestChange[] = [];
  const byId = new Map(items.map((item) => [item.id, item]));
  const testRows = sheets[IMPORT_SHEETS.tests] ?? [];
  const recRows = sheets[IMPORT_SHEETS.recommendations] ?? [];
  if (!testRows.length && !recRows.length) {
    errors.push({ sheet: "Книга", row: 0, message: `Нет листов «${IMPORT_SHEETS.tests}» и «${IMPORT_SHEETS.recommendations}». Скачайте шаблон этой проверки` });
  }
  if (testRows.length > MAX_ROWS || recRows.length > MAX_ROWS) {
    errors.push({ sheet: "Книга", row: 0, message: `Не больше ${MAX_ROWS} строк на лист` });
  }
  const seen = new Set<number>();
  testRows.slice(0, MAX_ROWS).forEach((row, index) => {
    const line = index + 2;
    const add = (message: string) => errors.push({ sheet: IMPORT_SHEETS.tests, row: line, message });
    const checked = cell(row, "Отметка");
    const result = cell(row, "Результат");
    // «Метод» — название столбца в книгах до этапа 5.
    const method = cell(row, "Как проверяли") || cell(row, "Метод");
    const evidence = cell(row, "Доказательства").slice(0, 4000);
    const scoreRaw = cell(row, "Оценка");
    const rowAudit = cell(row, "Проверка");
    if (!checked && !result && !method && !scoreRaw && !evidence) return;
    if (rowAudit !== audit.id) return add(`Строка относится к проверке «${rowAudit || "не указана"}», а загрузка идёт в ${audit.id}`);
    const itemId = Number(cell(row, "Строка"));
    const item = Number.isInteger(itemId) ? byId.get(itemId) : undefined;
    if (!item) return add("Тест не найден в этой проверке. Не меняйте столбец «Строка»");
    if (seen.has(itemId)) return add("Тест встречается в книге дважды");
    seen.add(itemId);
    if (!["Проверен", "Не проверялся"].includes(checked)) return add("Отметка: Проверен или Не проверялся");
    const score = importScore(scoreRaw);
    const problems = [
      !result ? (checked === "Проверен" ? "заполните результат теста" : "укажите причину, почему тест не проверялся") : "",
      checked === "Проверен" && (score === null || score === "bad") ? "оценка: 0, 1 или 2" : "",
      checked === "Проверен" && !method ? "укажите, как проверяли" : "",
    ].filter(Boolean);
    if (problems.length) return add(problems.join("; ").replace(/^./, (first) => first.toUpperCase()));
    const finalScore = checked === "Проверен" ? (score as number) : null;
    const next = { checked, score: finalScore, method: method.slice(0, 2000), evidence, result: result.slice(0, 2000) };
    tests.push({ row: line, itemId, name: item.name, processName: item.processName, ...next,
      changed: item.checked !== next.checked || item.score !== next.score || item.method !== next.method || item.result !== next.result
        || (item.evidence ?? "") !== next.evidence });
  });
  const finalItem = (id: number) => {
    const change = tests.find((test) => test.itemId === id);
    const item = byId.get(id);
    return item ? { ...item, checked: change?.checked ?? item.checked, score: change ? change.score : item.score } : undefined;
  };
  const processes = new Map<string, string>();
  for (const item of items) processes.set(item.processId, item.processName);
  const existing = new Set((await sql<{ title: string }>`
    select lower(title) as title from recommendations where audit_id = ${auditId} and archived_at is null
  `).map((row) => row.title));
  const recommendations: RecDraft[] = [];
  recRows.slice(0, MAX_ROWS).forEach((row, index) => {
    const line = index + 2;
    const add = (message: string) => errors.push({ sheet: IMPORT_SHEETS.recommendations, row: line, message });
    const title = cell(row, "Рекомендация").slice(0, 300);
    if (!title || title === EXAMPLE) return;
    const rowAudit = cell(row, "Проверка");
    if (rowAudit !== audit.id) return add(`Строка относится к проверке «${rowAudit || "не указана"}», а загрузка идёт в ${audit.id}`);
    const dueOn = importDate(cell(row, "Срок"));
    if (!dueOn) return add("Срок: дата в формате ГГГГ-ММ-ДД");
    const riskLevel = cell(row, "Уровень риска");
    if (!["Высокий", "Средний", "Низкий"].includes(riskLevel)) return add("Уровень риска: Высокий, Средний или Низкий");
    const testToken = cell(row, "Строка теста");
    let testId: number | null = null;
    let processId = "";
    if (testToken) {
      const item = finalItem(Number(testToken));
      if (!item) return add("Строка теста не найдена в этой проверке");
      if (item.checked !== "Проверен" || !item.score) return add("Рекомендацию привязывают к тесту с оценкой 1 или 2");
      testId = item.id;
      processId = item.processId;
    }
    const processToken = cell(row, "Процесс");
    if (!processId && processToken) {
      const found = [...processes.entries()].find(([id, name]) => id === processToken || name.toLowerCase() === processToken.toLowerCase());
      if (!found) return add("Процесс не входит в эту проверку");
      processId = found[0];
    }
    if (!processId && processes.size === 1) processId = [...processes.keys()][0];
    const key = title.toLowerCase();
    if (existing.has(key)) {
      skipped.push({ sheet: IMPORT_SHEETS.recommendations, row: line, message: `Рекомендация «${title}» уже есть в проверке — пропущена` });
      return;
    }
    existing.add(key);
    recommendations.push({ row: line, title, body: cell(row, "Текст").slice(0, 4000), owner: cell(row, "Владелец").slice(0, 200),
      dueOn, riskLevel, testId, processId, processName: processes.get(processId) ?? "", pyrusRef: cell(row, "Номер Pyrus").slice(0, 200),
      createPyrus: /^(да|yes|1|true|\+)$/i.test(cell(row, "Создать задачу в Pyrus")) });
  });
  const blocker = blockerOf(audit);
  const changed = tests.filter((test) => test.changed).length;
  return {
    auditId: audit.id,
    auditName: audit.name,
    ready: !blocker && !errors.length && (changed > 0 || recommendations.length > 0),
    blocker,
    tests,
    recommendations,
    skipped,
    errors,
  };
}

/** Запись загрузки. Вызывается в транзакции: при любой ошибке не записывается ничего. */
export async function applyAuditImport(
  sql: Sql,
  actor: Actor,
  auditId: string,
  sheets: Sheets,
  filename: string,
): Promise<{ tests: number; recommendations: number; skipped: number; pyrus: string[] }> {
  const preview = await previewAuditImport(sql, auditId, sheets, true);
  if (preview.blocker) throw new Error(preview.blocker);
  if (preview.errors.length) throw new Error(`В книге ${preview.errors.length} ошибок. Исправьте строки по предпросмотру`);
  if (!preview.ready) throw new Error("В книге нет изменений для загрузки");
  const changed = preview.tests.filter((test) => test.changed);
  for (const test of changed) {
    await sql`
      update audit_plan_items set checked = ${test.checked}, result = ${test.result}, method = ${test.method}, score = ${test.score},
        evidence = ${test.evidence}, result_by = ${actor.id}, result_by_label = ${actor.label}, result_at = now()
      where id = ${test.itemId} and plan_id = ${auditId}
    `;
  }
  const created: string[] = [];
  const pyrus: string[] = [];
  for (const rec of preview.recommendations) {
    const id = `REC-${(await sql<{ n: number }>`
      insert into id_seq (prefix, n) values ('REC', 1)
      on conflict (prefix) do update set n = id_seq.n + 1 returning n
    `)[0]?.n ?? 1}`;
    await sql`
      insert into recommendations (id, title, body, owner, due_on, status, pyrus_ref, process_id, risk_id, author_label, created_by, risk_level, test_id, audit_id)
      values (${id}, ${rec.title}, ${rec.body}, ${rec.owner}, ${rec.dueOn}, 'Открыта', ${rec.pyrusRef}, ${rec.processId}, '',
              ${actor.label}, ${actor.id}, ${rec.riskLevel}, ${rec.testId}, ${auditId})
    `;
    await recordRecommendationEvents(sql, actor, id, null, { status: "Открыта", dueOn: rec.dueOn, followupNote: "" });
    created.push(id);
    if (rec.createPyrus && !rec.pyrusRef) pyrus.push(id);
  }
  const name = filename.slice(0, 200) || "без имени";
  await logDecision(sql, actor, "plan", auditId, "import",
    `Загружены итоги из файла «${name}»: тестов ${changed.length}, рекомендаций ${created.length}${preview.skipped.length ? `, пропущено ${preview.skipped.length}` : ""}`,
    { file: name, tests: changed.map((test) => test.itemId), recommendations: created });
  return { tests: changed.length, recommendations: created.length, skipped: preview.skipped.length, pyrus };
}
