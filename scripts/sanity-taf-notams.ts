/**
 * Quick sanity checks for raw TAF parse + NOTAM classify + NOTAM display.
 * Run: npx --yes tsx scripts/sanity-taf-notams.ts
 */
import {
  aLocations,
  buildFirSection,
  dedupeByNumber,
  firGroupForQcode,
  isNearby,
  parseNotamNumber,
  parseQLine,
  withoutFirLevel,
} from "../src/lib/fir-notams";
import { categoryFromTafPeriod } from "../src/lib/flightCategory";
import {
  notamOverlapsFlightWindow,
  rscColor,
  tokenizeNotamForDisplay,
} from "../src/lib/notam-display";
import {
  parseWindGroup,
  tokenizeMetarForDisplay,
  windBandFromSpeeds,
} from "../src/lib/wind-display";
import { classifyNotam } from "../src/lib/notams";
import { buildTafSnapshots, periodAt } from "../src/lib/taf";
import {
  ensureTafFcsts,
  parseRawTaf,
  periodOverlapsWindow,
  flightWindowUnix,
} from "../src/lib/taf-parse";
import type { TafData } from "../src/lib/types";

let failed = 0;
function assert(cond: boolean, msg: string) {
  if (!cond) {
    console.error("FAIL:", msg);
    failed++;
  } else {
    console.log("OK:", msg);
  }
}

// --- NOTAM classify ---
assert(classifyNotam("ILS RWY 28 U/S") === "dep_apch", "ILS RWY 28 U/S → dep_apch");
assert(classifyNotam("RWY 16/34 CLSD") === "rwy_closure", "RWY 16/34 CLSD → RUNWAY CLOSURES");
assert(classifyNotam("ALSF-2 RWY 10 U/S") === "lighting", "ALSF-2 RWY 10 U/S → lighting");
assert(classifyNotam("TWY A CLSD") === "taxiway", "TWY A CLSD → taxiway");
assert(classifyNotam("FUEL 100LL NOT AVBL") === "fuel", "FUEL → fuel");

// --- TAF parse: KDEN-like with FM/TEMPO FG (LIFR) ---
const kden = `TAF AMD KDEN 201730Z 2018/2124 09008KT P6SM SCT120 BKN200
FM202100 12012KT P6SM BKN080
TEMPO 2021/2102 1/2SM FG VV002
FM210600 18015G25KT 4SM -SN BKN025
BECMG 2110/2112 27010KT P6SM SCT040`;

const issue = "2026-09-20T17:30:00Z";
const parsed = parseRawTaf(kden.replace(/\n/g, " "), issue);
assert(parsed.fcsts.length >= 4, `KDEN periods >= 4 (got ${parsed.fcsts.length})`);
assert(parsed.clauses.length >= 4, `KDEN clauses >= 4 (got ${parsed.clauses.length})`);

const tempo = parsed.fcsts.find((p) => p.fcstChange === "TEMPO");
assert(!!tempo, "TEMPO period present");
if (tempo) {
  const cat = categoryFromTafPeriod(tempo);
  assert(cat === "LIFR", `TEMPO FG VV002 → LIFR (got ${cat})`);
  assert(
    String(tempo.visib).includes("1/2") || parseFloat(String(tempo.visib)) < 1,
    `TEMPO vis ~1/2SM (got ${tempo.visib})`
  );
}

const fm = parsed.fcsts.filter((p) => p.fcstChange === "FM");
assert(fm.length >= 2, `FM groups >= 2 (got ${fm.length})`);

// --- CYYC sample ---
const cyyc = `TAF CYYC 201740Z 2018/2124 27012KT P6SM SCT030 BKN120
TEMPO 2018/2102 3SM -SN BKN020
FM210200 30015G25KT 2SM -SN BKN015`;
const cyycParsed = parseRawTaf(cyyc.replace(/\n/g, " "), issue);
assert(cyycParsed.fcsts.length >= 3, `CYYC periods >= 3 (got ${cyycParsed.fcsts.length})`);
const cyycFm = cyycParsed.fcsts.find((p) => p.fcstChange === "FM");
if (cyycFm) {
  const cat = categoryFromTafPeriod(cyycFm);
  assert(cat === "IFR", `CYYC FM 2SM BKN015 → IFR (got ${cat})`);
}

// --- ensureTafFcsts + snapshots stop being UNK ---
const taf: TafData = {
  icaoId: "KDEN",
  rawTAF: kden.replace(/\n/g, " "),
  issueTime: issue,
};
const enriched = ensureTafFcsts(taf)!;
assert(!!enriched.fcsts?.length, "ensureTafFcsts fills fcsts");

