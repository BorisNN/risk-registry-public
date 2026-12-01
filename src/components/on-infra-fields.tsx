import { useState } from "react";
import { Link } from "@tanstack/react-router";
import { toast } from "sonner";
import { Button, ErrorNote, Field, SelectInput, TextArea, TextInput } from "@/components/ui";
import { useCurrentUserState } from "@/lib/auth/use-current-user";
import { onAccess } from "@/lib/registry/access";
import { getAccess } from "@/lib/registry/api";
import { messageOf } from "@/lib/registry/format";
import { getItSegments, getTechCatalog } from "@/lib/registry/on/api";
import { getOnAssets, getOnClouds, saveOnAsset } from "@/lib/registry/on/infra-api";
import { ASSET_KINDS, HOSTING, type AssetProfile, type AssetProfileInput } from "@/lib/registry/on/infra";
import { useAuthedQuery, useRefresh } from "@/lib/registry/use-data";

export function useOnAssetAccess() {
  const userId = useCurrentUserState().user?.id ?? "";
  const { data, error, isPending } = useAuthedQuery(["access"], () => getAccess());
  const scope = onAccess(data);
  const read = scope.read && Boolean(data?.isAdmin || data?.allows["view.assets"]);
  return { userId, read, write: read && scope.write, canArchive: Boolean(data?.isAdmin || data?.allows["act.archive"]), permissionPending: isPending, permissionError: error };
}

export function useOnAssetProfiles() {
  const access = useOnAssetAccess();
  const profiles = useAuthedQuery(["on-assets", access.userId], () => getOnAssets(), access.read);
  return { ...access, profiles };
}

export function OnChoices<T extends string | number>({ title, options, value, change }: {
  title: string;
  options: { key: T; label: string }[];
  value: T[];
  change: (value: T[]) => void;
}) {
  return <details className="rounded-sm border border-line p-3">
    <summary className="cursor-pointer text-sm font-medium">{title} · {value.length}</summary>
    <div role="group" aria-label={title} className="mt-2 grid max-h-52 gap-2 overflow-y-auto">
      {!options.length ? <p className="text-sm text-muted">Доступных записей нет</p> : null}
      {options.map(option => <label key={option.key} className="flex items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1" checked={value.includes(option.key)}
          onChange={event => change(event.target.checked ? [...value, option.key] : value.filter(key => key !== option.key))} />
        <span>{option.label}</span>
      </label>)}
    </div>
  </details>;
}

export function useOnCodeOptions(value: string[], enabled = true) {
  const userId = useCurrentUserState().user?.id ?? "";
  const catalog = useAuthedQuery(["on-tech-catalog", userId], () => getTechCatalog(), enabled);
  const options = (catalog.data?.codes ?? []).filter(code => code.active || value.includes(code.code))
    .map(code => ({ key: code.code, label: `${code.code} · ${code.title}${code.active ? "" : " (архив)"}` }));
  return { catalog, options };
}

function blankAsset(itId: string, segmentCodes: string[]): AssetProfileInput {
  return { itId, kind: "object", codes: [], segmentCodes, objectIds: [], cloudIds: [], telecomOperator: "",
    telecomInnTin: "", ipv4Cidrs: [], ipv6Cidrs: [], asn: "", locationNote: "", criticality: "", criticalOrEvent: false,
    vendor: "", version: "", hosting: "" };
}

export function OnAssetProfileField({ id }: { id: string }) {
  const access = useOnAssetAccess();
  return access.read ? <AssetProfileField key={`${access.userId}:${id}`} id={id} /> : null;
}

