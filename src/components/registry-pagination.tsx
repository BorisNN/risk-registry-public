import { Button, SelectInput } from "./ui";

export function RegistryPagination({ page, size, count, hasNext, busy, onPage, onSize }: {
  page: number; size: number; count: number; hasNext: boolean; busy: boolean;
  onPage: (page: number) => void; onSize: (size: number) => void;
}) {
  return <nav aria-label="Страницы реестра" className="flex flex-wrap items-center gap-3">
    <p aria-live="polite" className="text-sm text-muted">{count ? `Записи ${(page - 1) * size + 1}–${(page - 1) * size + count}` : "Записей на странице нет"} · Страница {page}</p>
    <Button variant="secondary" disabled={busy || page === 1} onClick={() => onPage(page - 1)}>Назад</Button>
    <Button variant="secondary" disabled={busy || !hasNext} onClick={() => onPage(page + 1)}>Далее</Button>
    <SelectInput aria-label="Записей на странице" value={size} disabled={busy} onChange={event => onSize(Number(event.target.value))}>
      {[25, 50, 100].map(value => <option key={value} value={value}>По {value}</option>)}
    </SelectInput>
  </nav>;
}
