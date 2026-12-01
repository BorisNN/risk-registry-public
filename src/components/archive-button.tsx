import { useState } from "react";
import { toast } from "sonner";
import { Button, Modal } from "@/components/ui";
import { messageOf } from "@/lib/registry/format";

export function ArchiveButton({
  title,
  onConfirm,
}: {
  title: string;
  onConfirm: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className="text-sm text-muted underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
        В архив
      </button>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={title}>
        <p className="text-sm text-muted">Запись будет перемещена в архив. Администратор сможет восстановить её в разделе «Роли».</p>
        <div className="mt-4 flex gap-2">
          <Button
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                setOpen(false);
              } catch (error) {
                toast.error(messageOf(error));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Убираем…" : "Да, убрать в архив"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Оставить</Button>
        </div>
      </Modal>
    </>
  );
}

export function PurgeButton({
  title,
  onConfirm,
}: {
  title: string;
  onConfirm: () => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button type="button" className="text-sm text-danger underline-offset-2 hover:underline" onClick={() => setOpen(true)}>
        Удалить навсегда
      </button>
      <Modal open={open} onClose={() => !busy && setOpen(false)} title={title}>
        <p className="text-sm text-muted">Запись будет удалена без возможности восстановления.</p>
        <div className="mt-4 flex gap-2">
          <Button
            variant="danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true);
              try {
                await onConfirm();
                setOpen(false);
              } catch (error) {
                toast.error(messageOf(error));
              } finally {
                setBusy(false);
              }
            }}
          >
            {busy ? "Удаляем…" : "Да, удалить"}
          </Button>
          <Button variant="ghost" disabled={busy} onClick={() => setOpen(false)}>Оставить</Button>
        </div>
      </Modal>
    </>
  );
}

