import { useState } from "react";
import { toast } from "sonner";
import { Button, Panel, TableWrap, Td, Th } from "@/components/ui";
import { getAuditImportTemplate, importAuditResults } from "@/lib/registry/api";
import type { ImportPreview } from "@/lib/registry/audit/import";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import { useRefresh } from "@/lib/registry/use-data";

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });
}

/** Загрузка итогов тестирования и рекомендаций из книги в одну проверку: шаблон → предпросмотр → запись. */
export function AuditImportPanel({ auditId }: { auditId: string }) {
  const refresh = useRefresh();
  const [busy, setBusy] = useState("");
  const [file, setFile] = useState<{ name: string; base64: string } | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);

  async function template() {
    setBusy("template");
    try {
      const out = await getAuditImportTemplate({ data: auditId });
      downloadBase64(out.filename, out.contentBase64, out.mime);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy("");
    }
  }

  async function check(picked: File) {
    setBusy("preview");
    setPreview(null);
    try {
      const base64 = await fileToBase64(picked);
      setFile({ name: picked.name, base64 });
      const out = await importAuditResults({ data: { auditId, filename: picked.name, contentBase64: base64 } });
      setPreview(out.preview);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy("");
    }
  }

  async function apply() {
    if (!file) return;
    setBusy("apply");
    try {
      const out = await importAuditResults({ data: { auditId, filename: file.name, contentBase64: file.base64, apply: true } });
      const applied = out.applied;
      setPreview(null);
      setFile(null);
      await refresh();
      toast.success(applied
        ? `Записано: тестов ${applied.tests}, рекомендаций ${applied.recommendations}${applied.skipped ? `, пропущено ${applied.skipped}` : ""}${applied.pyrusCreated.length ? `, задач Pyrus создано ${applied.pyrusCreated.length}` : ""}. Передайте итоги руководителю СУРиВК.`
        : "Книга записана");
      if (applied?.pyrusErrors.length) toast.error(`Задачи Pyrus не созданы: ${applied.pyrusErrors.join("; ")}. Повторите из карточки рекомендации.`);
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy("");
    }
  }

  const changed = preview?.tests.filter((row) => row.changed) ?? [];
  return (
    <Panel className="grid gap-3">
      <h2 className="text-xl">Загрузить итоги из книги</h2>
      <p className="text-sm text-muted">
        Скачайте шаблон этой проверки, заполните лист «Тесты» (отметка, оценка, как проверяли, доказательства, результат) и лист «Рекомендации» (срок и уровень риска обязательны; «Создать задачу в Pyrus» — «да», если нужна задача), затем загрузите книгу XLSX или CSV.
        Сначала вы увидите предпросмотр и ошибки по строкам; в проверку ничего не попадёт, пока вы не нажмёте «Записать». Итоги после загрузки
        по-прежнему передаются руководителю СУРиВК на согласование.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <Button variant="secondary" disabled={Boolean(busy)} onClick={() => void template()}>{busy === "template" ? "Готовим шаблон…" : "Скачать шаблон проверки"}</Button>
        <label className="text-sm">
          <span className="sr-only">Книга с итогами</span>
          <input type="file" accept=".xlsx,.csv" disabled={Boolean(busy)} onChange={(event) => {
            const picked = event.target.files?.[0];
            event.target.value = "";
            if (picked) void check(picked);
          }} />
        </label>
        {busy === "preview" ? <span className="text-sm text-muted">Проверяем книгу…</span> : null}
      </div>
      {preview ? (
        <div className="grid gap-3">
          <p className="text-sm font-medium">
            Книга «{file?.name}»: тестов к обновлению {changed.length}, новых рекомендаций {preview.recommendations.length}
            {preview.skipped.length ? `, пропущено ${preview.skipped.length}` : ""}, ошибок {preview.errors.length}.
          </p>
          {preview.blocker ? <p className="text-sm text-danger">{preview.blocker}</p> : null}
          {preview.errors.length ? (
            <TableWrap>
              <thead><tr><Th>Лист</Th><Th>Строка</Th><Th>Ошибка</Th></tr></thead>
              <tbody>
                {preview.errors.map((issue, index) => (
                  <tr key={index}><Td>{issue.sheet}</Td><Td>{issue.row}</Td><Td className="text-danger">{issue.message}</Td></tr>
                ))}
              </tbody>
            </TableWrap>
          ) : null}
          {changed.length ? (
            <TableWrap>
              <thead><tr><Th>Строка</Th><Th>Тест</Th><Th>Отметка</Th><Th>Оценка</Th><Th>Как проверяли и доказательства</Th><Th>Результат</Th></tr></thead>
              <tbody>
                {changed.map((row) => (
                  <tr key={row.itemId}><Td>{row.row}</Td><Td>{row.name}<span className="block text-xs text-muted">{row.processName}</span></Td><Td>{row.checked}</Td><Td>{row.score ?? "—"}</Td><Td>{row.method || "—"}{row.evidence ? <span className="block text-xs text-muted">Доказательства: {row.evidence}</span> : null}</Td><Td>{row.result || "—"}</Td></tr>
                ))}
              </tbody>
            </TableWrap>
          ) : null}
          {preview.recommendations.length ? (
            <TableWrap>
              <thead><tr><Th>Строка</Th><Th>Рекомендация</Th><Th>Уровень риска</Th><Th>Срок</Th><Th>Владелец</Th><Th>Pyrus</Th></tr></thead>
              <tbody>
                {preview.recommendations.map((row) => (
                  <tr key={row.row}><Td>{row.row}</Td><Td>{row.title}<span className="block text-xs text-muted">{row.processName}</span></Td><Td>{row.riskLevel}</Td><Td>{row.dueOn}</Td><Td>{row.owner || "—"}</Td><Td>{row.pyrusRef ? `№${row.pyrusRef}` : row.createPyrus ? "создать задачу" : "—"}</Td></tr>
                ))}
              </tbody>
            </TableWrap>
          ) : null}
          {preview.skipped.length ? (
            <ul className="grid gap-1 text-sm text-muted">
              {preview.skipped.map((issue, index) => <li key={index}>{issue.sheet}, строка {issue.row}: {issue.message}</li>)}
            </ul>
          ) : null}
          <div className="flex flex-wrap gap-2">
            <Button disabled={Boolean(busy) || !preview.ready} onClick={() => void apply()}>{busy === "apply" ? "Записываем…" : "Записать в проверку"}</Button>
            <Button variant="ghost" disabled={Boolean(busy)} onClick={() => { setPreview(null); setFile(null); }}>Отменить</Button>
          </div>
          {!preview.ready && !preview.blocker && !preview.errors.length ? <p className="text-sm text-muted">В книге нет изменений для записи.</p> : null}
          {!preview.ready && preview.errors.length ? <p className="text-sm text-muted">Исправьте ошибки в книге и загрузите её снова.</p> : null}
        </div>
      ) : null}
    </Panel>
  );
}
