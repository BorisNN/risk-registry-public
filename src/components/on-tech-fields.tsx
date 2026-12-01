import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Link } from "@tanstack/react-router";
import { Button, ErrorNote, Field, SelectInput } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { onAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getTechCatalog, getTechLink, saveProcessTechExtras, saveTechLink } from "@/lib/registry/on/api";
import type { TechTarget } from "@/lib/registry/on/tech";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export function TechProcessField({
  target,
  deferred = false,
  resetKey = 0,
  onPending,
}: {
  target: TechTarget;
  deferred?: boolean;
  resetKey?: number;
  onPending?: (pending: { code: string | null; incidentOwnerId: string | null } | null) => void;
}) {
  const user = useCurrentUserState().user;
  const { data } = useAuthedQuery(["access"], () => getAccess());
  const access = onAccess(data);
  if (!user || !access.read) return null;
  return <TechProcessBinding key={`${user.id}:${target.kind}:${target.id}:${resetKey}`} userId={user.id} target={target} editable={access.write} owners={(data?.members ?? []).filter(member => member.role === "owner" && !member.userId.startsWith("email:"))} deferred={deferred} onPending={onPending} />;
}

function TechProcessBinding({ userId, target, editable, owners, deferred = false, onPending }: { userId: string; target: TechTarget; editable: boolean; owners: { userId: string; label: string; email: string }[]; deferred?: boolean; onPending?: (pending: { code: string | null; incidentOwnerId: string | null } | null) => void }) {
  const catalog = useAuthedQuery(["on-tech-catalog", userId], () => getTechCatalog());
  const binding = useAuthedQuery(["on-tech-link", userId, target], () => getTechLink({ data: target }));
  const refresh = useRefresh();
  const [draft, setDraft] = useState<string | null>(null);
  const [ownerDraft, setOwnerDraft] = useState<string | undefined>();
  const [busy, setBusy] = useState(false);
  const code = binding.data?.code ?? "";
  const value = draft ?? code;
  const currentOwner = binding.data?.incidentOwnerId ?? "";
  const owner = ownerDraft ?? currentOwner;
  const codes = (catalog.data?.codes ?? []).filter(item => item.active || item.code === code);
  const dirty = value !== code || owner !== currentOwner;
  const signature = dirty ? `${value}\n${owner}` : "";
  const reported = useRef<string | null>(null);
  useEffect(() => {
    if (!onPending || !binding.data) return;
    if (reported.current === signature) return;
    reported.current = signature;
    onPending(signature ? { code: value || null, incidentOwnerId: owner || null } : null);
  }, [binding.data, onPending, owner, signature, value]);

  async function save() {
    setBusy(true);
    try {
      await saveTechLink({ data: { ...target, code: value || null, ...(ownerDraft === undefined ? {} : { incidentOwnerId: owner || null }) } });
      await refresh();
      setDraft(null);
      setOwnerDraft(undefined);
      toast.success("Настройки ТПр сохранены");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  if (binding.isError || catalog.isError) return <ErrorNote message={messageOf(binding.error ?? catalog.error)} />;
  if (!binding.data || !catalog.data) return <p className="text-sm text-muted" role="status">Загружаем коды ТПр</p>;
  if (!editable) return <p className="text-sm text-muted">Код ТПр · {code || "не указан"}</p>;

  return <div className="grid gap-2 rounded-lg border border-line p-3">
    <Field label="Код ТПр для операционной надёжности">
      <SelectInput value={value} disabled={busy} onChange={event => setDraft(event.target.value)}>
        <option value="">Связь не задана</option>
        {codes.map(item => <option key={item.code} value={item.code} disabled={!item.active}>{item.code} · {item.title}{item.active ? "" : " (архив)"}</option>)}
      </SelectInput>
    </Field>
    <Field label="Кто может регистрировать события ОН" hint="По умолчанию регистрирует автор карточки. Для другого владельца выберите его учётную запись.">
      <SelectInput value={owner} disabled={busy} onChange={event => setOwnerDraft(event.target.value)}>
        <option value="">Автор карточки</option>
        {currentOwner && !owners.some(item => item.userId === currentOwner) ? <option value={currentOwner}>Ранее назначенная учётная запись</option> : null}
        {owners.map(item => <option key={item.userId} value={item.userId}>{item.label || item.email}</option>)}
      </SelectInput>
    </Field>
    <div className="flex flex-wrap items-center gap-3">
      {deferred ? <p className="text-sm text-muted">Код ТПр запишется вместе с карточкой. Отмена его не сохраняет.</p> : (
        <Button type="button" variant="secondary" disabled={busy || (value === code && owner === currentOwner)} onClick={() => void save()}>{busy ? "Сохраняем…" : "Сохранить настройки ТПр"}</Button>
      )}
      <Link to="/on/tech-processes" className="text-sm underline underline-offset-2">Справочник ТПр</Link>
    </div>
  </div>;
}

export function ProcessTechExtras({ processId }: { processId: string }) {
  const user = useCurrentUserState().user;
  const { data } = useAuthedQuery(["access"], () => getAccess());
  const access = onAccess(data);
  if (!user || !access.read) return null;
  return <ExtrasBinding key={`${user.id}:${processId}`} userId={user.id} processId={processId} editable={access.write} />;
}

function ExtrasBinding({ userId, processId, editable }: { userId: string; processId: string; editable: boolean }) {
  const catalog = useAuthedQuery(["on-tech-catalog", userId], () => getTechCatalog());
  const binding = useAuthedQuery(["on-tech-link", userId, { kind: "process", id: processId }], () => getTechLink({ data: { kind: "process", id: processId } }));
  const refresh = useRefresh();
  const saved = binding.data?.extras ?? [];
  const [draft, setDraft] = useState<string[] | null>(null);
  const [busy, setBusy] = useState(false);
  const value = draft ?? saved;
  const primary = binding.data?.code ?? "";
  const options = (catalog.data?.codes ?? []).filter((item) => item.code !== primary && (item.active || value.includes(item.code)));
  if (binding.isError || catalog.isError) return <ErrorNote message={messageOf(binding.error ?? catalog.error)} />;
  if (!binding.data || !catalog.data) return null;
  async function save() {
    setBusy(true);
    try {
      await saveProcessTechExtras({ data: { processId, extras: value } });
      setDraft(null);
      await refresh();
      toast.success("Дополнительные коды записаны. Основной код не менялся.");
    } catch (error) {
      toast.error(messageOf(error));
    } finally {
      setBusy(false);
    }
  }
  return <div className="grid gap-2 rounded-lg border border-line p-3">
    <p className="text-sm font-medium">Дополнительные коды ТПр</p>
    <p className="text-sm text-muted">Основной код {primary || "не задан"} по-прежнему один и пишется вместе с карточкой. Дополнительные коды эта кнопка записывает сразу: отмена карточки их не откатывает. Подпроцесс хранит только один код.</p>
    {editable ? options.map((item) => <label key={item.code} className="flex items-start gap-2 text-sm">
      <input type="checkbox" className="mt-1" disabled={busy} checked={value.includes(item.code)} onChange={(event) => {
        const next = event.target.checked ? [...value, item.code] : value.filter((code) => code !== item.code);
        setDraft(next);
      }} />
      {item.code} · {item.title}{item.active ? "" : " (архив)"}
    </label>) : <p className="text-sm">{value.length ? value.join(", ") : "Дополнительных кодов нет."}</p>}
    {editable ? <Button type="button" variant="secondary" disabled={busy || draft === null} onClick={() => void save()}>{busy ? "Сохраняем…" : "Записать дополнительные коды"}</Button> : null}
  </div>;
}

