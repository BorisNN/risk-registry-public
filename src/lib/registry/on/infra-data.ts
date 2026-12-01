import { logDecision, type Actor, type Sql } from "../audit/programs.ts";
import { exchangeError } from "../exchange-error.ts";
import { setItSegments } from "./tech-data.ts";
import type { AssetProfile, AssetProfileInput, CloudInput, Endpoint } from "./infra.ts";

export function listOnAssets(sql: Sql) {
  return sql<AssetProfile>`
    select p.it_id as "itId", i.name, p.kind, p.telecom_operator as "telecomOperator", p.telecom_inn_tin as "telecomInnTin",
      p.ipv4_cidrs as "ipv4Cidrs", p.ipv6_cidrs as "ipv6Cidrs", p.asn, p.location_note as "locationNote",
      p.criticality, p.is_critical_or_event as "criticalOrEvent", p.vendor, p.version, p.hosting,
      array(select code from on_asset_tech_codes where it_id = p.it_id order by code) as codes,
      array(select segment_code from it_tech_segments where it_id = p.it_id order by segment_code) as "segmentCodes",
      array(select o.object_id from on_application_objects o join it_systems a on a.id = o.object_id
        where o.application_id = p.it_id and a.archived_at is null order by o.object_id) as "objectIds",
      array(select l.cloud_id from on_cloud_applications l join cloud_solutions c on c.id = l.cloud_id
        where l.application_id = p.it_id and c.archived_at is null order by l.cloud_id) as "cloudIds"
    from on_asset_profiles p join it_systems i on i.id = p.it_id
    where i.archived_at is null order by i.name, p.it_id
  `;
}

async function checkCodes(sql: Sql, codes: string[], previous: string[]) {
  const added = codes.filter(code => !previous.includes(code));
  const matches = await sql`select code from tech_process_codes where code = any(${added}::text[]) and is_active`;
  if (matches.length !== added.length) throw exchangeError(400, "Выберите действующие коды технологических процессов");
}

async function checkAssets(sql: Sql, ids: string[], kind: AssetProfile["kind"]) {
  const matches = await sql`
    select p.it_id from on_asset_profiles p join it_systems i on i.id = p.it_id
    where p.it_id = any(${ids}::text[]) and p.kind = ${kind} and i.archived_at is null
  `;
  if (matches.length !== ids.length) throw exchangeError(400, "Выберите действующие карточки нужного типа");
}