const dep = new Date("2026-09-20T21:30:00Z");
const snaps = buildTafSnapshots(taf, dep);
assert(snaps.dep?.flightCategory !== "UNK", `dep category not UNK (got ${snaps.dep?.flightCategory})`);
assert(!!snaps.dep?.period, "dep has period");

// Flight window bold overlap: dep 21:30, enroute 60 → window to 00:30 next day
const win = flightWindowUnix(dep, 60);
const overlappingPeriods = enriched.fcsts!.filter((p) => periodOverlapsWindow(p, win));
assert(overlappingPeriods.length >= 1, `window overlaps >=1 period (got ${overlappingPeriods.length})`);

const atSec = Math.floor(dep.getTime() / 1000);
const p = periodAt(enriched, atSec);
assert(!!p, "periodAt returns period at dep");

// --- NOTAM display: flight window + hazard/RSC spans ---
const depNotam = new Date("2026-09-22T18:00:00Z");
assert(
  notamOverlapsFlightWindow(
    { start: "2026-09-22T17:00:00Z", end: "2026-09-22T22:00:00Z" },
    depNotam,
    60
  ),
  "NOTAM overlapping flight window"
);
assert(
  !notamOverlapsFlightWindow(
    { start: "2026-09-23T12:00:00Z", end: "2026-09-23T18:00:00Z" },
    depNotam,
    60
  ),
  "NOTAM outside flight window"
);
assert(
  notamOverlapsFlightWindow({ start: null, end: null }, depNotam, 60),
  "missing start/end treated as always valid"
);

// B)/C) applicability vs [DEP, ARR+60]: dep 18:00, enroute 60 → window 18:00–20:00
{
  const mk = (b: string, c: string) => ({ text: `A) CYYJ B) ${b} C) ${c}\nE) RWY 09/27 CLSD` });
  assert(notamOverlapsFlightWindow(mk("2609221900", "2609222100"), depNotam, 60), "B/C inside window");
  assert(!notamOverlapsFlightWindow(mk("2609222001", "2609222300"), depNotam, 60), "B after ARR+60 → outside");
  assert(!notamOverlapsFlightWindow(mk("2609220600", "2609221759"), depNotam, 60), "C before DEP → outside");
  assert(notamOverlapsFlightWindow(mk("2609010000", "PERM"), depNotam, 60), "PERM open-ended");
  assert(notamOverlapsFlightWindow(mk("2609221000", "2609221830EST"), depNotam, 60), "EST end parsed");
  assert(
    !notamOverlapsFlightWindow({ text: "!SEA 09/123 SEA RWY 16L CLSD 2609230100-2609230500" }, depNotam, 60),
    "FAA domestic tail outside"
  );
  // B/C text wins over source start/end fields
  assert(
    !notamOverlapsFlightWindow({ ...mk("2609230000", "2609230100"), start: "2026-09-22T17:00:00Z", end: null }, depNotam, 60),
    "B/C text overrides start/end fields"
  );
}

