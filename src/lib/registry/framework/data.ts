import type { Sql } from "../audit/programs.ts";
import type { FrameworkCode, Measure, MeasureInput } from "./catalog.ts";

const COLUMNS = `id, framework_code as "frameworkCode", clause_code as "clauseCode", title_ru as title,
  description, applicability_hint as applicability, sort_order as "sortOrder", is_active as active`;

export function listMeasures(sql: Sql, code: FrameworkCode | "", includeInactive: boolean) {
  return sql.query<Measure>(`select ${COLUMNS} from framework_measures
    where ($1 = '' or framework_code = $1) and ($2 or is_active)
    order by framework_code, sort_order, clause_code`, [code, includeInactive]);
}

export async function saveMeasure(sql: Sql, row: MeasureInput, createOnly = false) {
  const [saved] = await sql.query<Measure>(`
    insert into framework_measures (framework_code, clause_code, title_ru, description, applicability_hint, sort_order, is_active)
    values ($1, $2, $3, $4, $5, $6, $7)
    on conflict (framework_code, clause_code) ${createOnly ? "do nothing" : `do update set title_ru = excluded.title_ru,
      description = excluded.description, applicability_hint = excluded.applicability_hint,
      sort_order = excluded.sort_order, is_active = excluded.is_active`}
    returning ${COLUMNS}
  `, [row.frameworkCode, row.clauseCode, row.title, row.description, row.applicability, row.sortOrder, row.active]);
  return saved;
}
