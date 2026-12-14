/**
 * Read a roster PDF entirely in the browser with pdf.js (bundled from this site, no CDN).
 * The file bytes and extracted text stay in memory only and are dropped when parsing ends.
 */
import {
  itemsToLines,
  itemsToLinesStream,
  parseRosterPdfLines,
  type ParsedPdfRoster,
  type PdfTextItem,
} from "./roster-pdf";

/** Candidate line sets from one PDF: y-grouped (tight, loose) and stream order. */
export async function readPdfLineSets(data: ArrayBuffer | Uint8Array): Promise<Record<string, string[]>> {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf");
  if (typeof window !== "undefined") {
    // Worker file is bundled with the site (same origin).
    pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/legacy/build/pdf.worker.min.js", import.meta.url).toString();
  }
  const bytes = data instanceof Uint8Array ? data : new Uint8Array(data);
  const task = pdfjs.getDocument({
    data: bytes,
    isEvalSupported: false,
    disableAutoFetch: true,
    disableStream: true,
    useSystemFonts: false,
    verbosity: 0,
  } as never);
  const doc = await task.promise;
  const sets: Record<string, string[]> = { tight: [], loose: [], stream: [] };
  try {
    for (let n = 1; n <= doc.numPages; n++) {
      const page = await doc.getPage(n);
      const tc = await page.getTextContent();
      const items = (tc.items as unknown as PdfTextItem[]).filter((i) => typeof i.str === "string");
      sets.tight.push(...itemsToLines(items, 2.5));
      sets.loose.push(...itemsToLines(items, 5));
      sets.stream.push(...itemsToLinesStream(items));
      page.cleanup();
    }
  } finally {
    await doc.destroy();
  }
  return sets;
}

export async function readPdfLines(data: ArrayBuffer | Uint8Array): Promise<string[]> {
  return (await readPdfLineSets(data)).tight;
}

/** Parse with each line strategy and keep the one that reads the most flight rows cleanly. */
export function bestParse(sets: Record<string, string[]>): { parsed: ParsedPdfRoster; strategy: string } {
  let best: { parsed: ParsedPdfRoster; strategy: string } | null = null;
  for (const [strategy, lines] of Object.entries(sets)) {
    const parsed = parseRosterPdfLines(lines);
    const score = parsed.legs.length * 1000 - parsed.skippedRows * 10 + parsed.legs.filter((l) => l.crew.length).length;
    const bscore = best ? best.parsed.legs.length * 1000 - best.parsed.skippedRows * 10 + best.parsed.legs.filter((l) => l.crew.length).length : -Infinity;
    if (score > bscore) best = { parsed, strategy };
  }
  return best!;
}

export async function parseRosterPdf(data: ArrayBuffer | Uint8Array): Promise<ParsedPdfRoster> {
  return bestParse(await readPdfLineSets(data)).parsed;
}
