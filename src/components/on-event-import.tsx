import { useState } from "react";
import { toast } from "sonner";
import { Button, ErrorNote, Field, Modal, TableWrap, Td, TextInput, Th } from "@/components/ui";
import { downloadBase64, messageOf } from "@/lib/registry/format";
import { downloadOnEventTemplate, uploadOnEvents } from "@/lib/registry/on/events-api";
import type { EventImportRow } from "@/lib/registry/on/events";
import { useRefresh } from "@/lib/registry/use-data";

function fileData(file: File) {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",")[1] ?? "");
    reader.onerror = () => reject(new Error("Не удалось прочитать файл"));
    reader.readAsDataURL(file);
  });
}

export function OnEventImport({ close }: { close: () => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [rows, setRows] = useState<EventImportRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const refresh = useRefresh();
  const validated = rows.length > 0 && rows.every(row => !row.error && !row.id);

  async function download() {
    setBusy(true);
    try {
      const template = await downloadOnEventTemplate();
      downloadBase64(template.filename, template.contentBase64, template.mime);
    } catch (err) { setError(messageOf(err)); }
    finally { setBusy(false); }
  }

  async function upload(apply: boolean) {
    if (!file) return;
    setError("");
    setBusy(true);
    try {
      if (file.size > 2_000_000) throw new Error("Загрузите книгу XLSX размером до 2 МБ");
      const result = await uploadOnEvents({ data: { filename: file.name, contentBase64: await fileData(file), apply } });
      setRows(result.rows);
      if (result.saved) {
        await refresh();
        toast.success(`Событий загружено: ${result.saved}`);
      }
    } catch (err) { setError(messageOf(err)); setRows([]); }
    finally { setBusy(false); }
  }

  return <Modal open onClose={() => { if (!busy) close(); }} wide title="Импорт событий ОН">
    <div className="grid gap-4">
      <p className="text-sm text-muted">Сначала проверьте книгу. После исправления всех ошибок загрузите события в реестр.</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={busy} onClick={() => void download()}>Скачать шаблон XLSX</Button>
      </div>
      <Field label="Книга XLSX"><TextInput type="file" accept=".xlsx" disabled={busy}
        onChange={e => { setFile(e.target.files?.[0] ?? null); setRows([]); setError(""); }} /></Field>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" disabled={!file || busy} onClick={() => void upload(false)}>Проверить файл</Button>
        <Button disabled={busy || !validated} onClick={() => void upload(true)}>Загрузить события</Button>
        {busy ? <p role="status" className="self-center text-sm text-muted">Обрабатываем…</p> : null}
      </div>
      {error ? <ErrorNote message={error} /> : null}
      {rows.length ? <TableWrap><thead><tr><Th>Строка</Th><Th>Внешний номер</Th><Th>Результат</Th></tr></thead>
        <tbody>{rows.map(row => <tr key={row.row}><Td>{row.row}</Td><Td>{row.externalNo || "—"}</Td>
          <Td>{row.error || (row.id ? `Загружено · ${row.id}` : "Готово к загрузке")}</Td></tr>)}</tbody>
      </TableWrap> : null}
    </div>
  </Modal>;
}
