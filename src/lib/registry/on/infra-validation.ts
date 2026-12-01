import { isIP } from "node:net";
import { domainToASCII } from "node:url";
import { ASSET_KINDS, CLOUD_CATEGORIES, CLOUD_FUNCTIONS, ENDPOINT_KINDS, HOSTING, type AssetProfileInput, type CloudInput, type Endpoint } from "./infra.ts";
import { codeField, textField } from "./tech.ts";

function enumValue<T extends object>(value: unknown, values: T, message: string): keyof T {
  if (typeof value !== "string" || !Object.hasOwn(values, value)) throw new Error(message);
  return value as keyof T;
}

function list<T>(raw: unknown, parse: (value: unknown) => T, max = 100): T[] {
  if (!Array.isArray(raw) || raw.length > max) throw new Error("Проверьте список значений");
  return [...new Set(raw.map(parse))];
}

function flag(value: unknown) {
  if (typeof value !== "boolean") throw new Error("Укажите значение переключателя");
  return value;
}

export function positiveId(value: unknown) {
  if (typeof value !== "number" || !Number.isInteger(value) || value < 1 || value > 2147483647) throw new Error("Укажите номер записи");
  return value;
}

function optionalId(value: unknown) {
  return value === undefined ? undefined : positiveId(value);
}

function ipValue(value: unknown, family?: number) {
  const text = textField(value, 80, "IP-адрес или подсеть", true);
  const [ip, prefix, extra] = text.split("/");
  const version = ip.includes("%") ? 0 : isIP(ip);
  if (!version || (family && version !== family) || extra !== undefined ||
      (prefix !== undefined && (!/^\d{1,3}$/.test(prefix) || Number(prefix) > (version === 4 ? 32 : 128)))) {
    throw new Error(`Проверьте IP-адрес или подсеть: ${text}`);
  }
  return text;
}

const refId = (value: unknown) => textField(value, 80, "Связанная карточка", true);

export function validateAssetProfile(raw: unknown): AssetProfileInput {
  const row = (raw ?? {}) as AssetProfileInput;
  const kind = enumValue(row.kind, ASSET_KINDS, "Выберите тип записи");
  const object = kind === "object";
  const asn = object ? textField(row.asn ?? "", 20, "ASN").replace(/^AS/i, "") : "";
  if (asn && (!/^\d+$/.test(asn) || Number(asn) < 1 || Number(asn) > 4294967295)) throw new Error("Проверьте номер автономной системы");
  return { itId: refId(row.itId), kind, codes: list(row.codes, codeField), segmentCodes: list(row.segmentCodes, codeField, 5),
    objectIds: object ? [] : list(row.objectIds, refId), cloudIds: object ? [] : list(row.cloudIds, positiveId),
    telecomOperator: object ? textField(row.telecomOperator ?? "", 240, "Оператор связи") : "",
    telecomInnTin: object ? textField(row.telecomInnTin ?? "", 80, "ИНН или TIN") : "",
    ipv4Cidrs: object ? list(row.ipv4Cidrs, item => ipValue(item, 4)) : [],
    ipv6Cidrs: object ? list(row.ipv6Cidrs, item => ipValue(item, 6)) : [],
    asn, locationNote: object ? textField(row.locationNote ?? "", 1000, "Размещение") : "",
    criticality: object ? textField(row.criticality ?? "", 120, "Критичность") : "",
    criticalOrEvent: object ? false : flag(row.criticalOrEvent),
    vendor: object ? "" : textField(row.vendor ?? "", 240, "Поставщик"),
    version: object ? "" : textField(row.version ?? "", 120, "Версия"),
    hosting: object || row.hosting === "" ? "" : enumValue(row.hosting, HOSTING, "Выберите вариант размещения"),
  };
}

export function validateEndpoint(raw: unknown): Endpoint {
  const row = (raw ?? {}) as Endpoint;
  const kind = enumValue(row.kind, ENDPOINT_KINDS, "Выберите тип контакта");
  let value = textField(row.value, 1000, "Адрес или телефон", true);
  if (kind === "ip") value = ipValue(value);
  if (kind === "domain") {
    if (/[\/:@?#\s]/.test(value)) throw new Error("Укажите доменное имя без протокола и пути");
    const ascii = domainToASCII(value.toLowerCase().replace(/\.$/, ""));
    if (ascii.length > 253 || !ascii.includes(".") || isIP(ascii) ||
      !ascii.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/.test(label))) throw new Error("Укажите доменное имя без протокола и пути");
    value = ascii;
  }
  if (kind === "uri") {
    const url = URL.parse(value);
    if (!url || !["http:", "https:"].includes(url.protocol) || url.username || url.password) throw new Error("Укажите полный веб-адрес HTTP или HTTPS");
    value = url.href;
  }
  if (kind === "phone") {
    value = value.replace(/[\s().-]/g, "");
    if (!/^\+?\d{5,15}$/.test(value)) throw new Error("Проверьте номер телефона");
  }
  return { id: optionalId(row.id), kind, value, code: row.code === null ? null : codeField(row.code),
    comment: textField(row.comment ?? "", 2000, "Комментарий"), clientFacing: flag(row.clientFacing) };
}

export function validateCloud(raw: unknown): CloudInput {
  const row = (raw ?? {}) as CloudInput;
  const cloud: CloudInput = { id: optionalId(row.id), title: textField(row.title, 240, "Название", true),
    functionality: list(row.functionality, item => enumValue(item, CLOUD_FUNCTIONS, "Неизвестный код функциональности"), 3),
    categories: list(row.categories, item => enumValue(item, CLOUD_CATEGORIES, "Неизвестная категория"), 9),
    datacenterAddress: textField(row.datacenterAddress, 1000, "Адрес ЦОД", true),
    providerName: textField(row.providerName, 240, "Поставщик", true),
    providerInnTin: textField(row.providerInnTin, 80, "ИНН или TIN", true),
    certification: textField(row.certification ?? "", 2000, "Сертификация"), slaPresent: flag(row.slaPresent),
    resilience: textField(row.resilience ?? "", 3000, "Параметры устойчивости"), codes: list(row.codes, codeField),
    applicationIds: list(row.applicationIds, refId) };
  if (typeof row.counterpartyId === "string") cloud.counterpartyId = row.counterpartyId.trim().slice(0, 40);
  return cloud;
}
