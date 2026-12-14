/** Writes the SYNTHETIC roster PDF used for live testing: npx tsx scripts/write-synthetic-roster-pdf.ts out.pdf */
import { writeFileSync } from "node:fs";
import { buildSyntheticPdf } from "../src/lib/__fixtures__/synthetic-roster-pdf";

writeFileSync(process.argv[2] || "synthetic-roster.pdf", buildSyntheticPdf());