// --- FIR NOTAMs: Q-line, nearby filter, grouping, de-dup ---
{
  const q = parseQLine("(R1124/26 NOTAMN\nQ) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002\nA) CZEG B) 2611261900 C) 2611282100");
  assert(!!q && q.fir === "CZEG" && q.radiusNm === 2 && Math.abs(q.lat! - 56.283) < 0.01 && q.lon! < -121, "parse Q-line coords/radius");
  assert(firGroupForQcode("QOLAS") === "obstacles" && firGroupForQcode("QRTCA") === "airspace" && firGroupForQcode("QNVAS") === "navaids" && firGroupForQcode("QFAXX") === "other", "FIR subject groups");
  const cyyc = { icao: "CYYC", lat: 51.1139, lon: -114.0203 };
  const near = parseQLine("Q) CZEG/QOBCE/IV/M/AE/000/037/5106N11400W005")!; // ~1 NM from CYYC
  const far = parseQLine("Q) CZEG/QOBCE/IV/M/AE/000/037/5617N12102W002")!; // Fort St John area
  const wide = parseQLine("Q) CZEG/QWLLW/IV/NBO/W/000/623/5946N12838W224")!;
  assert(isNearby(near, [cyyc]) && !isNearby(far, [cyyc]) && isNearby(wide, [cyyc]), "nearby: 25 NM / far / area-wide");
  const items = [
    { text: "(A0001/26 NOTAMN\nQ) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002\nA) CZEG B) 2611261900 C) 2611282100" },
    { text: "(A0002/26 NOTAMR A0001/26\nQ) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002\nA) CZEG B) 2611261900 C) 2611282100" },
    { text: "(A0003/26 NOTAMN\nQ) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002\nA) CZEG B) 2611261900 C) PERM" },
    { text: "(A0004/26 NOTAMC A0003/26\nQ) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002\nA) CZEG B) 2611261900" },
    { text: "(A0005/26 NOTAMN\nQ) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002\nA) CZEG B) 2611261900 C) PERM" },
  ];
  const d = dedupeByNumber(items).map((n) => parseNotamNumber(n.text)!.number);
  assert(d.join(",") === "A0002/26,A0005/26", `de-dup keeps latest replacement, drops cancelled (got ${d})`);
  assert(aLocations("A) CZVR CZEG B) 2611261900").join(" ") === "CZVR CZEG", "A) multi-location");
  const sec = buildFirSection(
    "CZEG",
    [
      { id: "1", icao: "CZEG", raw: "", group: "other", text: "(B0001/26 NOTAMN\nQ) CZEG/QOBCE/IV/M/AE/000/037/5106N11400W005\nA) CZEG B) 2611261900 C) PERM\nE) CRANE" },
      { id: "2", icao: "CZEG", raw: "", group: "other", text: "(B0002/26 NOTAMN\nQ) CZEG/QMRLC/IV/NBO/A/000/999/5107N11401W005\nA) CYYC B) 2611261900 C) PERM\nE) RWY CLSD" },
      { id: "3", icao: "CZEG", raw: "", group: "other", text: "(B0003/26 NOTAMN\nQ) CZEG/QOBCE/IV/M/AE/000/037/5617N12102W002\nA) CZEG B) 2611261900 C) PERM\nE) TOWER" },
    ],
    [cyyc],
    new Set(["B0009/26"])
  );
  assert(sec.items.length === 2 && sec.containsAirports.join() === "CYYC", "FIR section: FIR-level only, contains CYYC");
  assert(sec.items.filter((n) => n.nearby).length === 1, "FIR section: 1 nearby of 2");
  assert(withoutFirLevel(sec.items, new Set(["CZEG"])).length === 0, "airport list drops FIR-level items");
}

const clsdTokens = tokenizeNotamForDisplay("CYYC RWY 17L/35R CLSD DUE WIP", true);
const hazard = clsdTokens.find((t) => t.kind === "hazard");
assert(
  !!hazard && /RWY 17L\/35R CLSD/i.test(hazard.text),
  `CLSD hazard span (got ${hazard?.text})`
);
assert(hazard?.bold === true, "CLSD hazard bold");

const rsc6 = tokenizeNotamForDisplay("RSC 6 ALL TWY", true);
assert(!!rsc6.find((t) => t.kind === "rsc" && t.rscLevel === 6), "RSC 6 token");
assert(rscColor(6) === "#22c55e", "RSC 6 → green");

const rsc2 = tokenizeNotamForDisplay("RSC2 RWY 16", true);
assert(!!rsc2.find((t) => t.kind === "rsc" && t.rscLevel === 2), "RSC2 token");
assert(rscColor(2) === "#ef4444", "RSC 2 → red");

// Canadian: RSC <rwy> a/b/c — runway must NOT be coloured as RSC
const cyeg = tokenizeNotamForDisplay("RSC 02 6/6/6 DRY, DRY, DRY", true);
const cyegDigitLevels = cyeg
  .filter((t) => t.kind === "rsc" && /^\d$/.test(t.text))
  .map((t) => t.rscLevel);
assert(
  cyegDigitLevels.join("/") === "6/6/6",
  `RSC 02 6/6/6 thirds (got ${cyegDigitLevels.join("/")})`
);
assert(
  !cyeg.some((t) => t.kind === "rsc" && /^02$/.test(t.text.trim())),
  "runway 02 must not be its own RSC token"
);
assert(
  cyeg.every((t) => t.kind !== "rsc" || rscColor(t.rscLevel!) === "#22c55e"),
  "RSC 02 6/6/6 → entire phrase green"
);
assert(
  cyeg.some((t) => t.text.includes("RSC") && t.kind === "rsc" && t.rscLevel === 6),
  "RSC + runway prefix coloured with condition"
);

const multi = tokenizeNotamForDisplay("RSC 5/3/1", true);
const levels = multi
  .filter((t) => t.kind === "rsc" && /^\d$/.test(t.text))
  .map((t) => t.rscLevel);
assert(
  levels.join("/") === "5/3/1",
  `RSC 5/3/1 thirds (got ${levels.join("/")})`
);
assert(
  multi.some((t) => /^RSC/i.test(t.text) && t.kind === "rsc" && t.rscLevel === 1),
  "RSC label uses worst third (1)"
);
assert(
  rscColor(5) === "#3b82f6" && rscColor(3) === "#eab308" && rscColor(1) === "#ef4444",
  "RSC multi colours"
);

