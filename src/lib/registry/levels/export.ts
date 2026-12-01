import { zip } from "../xlsx.ts";
import { LEVELS, PROFILES, type Determination } from "./model.ts";

const escape = (text: unknown) => String(text ?? "—").replace(/[<>&"']/g, ch => ({
  "<": "&lt;", ">": "&gt;", "&": "&amp;", '"': "&quot;", "'": "&#39;",
}[ch]!));

export function exportLevel(row: Determination, format: "html" | "docx") {
  const { input, evaluation, packVersion, bia } = row.snapshot;
  const title = "Заключение об определении уровня защиты информации";
  const banner = input.scenario ? "СЦЕНАРИЙ · ПРОЕКТ · БЕЗ УТВЕРЖДЕНИЯ" : "УТВЕРЖДЁННЫЙ СРЕЗ";
  const info = [
    banner, `Заключение №${row.id} · Пакет правил ${packVersion}`,
    `${input.organization} · ${input.scope} · ${input.asOf} · ${PROFILES[input.profile]}`,
    `Обязательный минимум: ${evaluation.floor ? LEVELS[evaluation.floor] : "—"} · Принятый уровень: ${evaluation.adopted ? LEVELS[evaluation.adopted] : "—"}`,
    `Уровень соответствия от: ${evaluation.complianceFloor ?? "—"} · Режимы ОН: ${evaluation.regimes.join(", ") || "—"}`,
    `0420721: ${evaluation.reporting0420721} · 0420722: ${evaluation.reporting0420722} · 7-МР (рекомендация): ${evaluation.recommendation}`,
  ];
  const table = [["ТПр", "Нормативный предел, мин", "Корпоративные пороги", "Источник и пункт", "BIA · ЦВВ/ЦТВД, мин"]];
  for (const cap of evaluation.caps) {
    const p = input.proposals.find(item => item.code === cap.code);
    table.push([cap.code, cap.value === null ? cap.status : String(cap.value),
      p ? `Событие ${p.downtime} мин · Деградация ${p.degradationPct}% · Сумма ${p.total} мин · Сигнальное ${p.signalValue ?? "—"} · Контрольное ${p.controlValue ?? "—"} · ${p.reason}` : "—",
      [cap.clause, cap.source].filter(Boolean).join(" · ") || "—",
      bia.filter(item => item.code === cap.code).map(item => `${item.processId}: ${item.rto}/${item.rpo}`).join("; ") || "—"]);
  }
  const notes = [
    ...evaluation.activities.map(item => `${PROFILES[item.profile]} · ${item.floor ? LEVELS[item.floor] : "—"} · 0420721: ${item.reporting0420721} · 0420722: ${item.reporting0420722}`),
    ...evaluation.trace.filter(item => item.outcome === "matched" || item.outcome === "scenario")
      .map(item => [item.id, item.clause, item.edition, item.source, ...item.refs].join(" · ")),
    ...evaluation.basisTrace.map(item => [item.kind, item.ruleId, item.clause, item.period, item.facts, ...item.refs].filter(Boolean).join(" · ")),
    ...evaluation.problems,
    `Подготовил: ${row.authorLabel}`,
    row.approvedLabel ? `Подпись в журнале приложения: ${row.approvedLabel} · ${row.approvedAt}` : "Подпись: —",
  ];
  if (format === "html") {
    const body = `<!doctype html><html lang="ru"><meta charset="utf-8"><title>${escape(title)}</title>
      <style>body{font:16px system-ui;margin:2rem;overflow-wrap:anywhere}table{border-collapse:collapse;width:100%}td,th{border:1px solid #aaa;padding:.45rem;text-align:left}.status{background:#eee;padding:.7rem}</style>
      <h1>${escape(title)}</h1>${info.map((text, i) => `<p${i === 0 ? ' class="status"' : ""}>${escape(text)}</p>`).join("")}
      <table>${table.map((line, i) => `<tr>${line.map(text => i ? `<td>${escape(text)}</td>` : `<th>${escape(text)}</th>`).join("")}</tr>`).join("")}</table>
      <h2>Основания и решение</h2>${notes.map(text => `<p>${escape(text)}</p>`).join("")}</html>`;
    return { filename: `level-${row.id}.html`, mime: "text/html; charset=utf-8", contentBase64: Buffer.from(body).toString("base64") };
  }
  const paragraph = (text: string, bold = false) => `<w:p><w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${escape(text)}</w:t></w:r></w:p>`;
  const document = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
    <w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>
    ${paragraph(title, true)}${info.map((text, i) => paragraph(text, i === 0)).join("")}
    <w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/><w:tblBorders><w:top w:val="single" w:sz="4"/><w:left w:val="single" w:sz="4"/>
    <w:bottom w:val="single" w:sz="4"/><w:right w:val="single" w:sz="4"/><w:insideH w:val="single" w:sz="4"/><w:insideV w:val="single" w:sz="4"/></w:tblBorders></w:tblPr>
    <w:tblGrid>${[1600, 1700, 3000, 3000, 1600].map(w => `<w:gridCol w:w="${w}"/>`).join("")}</w:tblGrid>
    ${table.map((line, i) => `<w:tr>${line.map(text => `<w:tc>${paragraph(text, i === 0)}</w:tc>`).join("")}</w:tr>`).join("")}</w:tbl>
    ${paragraph("Основания и решение", true)}${notes.map(text => paragraph(text)).join("")}
    <w:sectPr><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/><w:pgMar w:top="900" w:right="900" w:bottom="900" w:left="900"/></w:sectPr></w:body></w:document>`;
  const data = zip([
    { name: "[Content_Types].xml", data: Buffer.from('<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>') },
    { name: "_rels/.rels", data: Buffer.from('<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>') },
    { name: "word/document.xml", data: Buffer.from(document) },
  ]);
  return { filename: `level-${row.id}.docx`, mime: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", contentBase64: data.toString("base64") };
}