export async function putOnAsset(sql: Sql, actor: Actor, row: AssetProfileInput) {
  const { itId: id, codes, segmentCodes, objectIds, cloudIds } = row;
  const clouds = await sql`select id from cloud_solutions where id = any(${cloudIds}::int[]) and archived_at is null order by id for share`;
  if (clouds.length !== cloudIds.length) throw exchangeError(400, "Выберите действующие облачные решения");
  if (!(await sql`select id from it_systems where id = ${id} and archived_at is null for update`).length) {
    throw exchangeError(404, "ИТ-объект не найден");
  }
  const [prior] = await sql<{ kind: AssetProfile["kind"]; linked: boolean }>`
    select kind, exists (select 1 from on_application_objects where application_id = ${id} or object_id = ${id})
      or exists (select 1 from on_cloud_applications where application_id = ${id}) as linked
    from on_asset_profiles where it_id = ${id}
  `;
  if (prior && prior.kind !== row.kind && prior.linked) throw exchangeError(409, "Снимите связи с другими карточками перед сменой типа");
  await checkCodes(sql, codes, (await sql<{ code: string }>`select code from on_asset_tech_codes where it_id = ${id}`).map(x => x.code));
  await checkAssets(sql, objectIds, "object");
  await setItSegments(sql, actor, id, segmentCodes);
  await sql`
    insert into on_asset_profiles (it_id, kind, telecom_operator, telecom_inn_tin, ipv4_cidrs, ipv6_cidrs,
      asn, location_note, criticality, is_critical_or_event, vendor, version, hosting)
    values (${id}, ${row.kind}, ${row.telecomOperator}, ${row.telecomInnTin}, ${row.ipv4Cidrs}::text[], ${row.ipv6Cidrs}::text[],
      ${row.asn}, ${row.locationNote}, ${row.criticality}, ${row.criticalOrEvent}, ${row.vendor}, ${row.version}, ${row.hosting})
    on conflict (it_id) do update set kind = excluded.kind, telecom_operator = excluded.telecom_operator,
      telecom_inn_tin = excluded.telecom_inn_tin, ipv4_cidrs = excluded.ipv4_cidrs, ipv6_cidrs = excluded.ipv6_cidrs,
      asn = excluded.asn, location_note = excluded.location_note, criticality = excluded.criticality,
      is_critical_or_event = excluded.is_critical_or_event, vendor = excluded.vendor, version = excluded.version,
      hosting = excluded.hosting, updated_at = now()
  `;
  await sql`delete from on_asset_tech_codes where it_id = ${id} and not (code = any(${codes}::text[]))`;
  await sql`insert into on_asset_tech_codes (it_id, code) select ${id}, unnest(${codes}::text[]) on conflict do nothing`;
  await sql`delete from on_application_objects l using it_systems a where l.application_id = ${id} and a.id = l.object_id
    and a.archived_at is null and not (l.object_id = any(${objectIds}::text[]))`;
  await sql`insert into on_application_objects (application_id, object_id) select ${id}, unnest(${objectIds}::text[]) on conflict do nothing`;
  await sql`delete from on_cloud_applications l using cloud_solutions c where l.application_id = ${id} and c.id = l.cloud_id
    and c.archived_at is null and not (l.cloud_id = any(${cloudIds}::int[]))`;
  await sql`insert into on_cloud_applications (application_id, cloud_id) select ${id}, unnest(${cloudIds}::int[]) on conflict do nothing`;
  await logDecision(sql, actor, "it", id, "on-asset-save", "Сохранена карточка инфраструктуры");
  return { itId: id };
}

export function listContacts(sql: Sql) {
  return sql<Endpoint & { id: number }>`
    select id, kind, value, tech_process_code as code, comment, is_client_facing as "clientFacing"
    from public_endpoints where archived_at is null order by kind, value, id
  `;
}

export async function putContact(sql: Sql, actor: Actor, row: Endpoint) {
  const [prior] = row.id === undefined ? [] : await sql<{ code: string | null }>`
    select tech_process_code as code from public_endpoints where id = ${row.id} and archived_at is null for update
  `;
  if (row.id !== undefined && !prior) throw exchangeError(404, "Контакт не найден");
  await checkCodes(sql, row.code ? [row.code] : [], prior?.code ? [prior.code] : []);
  const [saved] = row.id === undefined
    ? await sql<{ id: number }>`insert into public_endpoints (kind, value, tech_process_code, comment, is_client_facing)
        values (${row.kind}, ${row.value}, ${row.code}, ${row.comment}, ${row.clientFacing}) returning id`
    : await sql<{ id: number }>`update public_endpoints set kind = ${row.kind}, value = ${row.value}, tech_process_code = ${row.code},
        comment = ${row.comment}, is_client_facing = ${row.clientFacing}, updated_at = now() where id = ${row.id} returning id`;
  await logDecision(sql, actor, "on", String(saved.id), "on-contact-save", "Сохранён контакт");
  return saved;
}

export function listClouds(sql: Sql) {
  return sql<CloudInput & { id: number }>`
    select c.id, c.title, c.functionality_codes as functionality, c.categories, c.datacenter_address as "datacenterAddress",
      c.provider_name as "providerName", c.provider_inn_tin as "providerInnTin", c.counterparty_id as "counterpartyId", c.certification_info as certification,
      c.sla_present as "slaPresent", c.resilience_params as resilience,
      array(select code from on_cloud_tech_codes where cloud_id = c.id order by code) as codes,
      array(select l.application_id from on_cloud_applications l join it_systems a on a.id = l.application_id
        where l.cloud_id = c.id and a.archived_at is null order by l.application_id) as "applicationIds"
    from cloud_solutions c where c.archived_at is null order by c.title, c.id
  `;
}