function AssetProfileField({ id }: { id: string }) {
  const { userId, write, profiles } = useOnAssetProfiles();
  const prior = profiles.data?.find(row => row.itId === id);
  const segments = useAuthedQuery(["on-it-segments", userId, id], () => getItSegments({ data: id }), !prior);
  const clouds = useAuthedQuery(["on-clouds", userId], () => getOnClouds());
  const refresh = useRefresh();
  const [draft, setDraft] = useState<AssetProfileInput | null>(null);
  const [busy, setBusy] = useState(false);
  const row = draft ?? prior ?? blankAsset(id, segments.data ?? []);
  const { catalog, options } = useOnCodeOptions(row.codes);
  const problem = profiles.error ?? catalog.error ?? clouds.error ?? (prior ? null : segments.error);

  function patch<K extends keyof AssetProfileInput>(key: K, value: AssetProfileInput[K]) {
    setDraft({ ...row, [key]: value });
  }
  async function save() {
    setBusy(true);
    try {
      await saveOnAsset({ data: { ...row, ipv4Cidrs: row.ipv4Cidrs.filter(value => value.trim()), ipv6Cidrs: row.ipv6Cidrs.filter(value => value.trim()) } });
      await refresh();
      setDraft(null);
      toast.success("Карточка операционной надёжности сохранена");
    } catch (error) { toast.error(messageOf(error)); }
    finally { setBusy(false); }
  }

  return <details className="rounded-sm border border-line p-3">
    <summary className="cursor-pointer font-medium">Операционная надёжность{prior ? ` · ${ASSET_KINDS[prior.kind]}` : ""}</summary>
    {problem ? <ErrorNote message={messageOf(problem)} /> : !profiles.data || !catalog.data || !clouds.data || (!prior && !segments.data)
      ? <p role="status" className="mt-3 text-sm text-muted">Загружаем карточку</p>
      : !prior && !write ? <p className="mt-3 text-sm text-muted">Профиль операционной надёжности не заполнен.</p>
      : <fieldset className="mt-3 grid gap-3" disabled={busy || !write}>
        <Field label="Тип карточки">
          <SelectInput value={row.kind} onChange={event => patch("kind", event.target.value as AssetProfileInput["kind"])}>
            {Object.entries(ASSET_KINDS).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </SelectInput>
        </Field>
        <OnChoices title="Технологические процессы" options={options} value={row.codes} change={value => patch("codes", value)} />
        <OnChoices title="Технологические участки" options={catalog.data.segments.map(s => ({ key: s.code, label: `${s.code} · ${s.title}` }))}
          value={row.segmentCodes} change={value => patch("segmentCodes", value)} />
        {row.kind === "object" ? <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Оператор связи"><TextInput value={row.telecomOperator} onChange={e => patch("telecomOperator", e.target.value)} /></Field>
            <Field label="ИНН или TIN оператора"><TextInput value={row.telecomInnTin} onChange={e => patch("telecomInnTin", e.target.value)} /></Field>
            <Field label="IPv4" hint="Разделяйте адреса и подсети запятыми"><TextInput value={row.ipv4Cidrs.join(",")} onChange={e => patch("ipv4Cidrs", e.target.value.split(","))} /></Field>
            <Field label="IPv6" hint="Разделяйте адреса и подсети запятыми"><TextInput value={row.ipv6Cidrs.join(",")} onChange={e => patch("ipv6Cidrs", e.target.value.split(","))} /></Field>
            <Field label="Номер автономной системы (ASN)"><TextInput value={row.asn} onChange={e => patch("asn", e.target.value)} /></Field>
            <Field label="Критичность"><TextInput value={row.criticality} onChange={e => patch("criticality", e.target.value)} /></Field>
          </div>
          <Field label="Размещение"><TextArea value={row.locationNote} onChange={e => patch("locationNote", e.target.value)} /></Field>
        </> : <>
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={row.criticalOrEvent} onChange={e => patch("criticalOrEvent", e.target.checked)} />Критичная к событию операционного риска</label>
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Поставщик"><TextInput value={row.vendor} onChange={e => patch("vendor", e.target.value)} /></Field>
            <Field label="Версия"><TextInput value={row.version} onChange={e => patch("version", e.target.value)} /></Field>
          </div>
          <Field label="Тип размещения"><SelectInput value={row.hosting} onChange={e => patch("hosting", e.target.value as AssetProfileInput["hosting"])}>
            <option value="">Не указан</option>
            {Object.entries(HOSTING).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
          </SelectInput></Field>
          <OnChoices title="Объекты информатизации" options={profiles.data.filter(a => a.kind === "object" && a.itId !== id).map(a => ({ key: a.itId, label: a.name }))}
            value={row.objectIds} change={value => patch("objectIds", value)} />
          <OnChoices title="Облачные решения" options={clouds.data.map(c => ({ key: c.id, label: c.title }))}
            value={row.cloudIds} change={value => patch("cloudIds", value)} />
        </>}
        {write ? <Button variant="secondary" className="justify-self-start" disabled={busy || (!!prior && !draft)} onClick={() => void save()}>
          {busy ? "Сохраняем…" : "Сохранить профиль ОН"}
        </Button> : null}
      </fieldset>}
  </details>;
}

export function OnAssetLinkDetails({ row }: { row: AssetProfile | undefined }) {
  if (!row) return null;
  return <p>{ASSET_KINDS[row.kind]}{row.codes.length ? ` · ${row.codes.join(", ")}` : ""} · <Link data-card-navigation="related" to="/assets" search={{ card: `it:${row.itId}` }} className="underline underline-offset-2">Открыть карточку</Link></p>;
}
