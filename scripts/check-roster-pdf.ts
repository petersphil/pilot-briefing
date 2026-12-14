/**
 * Local check of the roster PDF parser against a real roster PDF. Prints COUNTS and routes only
 * (no crew names). Run:  npx tsx scripts/check-roster-pdf.ts /tmp/roster.pdf [--lines] [--expect-dec2026]
 *   --lines           also print the extracted text lines with "Last, First" names redacted (to debug layout)
 *   --expect-dec2026  compare against the known December 2026 leg list
 * Never commit the PDF.
 */
import { readFileSync } from "node:fs";
import { bestParse, readPdfLineSets } from "../src/lib/roster-pdf-reader";
import { tzForCode, utcToLocalParts } from "../src/lib/roster-tz";

const file = process.argv[2];
if (!file) {
  console.error("usage: tsx scripts/check-roster-pdf.ts file.pdf [--lines] [--expect-dec2026]");
  process.exit(2);
}
const redact = (l: string) => l.replace(/[A-Z][A-Za-z'.-]*(?: [A-Za-z'.-]+)*, [A-Z][A-Za-z'.-]*/g, "<name>");
const p2 = (n: number) => String(n).padStart(2, "0");

(async () => {
  const sets = await readPdfLineSets(new Uint8Array(readFileSync(file)));
  const { parsed: r, strategy } = bestParse(sets);
  const lines = sets[strategy];
  if (process.argv.includes("--lines")) for (const l of lines) console.log("  | " + redact(l));
  console.log("strategy:", strategy, "| lines:", lines.length, "| legs:", r.legs.length, "| skipped rows:", r.skippedRows);
  console.log("period:", r.periodStart, "->", r.periodEnd, "| stamp:", r.generatedLabel, "| owner no:", r.ownerEmpNo ? "found" : "MISSING", "| base:", r.base);
  console.log("warnings:", r.warnings.length ? r.warnings.join(" | ") : "none");
  const got: string[] = [];
  for (const l of r.legs) {
    const tz = tzForCode(l.depIata);
    const day = tz ? utcToLocalParts(Date.parse(l.depUtc), tz).d : 0;
    const dh = l.ownDeadhead ? " DHD" : "";
    const blk = Math.round((Date.parse(l.arrUtc) - Date.parse(l.depUtc)) / 60000);
    console.log(
      " " + p2(day) + " " + l.depIata + "-" + l.arrIata + dh +
      "  dep " + l.depLocal + "L arr " + l.arrLocal + "L  block " + Math.floor(blk / 60) + ":" + p2(blk % 60) +
      "  crew " + l.crew.length + "  type " + (l.acType || "-") + " reg " + (l.reg ? "yes" : "-") + (l.qual ? " qual " + l.qual.join(",") : "")
    );
    got.push(p2(day) + " " + l.depIata + "-" + l.arrIata + dh);
  }
  if (process.argv.includes("--expect-dec2026")) {
    const exp = [
      "01 YEG-YYZ", "02 YYZ-GDL", "02 GDL-YYZ", "03 YYZ-YVR", "04 YVR-YEG", "04 YEG-YXX", "04 YXX-YEG",
      "08 YEG-YVR", "08 YVR-YEG", "08 YEG-YXX", "08 YXX-YEG", "13 YEG-YYZ", "14 YYZ-CUN", "14 CUN-YYZ",
      "15 YYZ-YVR", "16 YVR-YEG DHD", "31 YEG-YVR", "31 YVR-YEG",
    ];
    const missing = exp.filter((e) => !got.includes(e));
    const extra = got.filter((g) => !exp.includes(g));
    console.log("expected", exp.length, "| got", got.length, "| missing:", missing.join(", ") || "none", "| extra:", extra.join(", ") || "none");
    console.log("crew lists parsed on", r.legs.filter((l) => l.crew.length).length, "of", r.legs.length, "legs");
  }
})();
