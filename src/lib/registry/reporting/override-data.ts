import { randomUUID } from "node:crypto";
import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { validateEndpoint } from "../on/infra-validation.ts";
import { textField } from "../on/tech.ts";
import { COLUMNS, type Completeness, type OverrideInput, type ReportCell, type ReportInput, type ReportOverride,
  type ReportSnapshot, type SectionId } from "./report-model.ts";
import { evaluateReport, manualRow } from "./report-review.ts";
import { reportId } from "./stress-model.ts";

export function listOverrides(sql: Sql, id: number, target?: { section: SectionId; rowKey: string }) {
  return sql.query<ReportOverride>(`
    select section, row_key as "rowKey", column_key as column, value, author_label as author, reason, updated_at::text as "updatedAt"
    from report_pack_overrides where pack_id = $1
    ${target ? "and section = $2 and row_key = $3" : ""}
    order by section, row_key, column_key
  `, target ? [id, target.section, target.rowKey] : [id]);
}

const CONTACT_FIELDS = { domain: "domain", uri: "uri", ipv4: "ip", ipv6: "ip", phone: "phone" } as const;
const NUMERIC = new Set(["minutes", "allowed", "share", "total", "actual"]);

export function validateOverride(raw: unknown): OverrideInput {
  const row = (raw ?? {}) as OverrideInput;
  const section = row.section;
  if (typeof section !== "string" || !Object.hasOwn(COLUMNS, section) || !COLUMNS[section].some(column => column.key === row.column)) throw new Error("Выберите ячейку отчёта");
  if (!["save", "reset", "add"].includes(row.action)) throw new Error("Выберите действие");
  const reason = textField(row.reason, 2000, "Обоснование", true);
  const rowKey = row.action === "add" ? undefined : textField(row.rowKey, 1200, "Строка", true);
  const output = { id: reportId(row.id), section, rowKey, column: row.column, reason, action: row.action };
  if (row.action === "reset") return output;
  const contact = CONTACT_FIELDS[row.column as keyof typeof CONTACT_FIELDS];
  if (row.action === "add" && (section !== "4" || !Object.hasOwn(CONTACT_FIELDS, row.column))) throw new Error("Выберите тип клиентского контакта");
  let value: ReportCell;
  if (row.value === null || row.value === "") value = null;
  else if (NUMERIC.has(row.column)) {
    const decimal = typeof row.value === "number" ? null : textField(row.value, 30, "Показатель", true).replace(",", ".");
    const number = decimal === null ? row.value as number
      : /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)$/.test(decimal) ? Number(decimal) : NaN;
    const valid = Number.isFinite(number) && number >= 0 && (row.column === "share"
      ? number <= 1 && Number(number.toFixed(6)) === number : Number.isSafeInteger(number) && number <= 527040);
    if (!valid) throw new Error(row.column === "share" ? "Укажите долю от 0 до 1 с точностью до 6 знаков" : "Укажите целое число минут от 0 до 527040");
    value = number;
  } else {
    value = textField(row.value, 8000, "Ручное значение");
    if (section === "4" && contact && value) {
      value = validateEndpoint({ kind: contact, value, clientFacing: true, code: null }).value;
      if ((row.column === "ipv4" && value.includes(":")) || (row.column === "ipv6" && !value.includes(":"))) throw new Error("Проверьте версию IP-адреса");
    }
    if (row.column === "sla" && value && !["Да", "Нет"].includes(value)) throw new Error("Укажите «Да» или «Нет»");
    value ||= null;
  }
  if (row.action === "add" && value === null) throw new Error("Заполните значение контакта");
  return { ...output, value };
}

export function legacySnapshot(snapshot: ReportSnapshot, checks: Completeness, updatedAt: string): ReportSnapshot {
  if (snapshot.generatedOn) return snapshot;
  const byKey = new Map(checks.checks.map(check => [check.key, check.level]));
  return { ...snapshot, generatedOn: updatedAt.slice(0, 10), sections: snapshot.sections.map(section => ({
    ...section, rows: section.rows.filter(row => !row.removed).map(row => {
      let legacyAsset: unknown;
      if (section.id === "3") {
        try { legacyAsset = JSON.parse(row.key)[0]; } catch { /* Old custom key. */ }
      }
      const asset = section.id === "3" ? legacyAsset : section.id === "5" || section.id === "6" ? row.values.app : null;
      return { ...row, sourceCode: String(row.values.code ?? ""), assetIds: typeof asset === "string" ? [asset] : [],
        ...(section.id === "1" ? { confirmedMinutes: byKey.get(`hours:${row.values.code}`) === "ok" } : {}) };
    }),
  })) };
}

