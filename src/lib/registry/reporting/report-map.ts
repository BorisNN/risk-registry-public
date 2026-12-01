import type { Sql } from "../audit/programs.ts";
import { HOSTING, type AssetProfile } from "../on/infra.ts";
import { listClouds, listContacts, listOnAssets } from "../on/infra-data.ts";
import { onMetrics } from "../on/metrics-data.ts";
import { listTechProfiles } from "../on/tech-data.ts";
import { nextQuarter } from "../on/tech.ts";
import { endOfPeriod, isInactiveReportProcess, type ReportInput, type ReportRow, type ReportSection, type SectionId } from "./report-model.ts";

import { evaluateReport } from "./report-review.ts";

const ref = (...parts: (string | number)[]) => JSON.stringify(parts);
const row = (key: string, values: ReportRow["values"]): ReportRow => ({ key, values, fields: [] });
const join = (items: string[]) => [...new Set(items.filter(Boolean))].sort().join(", ");

function appDescription(app: AssetProfile) {
  return [app.name, app.vendor, app.version, app.hosting ? HOSTING[app.hosting] : "", join(app.objectIds)].filter(Boolean).join(" · ");
}

export async function map0420721(sql: Sql, input: ReportInput, previous: ReportSection[] | null, today: string) {
  const asOf = endOfPeriod(input.year, input.period);
  const next = nextQuarter(asOf);
  const [profiles, metrics, assets, contacts, clouds] = await Promise.all([
    listTechProfiles(sql, next, false), onMetrics(sql, asOf, input.period), listOnAssets(sql), listContacts(sql), listClouds(sql),
  ]);
  const sections: ReportSection[] = (["1", "2", "3", "4", "5", "6"] as const).map(id => ({ id, rows: [] }));
  const push = (id: SectionId, item: ReportRow) => sections[Number(id) - 1].rows.push(item);
  const all = profiles.filter(p => p.active && input.families.some(family => family === p.family));
  const inactive = new Set(all.filter(p => isInactiveReportProcess(p.minutes, Boolean(p.confirmedAt))).map(p => p.code));
  const covered = new Set(all.filter(p => !inactive.has(p.code)).map(p => p.code));
  const byCode = new Map(metrics.rows.map(m => [m.code, m]));
  for (const p of all) {
    push("1", { ...row(ref(p.code), { code: p.code, description: p.descriptionOverride || null, minutes: p.minutes }),
      sourceCode: p.code, confirmedMinutes: Boolean(p.confirmedAt) });
    if (!covered.has(p.code)) continue;
    const m = byCode.get(p.code);
    push("2", { ...row(ref(p.code), { code: p.code, allowed: m?.downtime ?? null,
      share: m?.degradationPct == null ? null : Number((m.degradationPct / 100).toFixed(6)),
      total: m?.total ?? null, actual: m?.reportMinutes ?? null }), sourceCode: p.code, openEvents: m?.openEvents ?? 0, overlappingEvents: m?.overlapping ?? false });
  }
  const reportCodes = (codes: string[]) => codes.length ? codes.filter(c => covered.has(c)) : [""];
  const apps = new Map(assets.filter(item => item.kind === "application").map(item => [item.itId, item]));
  const cloudCoverage = new Set<string>();
  for (const cloud of clouds) {
    for (const code of reportCodes(cloud.codes)) {
      const linked = cloud.applicationIds.flatMap(id => {
        const app = apps.get(id);
        return app && (!app.codes.length || app.codes.includes(code)) ? [app] : [];
      });
      for (const app of linked) cloudCoverage.add(ref(code, app.itId));
      const combinations = linked.length ? linked.flatMap(app => (app.segmentCodes.length ? app.segmentCodes : [""]).map(segment => ({ app, segment })))
        : [{ app: null, segment: "" }];
      for (const { app, segment } of combinations) {
        push("6", { ...row(ref(cloud.id, code, segment, app?.itId ?? ""), { code, segment, provider: cloud.providerName,
          app: app?.itId ?? null, functionality: join(cloud.functionality), category: join(cloud.categories), address: cloud.datacenterAddress,
          tax: cloud.providerInnTin, certification: cloud.certification || "Отсутствует", sla: cloud.slaPresent ? "Да" : "Нет",
          resilience: cloud.slaPresent ? cloud.resilience : null, information: app ? appDescription(app) : null, note: null }), sourceCode: code, assetIds: app ? [app.itId] : [] });
      }
    }
  }
  for (const asset of assets) {
    for (const code of reportCodes(asset.codes)) {
      for (const segment of asset.segmentCodes.length ? asset.segmentCodes : [""]) {
        if (asset.kind === "object") push("3", { ...row(ref(asset.itId, code, segment), { code, segment, object: asset.name,
          ipv4: join(asset.ipv4Cidrs), ipv6: join(asset.ipv6Cidrs), asn: asset.asn, operator: asset.telecomOperator, tax: asset.telecomInnTin }), sourceCode: code, assetIds: [asset.itId] });
        else if (asset.criticalOrEvent && !cloudCoverage.has(ref(code, asset.itId))) push("5", { ...row(ref(asset.itId, code, segment),
          { code, segment, app: asset.itId, information: appDescription(asset) }), sourceCode: code, assetIds: [asset.itId] });
      }
    }
  }
  for (const item of contacts.filter(item => item.clientFacing && (!item.code || covered.has(item.code)))) {
    push("4", { ...row(ref(item.id), { domain: item.kind === "domain" ? item.value : null, uri: item.kind === "uri" ? item.value : null,
      ipv4: item.kind === "ip" && !item.value.includes(":") ? item.value : null,
      ipv6: item.kind === "ip" && item.value.includes(":") ? item.value : null,
      phone: item.kind === "phone" ? item.value : null, note: item.comment || null }), sourceCode: item.code ?? "" });
  }
  if (!sections[5].rows.length && input.exclusions["6"]) {
    push("6", row("absence", { note: "Отчитывающаяся организация не применяет облачные решения" }));
  }
  return { asOf, ...evaluateReport({ sections, nextQuarter: next, generatedOn: today }, input, previous) };
}
