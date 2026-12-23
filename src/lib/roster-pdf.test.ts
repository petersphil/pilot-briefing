import test from "node:test";
import assert from "node:assert/strict";
import { itemsToLines, parsePdfCrew, parseRosterPdfLines } from "./roster-pdf";
import { readPdfLines, readPdfLineSets, bestParse } from "./roster-pdf-reader";
import { buildSyntheticPdf, syntheticRosterLines } from "./__fixtures__/synthetic-roster-pdf";
import { hhmmIn, localToUtc, tzForCode, tzForIcao } from "./roster-tz";
import { isDeadheadFor } from "./roster-ics";
import { REGIONS } from "./regions";

// Western Canada's UTC offsets have changed in tzdata before; derive them from the zone, not a constant.
const z = (iata: string) => tzForCode(iata)!;
const U = (y: number, mo: number, d: number, h: number, mi: number, iata: string) => new Date(localToUtc(y, mo, d, h, mi, z(iata))).toISOString();

const r = parseRosterPdfLines(syntheticRosterLines());
const leg = (a: string, b: string, n = 0) => r.legs.filter((l) => l.depIata === a && l.arrIata === b)[n];

test("header: period, generation stamp, owner", () => {
  assert.equal(r.periodStart, "2026-12-01");
  assert.equal(r.periodEnd, "2026-12-31");
  assert.equal(r.generatedLabel, "14 Dec 02:59");
  assert.equal(r.ownerEmpNo, "90001");
  assert.equal(r.ownerName, "Testpilot, Alice");
  assert.equal(r.base, "YEG");
  assert.deepEqual(r.warnings, []);
});

test("legs found; non-flight, hotel, notes and PNR rows are ignored", () => {
  assert.deepEqual(
    r.legs.map((l) => l.depIata + "-" + l.arrIata),
    ["YYZ-CUN", "CUN-YYZ", "YYZ-YVR", "YVR-YEG", "YEG-YYZ", "YYZ-YEG", "YEG-YVR"]
  );
  assert.equal(r.skippedRows, 0);
});

test("local times -> UTC with airport time zones (STA preferred over actual)", () => {
  const a = leg("YYZ", "CUN");
  assert.equal(a.depUtc, "2026-12-14T14:40:00.000Z"); // 0940 EST
  assert.equal(a.arrUtc, "2026-12-14T18:55:00.000Z"); // 1355 Cancun (UTC-5), not the 1402 actual
  assert.equal(a.depLocal, "0940");
  assert.equal(a.arrLocal, "1355");
  assert.equal(a.checkInUtc, "2026-12-14T13:40:00.000Z");
  assert.equal(a.depIcao, "CYYZ");
  assert.equal(a.arrIcao, "MMUN");
  assert.equal(leg("YVR", "YEG").depUtc, U(2026, 12, 16, 6, 45, "YVR")); // 0645 Vancouver
  assert.equal(leg("YVR", "YEG").arrUtc, U(2026, 12, 16, 9, 20, "YEG")); // 0920 Edmonton
});

test("date is inherited by later legs that day", () => {
  const b = leg("CUN", "YYZ");
  assert.equal(b.depUtc, "2026-12-14T20:45:00.000Z");
  assert.equal(b.arrUtc, "2026-12-15T01:00:00.000Z");
  assert.equal(b.checkInUtc, null, "CI 0000 means no check-in");
});

test("overnight arrival (arrival clock earlier than departure) lands on the next day", () => {
  const o = leg("YEG", "YYZ");
  assert.equal(o.depUtc, U(2026, 12, 18, 23, 50, "YEG")); // 2350 Edmonton on the 18th
  assert.equal(o.arrUtc, "2026-12-19T10:25:00.000Z"); // 0525 EST on the 19th
  assert.equal(o.arrLocal, "0525");
});

test("inherited date rolls to the next day when the departure clock wraps past midnight", () => {
  const a = leg("YYZ", "YEG");
  const b = leg("YEG", "YVR");
  assert.equal(a.depUtc, "2026-12-21T03:00:00.000Z"); // 2200 EST on the 20th
  assert.equal(b.depUtc, U(2026, 12, 21, 1, 0, "YEG")); // 0100 Edmonton on the 21st (date rolled)
});