export async function putCloud(sql: Sql, actor: Actor, row: CloudInput) {
  const { id, codes, applicationIds } = row;
  if (id !== undefined && !(await sql`select id from cloud_solutions where id = ${id} and archived_at is null for update`).length) {
    throw exchangeError(404, "Облачное решение не найдено");
  }
  await checkCodes(sql, codes, id === undefined ? [] :
    (await sql<{ code: string }>`select code from on_cloud_tech_codes where cloud_id = ${id}`).map(x => x.code));
  await checkAssets(sql, applicationIds, "application");
  const [saved] = id === undefined
    ? await sql<{ id: number }>`insert into cloud_solutions (title, functionality_codes, categories, datacenter_address, provider_name,
        provider_inn_tin, certification_info, sla_present, resilience_params)
        values (${row.title}, ${row.functionality}::text[], ${row.categories}::text[], ${row.datacenterAddress}, ${row.providerName},
          ${row.providerInnTin}, ${row.certification}, ${row.slaPresent}, ${row.resilience}) returning id`
    : await sql<{ id: number }>`update cloud_solutions set title = ${row.title}, functionality_codes = ${row.functionality}::text[],
        categories = ${row.categories}::text[], datacenter_address = ${row.datacenterAddress}, provider_name = ${row.providerName},
        provider_inn_tin = ${row.providerInnTin}, certification_info = ${row.certification}, sla_present = ${row.slaPresent},
        resilience_params = ${row.resilience}, updated_at = now() where id = ${id} returning id`;
  await sql`delete from on_cloud_tech_codes where cloud_id = ${saved.id} and not (code = any(${codes}::text[]))`;
  await sql`insert into on_cloud_tech_codes (cloud_id, code) select ${saved.id}, unnest(${codes}::text[]) on conflict do nothing`;
  await sql`delete from on_cloud_applications l using it_systems a where l.cloud_id = ${saved.id} and a.id = l.application_id
    and a.archived_at is null and not (l.application_id = any(${applicationIds}::text[]))`;
  await sql`insert into on_cloud_applications (cloud_id, application_id) select ${saved.id}, unnest(${applicationIds}::text[]) on conflict do nothing`;
  await logDecision(sql, actor, "on", String(saved.id), "on-cloud-save", "Сохранено облачное решение");
  if (typeof row.counterpartyId === "string") {
    const raw = row.counterpartyId.trim().slice(0, 40);
    if (!raw) await sql`update cloud_solutions set counterparty_id = null where id = ${saved.id}`;
    else {
      const party = (await sql`select id, name, inn, active from counterparties where id = ${raw}`)[0];
      if (!party) throw exchangeError(400, "Выберите контрагента из справочника");
      if (!party.active) throw exchangeError(400, "Этот контрагент больше не используется");
      await sql`update cloud_solutions set counterparty_id = ${party.id}, provider_name = ${party.name}, provider_inn_tin = ${party.inn || row.providerInnTin} where id = ${saved.id}`;
    }
  }
  return saved;
}

export async function archiveOnInfrastructure(sql: Sql, actor: Actor, kind: "contact" | "cloud", id: number) {
  const rows = kind === "contact"
    ? await sql`update public_endpoints set archived_at = now() where id = ${id} and archived_at is null returning id`
    : await sql`update cloud_solutions set archived_at = now() where id = ${id} and archived_at is null returning id`;
  if (!rows.length) throw exchangeError(404, "Запись не найдена");
  await logDecision(sql, actor, "on", String(id), `on-${kind}-archive`, "Запись перемещена в архив");
  return { id };
}
