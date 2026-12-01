export const ASSET_KINDS = { object: "Объект информатизации", application: "АС или приложение" } as const;
export const HOSTING = { onprem: "Собственная инфраструктура", cloud: "Облако", hybrid: "Гибридная" } as const;
export const ENDPOINT_KINDS = { domain: "Домен", uri: "Веб-адрес", ip: "IP-адрес или подсеть", phone: "Телефон" } as const;
export const CLOUD_FUNCTIONS = { ФПр: "Функциональность приложений", ФИИ: "Функциональность информационной инфраструктуры", ФПл: "Функциональность платформы" } as const;
export const CLOUD_CATEGORIES = { ОИ: "Совместная работа в реальном времени", "Вычисления": "Вычисления", ХД: "Хранение данных", ИИ: "Информационная инфраструктура", "Сеть": "Сеть", "Платформа": "Платформа", ППО: "Прикладное ПО", БД: "Базы данных", Иное: "Иная категория" } as const;

export type AssetKind = keyof typeof ASSET_KINDS;
export type AssetProfileInput = {
  itId: string; kind: AssetKind; codes: string[]; segmentCodes: string[]; objectIds: string[]; cloudIds: number[];
  telecomOperator: string; telecomInnTin: string; ipv4Cidrs: string[]; ipv6Cidrs: string[]; asn: string; locationNote: string;
  criticality: string; criticalOrEvent: boolean; vendor: string; version: string; hosting: keyof typeof HOSTING | "";
};
export type AssetProfile = AssetProfileInput & { name: string };
export type Endpoint = { id?: number; kind: keyof typeof ENDPOINT_KINDS; value: string; code: string | null; comment: string; clientFacing: boolean };
export type CloudInput = {
  id?: number; title: string; functionality: string[]; categories: string[]; datacenterAddress: string;
  providerName: string; providerInnTin: string; counterpartyId?: string; certification: string; slaPresent: boolean; resilience: string;
  codes: string[]; applicationIds: string[];
};