test("wrapped crew line, flags, roles, qualifier badge", () => {
  const a = leg("YYZ", "CUN");
  assert.deepEqual(a.qual, ["Y", "X"]);
  assert.deepEqual(a.crew.map((c) => c.role), ["CA", "FO", "IFD", "FA", "FA", "FA"]);
  assert.equal(a.crew[2].name, "Demo, Carol-Ann");
  assert.equal(a.crew[5].name, "Extra, Gina", "name from the wrapped second line");
  assert.ok(a.crew.every((c) => !/@/.test(c.name)));
  const d = leg("YVR", "YEG");
  assert.equal(d.crew.length, 5);
  const dh = d.crew.filter((c) => c.deadhead).map((c) => c.role + ":" + c.name);
  assert.deepEqual(dh, ["CA:Testpilot, Alice", "FO:Sample, Bob"], "flags survive a wrap between role and (BKD,DHD,P)");
  assert.equal(d.crew.find((c) => c.name === "Sample, Bob")!.flags.join(), "BKD,DHD,P");
});

test("owner: employee number from header on own crew entry, deadhead from BKD designator / flags", () => {
  const me = leg("YYZ", "CUN").crew[0];
  assert.equal(me.empNo, "90001");
  assert.equal(leg("YYZ", "CUN").crew[1].empNo, "", "other crew have no employee number in this PDF");
  assert.equal(leg("YVR", "YEG").ownDeadhead, true);
  assert.equal(isDeadheadFor(leg("YVR", "YEG"), ""), true);
  assert.equal(isDeadheadFor(leg("YYZ", "CUN"), "90001"), false);
});

test("aircraft type on its own line, registration from the row", () => {
  assert.equal(leg("YYZ", "CUN").acType, "7M8");
  assert.equal(leg("YYZ", "YVR").acType, "73H");
  assert.equal(leg("YYZ", "CUN").reg, "C-FTST1");
});

test("parsePdfCrew handles trailing commas and spaces before commas", () => {
  const c = parsePdfCrew("Crew: CA(Y,X): Doe, Jane , FO: Del Mar, Ana,");
  assert.deepEqual(c.map((x) => x.name), ["Doe, Jane", "Del Mar, Ana"]);
  assert.deepEqual(c[0].flags, ["Y", "X"]);
});

test("unknown time zone is reported, not guessed", () => {
  const lines = ["(01DEC26 - 31DEC26)", "25.3.4.3 14DEC26 02:59 90001", "90001 Testpilot, Alice YEG CA/737",
    "F8999 14 Mon ZZZ YYZ 0800 0900 1100 1100 02:00 C-FTST9 J CA"];
  const x = parseRosterPdfLines(lines);
  assert.equal(x.legs.length, 1);
  assert.equal(x.legs[0].tzUnknown, true);
  assert.ok(x.warnings.some((w) => /ZZZ/.test(w)));
});

test("time zones: DST via Intl, every region airport and Flair station has a zone", () => {
  assert.equal(new Date(localToUtc(2027, 7, 1, 10, 0, "America/Toronto")).toISOString(), "2027-07-01T14:00:00.000Z");
  assert.equal(new Date(localToUtc(2027, 1, 1, 10, 0, "America/Toronto")).toISOString(), "2027-01-01T15:00:00.000Z");
  assert.equal(hhmmIn(Date.parse("2026-12-14T14:40:00Z"), "America/Toronto"), "0940");
  // spring-forward day: 02:30 does not exist; result must still be a valid instant
  assert.ok(Number.isFinite(localToUtc(2027, 3, 14, 2, 30, "America/Toronto")));
  const missing: string[] = [];
  for (const reg of REGIONS) for (const c of reg.airports) if (!tzForIcao(c)) missing.push(c);
  for (const iata of ["YEG", "YYZ", "YVR", "YXX", "YYC", "YWG", "YUL", "YOW", "YHZ", "CUN", "GDL", "PVR", "SJD", "MBJ", "KIN", "PUJ", "POP", "SJO", "LIR", "LAS", "PHX", "MCO", "FLL", "TPA", "LAX", "HNL"]) if (!tzForCode(iata)) missing.push(iata);
  assert.deepEqual(missing, []);
  assert.equal(tzForCode("CUN"), "America/Cancun");
  assert.equal(tzForCode("YEG"), "America/Edmonton");
});

test("pdf.js end to end on a generated synthetic PDF", async () => {
  const lines = await readPdfLines(buildSyntheticPdf());
  const x = parseRosterPdfLines(lines);
  assert.equal(x.legs.length, 7);
  assert.equal(x.generatedLabel, "14 Dec 02:59");
  assert.equal(x.legs[0].crew.length, 6);
  assert.equal(x.legs[3].ownDeadhead, true);
  assert.deepEqual(x.legs.map((l) => l.depUtc), r.legs.map((l) => l.depUtc));
});

