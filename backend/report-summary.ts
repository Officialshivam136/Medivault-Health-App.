import { BadRequestException, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import { createRequire } from "node:module";
import { z } from "zod";
import type { Pool } from "pg";
import { readDocument } from "./document-store.js";

const require = createRequire(import.meta.url);
let running = 0;

// TextRank over complete source lines. No generated values, diagnosis or dosing advice.
export function highlights(text: string) {
  const lines = Array.from(
    new Set(
      text
        .slice(0, 60000)
        .split(/\n+|(?<=[.!?।])\s+/u)
        .map((l) => l.trim())
        .filter((l) => l.length >= 5),
    ),
  ).slice(0, 180);
  const words = lines.map(
    (l) =>
      new Set(
        l
          .toLowerCase()
          .match(/[\p{L}\p{M}]{3,}/gu)
          ?.slice(0, 80),
      ),
  );
  const edges = words.map((set, i) =>
    words.map((other, j) => {
      if (i === j || !set.size || !other.size) return 0;
      let count = 0;
      for (const w of set) if (other.has(w)) count++;
      return count / Math.sqrt(set.size * other.size);
    }),
  );
  const sums = edges.map((row) => row.reduce((sum, x) => sum + x, 0) || 1);
  let rank = lines.map(() => 1);
  for (let k = 0; k < 12; k++)
    rank = edges.map((row) => 0.15 + 0.85 * row.reduce((sum, w, j) => sum + (w * rank[j]) / sums[j], 0));
  return lines
    .map((quote, i) => ({
      quote,
      i,
      score:
        rank[i] +
        (/^(impression|conclusion|summary|findings|result|recommendations?)\b/i.test(quote) ? 2 : 0),
    }))
    .sort((a, b) => b.score - a.score)
    .slice(0, 5)
    .sort((a, b) => a.i - b.i)
    .map((x) => x.quote);
}

async function documentText(file: { mime: string; content: Buffer }) {
  if (file.mime === "application/pdf") {
    const { getDocumentProxy } = await import("unpdf");
    const doc = await getDocumentProxy(new Uint8Array(file.content));
    try {
      if (doc.numPages > 30) throw new BadRequestException("Use a report of up to 30 pages.");
      const pages: string[] = [];
      for (let i = 1; i <= doc.numPages; i++) {
        const page = await doc.getPage(i);
        const data = await page.getTextContent();
        pages.push(
          data.items.map((item) => ("str" in item ? item.str + (item.hasEOL ? "\n" : " ") : "")).join(""),
        );
        page.cleanup();
      }
      return pages.join("\n");
    } finally {
      await doc.loadingTask.destroy();
    }
  }
  const { createWorker, OEM } = await import("tesseract.js");
  const worker = await createWorker("eng", OEM.LSTM_ONLY, {
    langPath: require("@tesseract.js-data/eng").langPath,
    cacheMethod: "none",
    gzip: true,
  });
  try {
    const result = await worker.recognize(file.content);
    return result.data.confidence >= 60 ? result.data.text : "";
  } finally {
    await worker.terminate();
  }
}

export async function reportSummary(db: Pool, patient: string, id: string) {
  const file = (
    await db.query(
      `select filename,mime,content,document_ref,note from records
    where patient=$1 and id=$2 and category in ('Lab report','Imaging','Discharge summary')`,
      [patient, z.uuid().parse(id)],
    )
  ).rows[0];
  if (!file) throw new NotFoundException();
  if (running >= 2) throw new ServiceUnavailableException("Report reader busy. Try again shortly.");
  running++;
  try {
    let text = "";
    if (file.filename) {
      const document = await readDocument(file);
      try {
        text = await documentText(document);
      } catch (e) {
        if (e instanceof BadRequestException) throw e;
        throw new BadRequestException("Could not extract the report. Open the original.");
      }
    }
    const source = text.trim()
      ? file.mime === "application/pdf"
        ? "PDF text"
        : "Image OCR"
      : "Record note only";
    const quotes = highlights(text.trim() || file.note);
    if (!quotes.length)
      throw new BadRequestException("No readable text. Try a searchable PDF, clear image or a record note.");
    return { source, quotes };
  } finally {
    running--;
  }
}
