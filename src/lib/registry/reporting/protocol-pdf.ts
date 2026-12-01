import { createRequire } from "node:module";
import { Buffer } from "node:buffer";
import { liberationSans } from "./liberation-sans.ts";

// Liberation Sans is embedded under the SIL Open Font License 1.1 so the PDF
// does not depend on fonts installed on the server. The file is not an acceptance.
const require = createRequire(import.meta.url);

type Pdf = {
  on(event: "data", cb: (chunk: Buffer) => void): void;
  on(event: "error", cb: (error: Error) => void): void;
  on(event: "end", cb: () => void): void;
  font(src: Buffer): Pdf;
  fontSize(size: number): Pdf;
  text(value: string): Pdf;
  moveDown(lines?: number): Pdf;
  end(): void;
};

export type ProtocolPdfInput = {
  number: string;
  status: string;
  origin: string;
  scenarioTitle: string;
  appetiteLabel: string | null;
  methodSnapshot: string;
  comparisonSnapshot: string;
  participants: string;
  course: string;
  decisions: string;
};

const STATUS = {
  approved: "Утверждён маршрутом. Версия лимита и методика зафиксированы.",
  registered: "Внешняя ссылка. Акцепт не создан.",
  draft: "Черновик. Версия лимита фиксируется только при утверждении.",
} as const;

export async function protocolPdf(input: ProtocolPdfInput): Promise<Uint8Array> {
  const PDFDocument = require("pdfkit") as new (opts: { size: string; margin: number; compress: boolean }) => Pdf;
  const font = Buffer.from(liberationSans, "base64");
  const bytes = await new Promise<Buffer>((resolve, reject) => {
    const doc = new PDFDocument({ size: "A4", margin: 48, compress: false });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("error", reject);
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.font(font).fontSize(16).text("Протокол стресс-прогона");
    doc.moveDown(0.4).fontSize(11);
    doc.text(`Номер: ${input.number || "без номера"}`);
    doc.text(`Состояние: ${STATUS[input.status as keyof typeof STATUS] ?? input.status}`);
    doc.text(`Сценарий: ${input.scenarioTitle}`);
    doc.text(`Сравнение: ${input.comparisonSnapshot || "Сравнение не выполнено"}`);
    if (input.appetiteLabel !== null) doc.text(`Версия лимита: ${input.appetiteLabel || "Не зафиксирована"}`);
    doc.text(`Методика: ${input.methodSnapshot || "Не зафиксирована"}`);
    doc.moveDown(0.4);
    doc.text(`Участники: ${input.participants || "—"}`);
    doc.text(`Ход: ${input.course || "—"}`);
    doc.text(`Решения: ${input.decisions || "—"}`);
    doc.moveDown(0.6);
    doc.text("Документ сформирован в реестре. Он не заменяет маршрут и не является акцептом.");
    doc.end();
  });
  return new Uint8Array(bytes);
}
