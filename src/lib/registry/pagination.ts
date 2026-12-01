export type PageInput = { page?: number; size?: number };
export type Page<T> = { rows: T[]; page: number; size: number; hasNext: boolean };

export function normalizePage(input: PageInput) {
  const page = Math.min(1_000_000, Math.max(1, Math.trunc(Number(input.page) || 1)));
  const size = [25, 50, 100].includes(Number(input.size)) ? Number(input.size) : 50;
  return { page, size, offset: (page - 1) * size };
}

export function pageResult<T>(rows: T[], page: ReturnType<typeof normalizePage>): Page<T> {
  return { rows: rows.slice(0, page.size), page: page.page, size: page.size, hasNext: rows.length > page.size };
}