test("all line strategies read the synthetic PDF; best parse is chosen", async () => {
  const sets = await readPdfLineSets(buildSyntheticPdf());
  const { parsed } = bestParse(sets);
  assert.equal(parsed.legs.length, 7);
  assert.equal(parseRosterPdfLines(sets.loose).legs.length, 7);
});

test("itemsToLines groups by y and orders by x", () => {
  const it = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y], width: str.length * 4 });
  const lines = itemsToLines([it("B", 60, 700.5), it("A", 30, 700), it("second", 30, 680), it("1", 100, 700)]);
  assert.deepEqual(lines, ["A B 1", "second"]);
});

// ---- "Date-first" RAIDO report layout (January 2027 export), synthetic data only ----
import { buildSyntheticPdf as buildPdf2 } from "./__fixtures__/synthetic-roster-pdf";
import { syntheticDateFirstRows, syntheticDateFirstStreamLines } from "./__fixtures__/synthetic-roster-datefirst";
import { isDateFirstRoster } from "./roster-pdf";

const dfExpected = ["YEG-YVR", "YVR-YEG", "YEG-YXX", "YXX-YEG", "YEG-YYZ", "YYZ-YEG"];

test("date-first layout: pdf.js end to end, all legs incl. positioning (FLYXX) deadheads", async () => {
  const { parsed: x, strategy } = bestParse(await readPdfLineSets(buildPdf2(syntheticDateFirstRows())));
  assert.ok(strategy);
  assert.equal(x.periodStart, "2027-01-01");
  assert.equal(x.periodEnd, "2027-01-31");
  assert.equal(x.generatedLabel, "23 Dec 04:42");
  assert.equal(x.ownerEmpNo, "90001");
  assert.equal(x.ownerName, "Testpilot, Alice");
  assert.equal(x.base, "YEG");
  assert.equal(x.skippedRows, 0);
  assert.deepEqual(x.warnings, []);
  assert.deepEqual(x.legs.map((l) => l.depIata + "-" + l.arrIata), dfExpected);
  // Interleaved columns: CI Dep STD Arr STA
  assert.equal(x.legs[0].depUtc, U(2027, 1, 1, 8, 25, "YEG"));
  assert.equal(x.legs[0].arrUtc, U(2027, 1, 1, 9, 20, "YVR"));
  assert.equal(x.legs[0].checkInUtc, U(2027, 1, 1, 7, 25, "YEG"));
  assert.equal(x.legs[1].depUtc, U(2027, 1, 1, 10, 5, "YVR"));
  assert.equal(x.legs[1].checkInUtc, null);
  assert.equal(x.legs[0].crew.length, 3);
  assert.equal(x.legs[0].acType, "73H");
  assert.equal(x.legs[0].reg, "C-FTST1");
  assert.equal(x.legs[0].flightNo, "F8823");
  assert.equal(x.legs[0].qual, undefined, "the STC column flag J is not a pilot qualifier");
  // Date carried across the page break; the 28 Jan training rows set the date for the positioning flight.
  assert.equal(x.legs[4].depUtc, U(2027, 1, 26, 13, 20, "YEG"));
  assert.equal(x.legs[4].ownDeadhead, true);
  assert.equal(x.legs[4].flightNo, "FLYXX");
  assert.equal(x.legs[5].depUtc, U(2027, 1, 28, 19, 0, "YYZ"));
  assert.equal(x.legs[5].arrUtc, U(2027, 1, 28, 22, 30, "YEG"));
  assert.equal(x.legs[5].ownDeadhead, true);
});

test("date-first layout: stream-order lines parse to the same legs", () => {
  const lines = syntheticDateFirstStreamLines();
  assert.equal(isDateFirstRoster(lines), true);
  const x = parseRosterPdfLines(lines);
  assert.deepEqual(x.legs.map((l) => l.depIata + "-" + l.arrIata), dfExpected);
  assert.equal(x.skippedRows, 0);
  assert.equal(x.legs[5].depUtc, U(2027, 1, 28, 19, 0, "YYZ"));
  assert.equal(x.legs[4].ownDeadhead, true);
});

test("December layout is not mistaken for the date-first layout", () => {
  assert.equal(isDateFirstRoster(syntheticRosterLines()), false);
  assert.equal(parseRosterPdfLines(syntheticRosterLines()).legs.length, 7);
});