const muted = tokenizeNotamForDisplay("TWY A CLSD", false);
assert(
  muted.every((t) => (t.kind === "text" ? t.bold === false : true)),
  "out-of-window plain text not bold"
);
assert(
  tokenizeNotamForDisplay("RWY 16/34 CLSD", false).some((t) => t.kind === "hazard"),
  "hazard still highlighted out-of-window"
);

const multiIls = tokenizeNotamForDisplay("E) ILS RWY 08L AND RWY 26R U/S)", true);
assert(
  multiIls.some((t) => t.kind === "hazard" && /ILS RWY 08L AND RWY 26R U\/S/i.test(t.text)),
  `multi-RWY ILS U/S hazard (got ${multiIls.filter((t) => t.kind === "hazard").map((t) => t.text).join("|")})`
);
assert(
  tokenizeNotamForDisplay("E) PITT MEADOWS VOR YPK 112.4MHZ U/S)", true).some(
    (t) => t.kind === "hazard" && /VOR.*U\/S/i.test(t.text)
  ),
  "VOR U/S hazard"
);
assert(
  tokenizeNotamForDisplay("ILS CAT II APCH RWY 26L NOT AUTH", true).some(
    (t) => t.kind === "caution" && /NOT AUTH/i.test(t.text)
  ),
  "NOT AUTH caution orange"
);
const dist = tokenizeNotamForDisplay("LDA 6500FT TODA 7200 ASDA 6800", true);
assert(
  dist.filter((t) => t.kind === "caution").length >= 3,
  `LDA/TODA/ASDA caution spans (got ${dist.filter((t) => t.kind === "caution").map((t) => t.text).join("|")})`
);
assert(classifyNotam("RSC 02 6/6/6 DRY") === "runway", "RSC → RUNWAYS");
assert(classifyNotam("ILS RWY 08L AND RWY 26R U/S") === "dep_apch", "multi ILS → DEPARTURE / APPROACH");

{
  const stale = parseRawTaf(
    "TAF TAF CYUL 142040Z 1421/1524 30008KT P6SM BKN050",
    "2026-09-23T21:45:00Z"
  );
  assert(
    !!stale.validTimeFrom &&
      new Date(stale.validTimeFrom * 1000).toISOString().startsWith("2026-09-14"),
    `stale tgftp issue day stays Sep (got ${stale.validTimeFrom && new Date(stale.validTimeFrom * 1000).toISOString()})`
  );
  assert(/^TAF CYUL/.test(stale.normalized), "strip duplicate TAF keyword");
  const fresh = parseRawTaf(
    "TAF CYOW 231440Z 2315/2418 06010KT P6SM SKC",
    "2026-09-23T21:45:00Z"
  );
  const dep = new Date("2026-09-23T16:00:00Z");
  const snaps = buildTafSnapshots(
    { icaoId: "CYOW", rawTAF: fresh.normalized, issueTime: "2026-09-23T14:40:00Z", fcsts: fresh.fcsts, validTimeFrom: fresh.validTimeFrom, validTimeTo: fresh.validTimeTo },
    dep
  );
  assert(
    !!snaps.dep?.period && snaps.dep.flightCategory !== "UNK",
    `fresh CFPS-style TAF has dep period (got ${snaps.dep?.summary})`
  );
  const staleSnaps = buildTafSnapshots(
    { icaoId: "CYUL", rawTAF: stale.normalized, issueTime: "2026-09-23T21:45:00Z", fcsts: stale.fcsts, validTimeFrom: stale.validTimeFrom, validTimeTo: stale.validTimeTo },
    dep
  );
  assert(
    !staleSnaps.dep?.period,
    "expired TAF must not invent a dep period"
  );
}

if (failed) {
  console.error(`\n${failed} assertion(s) failed`);
  process.exit(1);
}
console.log("\nAll sanity checks passed.");

// --- Wind colour bands ---
assert(windBandFromSpeeds(14, null) == null, "14 kt no colour");
assert(windBandFromSpeeds(15, null) === "yellow", "15 kt yellow");
assert(windBandFromSpeeds(25, null) === "yellow", "25 kt yellow");
assert(windBandFromSpeeds(18, 30) === "amber", "18G30 amber (gust)");
assert(windBandFromSpeeds(26, null) === "amber", "26 kt amber");
assert(windBandFromSpeeds(37, null) === "amber", "37 kt amber");
assert(windBandFromSpeeds(38, null) === "red", "38 kt red");
const g30 = parseWindGroup("34018G30KT");
assert(!!g30 && g30.band === "amber", "34018G30KT → amber");
const metarTok = tokenizeMetarForDisplay("METAR CYYC 241800Z 34018G30KT 10SM FEW050");
assert(
  metarTok.some((t) => t.kind === "wind" && t.windBand === "amber" && t.text.includes("34018G30")),
  "METAR wind token amber"
);