export async function overrideCell(sql: Sql, actor: Actor, input: OverrideInput) {
  const [pack] = await sql<ReportInput & { status: string; updatedAt: string; computed: ReportSnapshot; originalChecks: Completeness; baselineId: number | null }>`
    select period_type as period, period_year as year, organization, families, force_full as full, exclusions, status,
      updated_at::text as "updatedAt", coalesce(computed_snapshot, snapshot) as computed,
      coalesce(computed_completeness, completeness) as "originalChecks", baseline_id as "baselineId"
    from report_packs where id = ${input.id} for update
  `;
  if (!pack || pack.status !== "draft") throw exchangeError(409, "Ручные значения меняются только в черновике");
  const computed = legacySnapshot(pack.computed, pack.originalChecks, pack.updatedAt);
  const rowKey = input.action === "add" ? `manual:${randomUUID()}` : input.rowKey!;
  const source = computed.sections.find(section => section.id === input.section)?.rows.find(row => row.key === rowKey && !row.removed);
  const existing = input.action === "add" ? [] : await listOverrides(sql, input.id, { section: input.section, rowKey });
  if (!source && !existing.length && input.action !== "add") throw exchangeError(404, "Строка не найдена");
  if (input.action === "reset") {
    if (!(await sql`delete from report_pack_overrides where pack_id = ${input.id} and section = ${input.section}
      and row_key = ${rowKey} and column_key = ${input.column} returning row_key`).length) throw exchangeError(404, "Ручная правка не найдена");
  } else {
    if (input.column === "code" && input.value && !(await sql`select code from tech_process_codes
      where code = ${input.value} and is_active and operator_family = any(${pack.families}::text[])`).length) {
      throw exchangeError(400, "Выберите действующий код ТПр выбранного вида деятельности");
    }
    if (input.column === "segment" && input.value && !(await sql`select code from tech_segments where code = ${input.value}`).length) {
      throw exchangeError(400, "Укажите код из справочника технологических участков");
    }
    await sql`insert into report_pack_overrides (pack_id, section, row_key, column_key, value, reason, author_id, author_label)
      values (${input.id}, ${input.section}, ${rowKey}, ${input.column}, ${JSON.stringify(input.value ?? null)}::jsonb, ${input.reason}, ${actor.id}, ${actor.label})
      on conflict (pack_id, section, row_key, column_key) do update set value = excluded.value, reason = excluded.reason,
        author_id = excluded.author_id, author_label = excluded.author_label, updated_at = now()`;
  }
  const [baseline] = pack.baselineId ? await sql<{ snapshot: ReportSnapshot }>`select snapshot from report_packs where id = ${pack.baselineId}` : [];
  const overrides = await listOverrides(sql, input.id);
  const result = evaluateReport(computed, pack, baseline?.snapshot.sections ?? null, overrides);
  await sql`update report_packs set computed_snapshot = ${JSON.stringify(computed)}::jsonb, computed_completeness = ${JSON.stringify(pack.originalChecks)}::jsonb,
    snapshot = ${JSON.stringify(result.snapshot)}::jsonb, completeness = ${JSON.stringify(result.completeness)}::jsonb, updated_at = now()
    where id = ${input.id}`;
  const before = existing.find(cell => cell.column === input.column);
  await logDecision(sql, actor, "report_pack", String(input.id), `report-override-${input.action}`,
    input.action === "reset" ? "Ручная правка сборника сброшена" : "Сохранено ручное значение сборника",
    { section: input.section, rowKey, column: input.column, before: before ? before.value : source?.values[input.column] ?? null,
      after: input.action === "reset" ? source?.values[input.column] ?? null : input.value ?? null, reason: input.reason });
  return { id: input.id, rowKey };
}

export async function reapplyOverrides(sql: Sql, actor: Actor, id: number, computed: ReportSnapshot, input: ReportInput, previous: ReportSnapshot | null) {
  const rows = new Map(computed.sections.map(section => [section.id, new Set(section.rows.filter(row => !row.removed).map(row => row.key))]));
  const active: ReportOverride[] = [];
  const removed = new Map<string, { section: SectionId; rowKey: string }>();
  for (const item of await listOverrides(sql, id)) {
    if (manualRow(item.rowKey) || rows.get(item.section)?.has(item.rowKey)) active.push(item);
    else removed.set(JSON.stringify([item.section, item.rowKey]), { section: item.section, rowKey: item.rowKey });
  }
  if (removed.size) {
    await sql`
      delete from report_pack_overrides as cell
      using jsonb_to_recordset(${JSON.stringify([...removed.values()])}::jsonb) as old_rows(section text, "rowKey" text)
      where cell.pack_id = ${id} and cell.section = old_rows.section and cell.row_key = old_rows."rowKey"
    `;
    await logDecision(sql, actor, "report_pack", String(id), "report-override-prune",
      "Ручные правки по исчезнувшим строкам сняты при пересборке", { rows: [...removed.keys()] });
  }
  return evaluateReport(computed, input, previous?.sections ?? null, active);
}
