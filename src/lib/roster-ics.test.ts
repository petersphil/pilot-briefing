import test from "node:test";
import assert from "node:assert/strict";
import {
  unfoldIcs, unescapeIcsText, parseCrew, parseRosterIcs, isDeadheadFor, iataToIcao,
  pruneLegs, groupDutyDays, nextLeg, isGoogleIcalUrl,
} from "./roster-ics";
import { legAirports } from "./roster-brief";

// Synthetic roster: every name, number and address below is fake.
const LOC1 =
  "(0940L-1355L) CA - 90001 Testpilot\\, Alice alice.testpilot@example.test FO - 90002 Sample\\, Bob bob.sample@example.test IFD - 90003 Demo\\, Carol-Ann carol@example.test FA - 90004 Fake\\, Dan dan@example.test";
const LOC_DH =
  "(1515L-1729L) CA - 90001 Testpilot\\, Alice (BKD\\,DHD\\,P) alice.testpilot@example.test CA - 90010 Other\\, Eve eve@example.test FO - 90002 Sample\\, Bob (BKD\\,DHD\\,P) bob.sample@example.test FO - 90011 Placeholder\\, Finn finn@example.test";

function fold(line: string): string {
  // RFC 5545: lines > 75 octets folded with CRLF + space.
  const out: string[] = [];
  for (let i = 0; i < line.length; i += 60) out.push((i ? " " : "") + line.slice(i, i + 60));
  return out.join("\r\n");
}

const ICS = [
  "BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Test//EN",
  "BEGIN:VEVENT", "UID:ci1@test", "DTSTART:20270114T130000Z", "DTEND:20270114T130100Z",
  "SUMMARY:\u{1F551} CHECK_IN - CI", "LOCATION:YYZ", "END:VEVENT",
  "BEGIN:VEVENT", "UID:leg1@test", "DTSTART:20270114T144000Z", "DTEND:20270114T185500Z",
  "SUMMARY:\u2708\uFE0F YYZ - CUN", "DESCRIPTION:Toronto (YYZ) - Cancun (CUN)", fold("LOCATION:" + LOC1), "END:VEVENT",
  "BEGIN:VEVENT", "UID:lay1@test", "DTSTART:20270114T190000Z", "DTEND:20270114T200000Z",
  "SUMMARY:\u{1F4BC} Layover (1:05 hours)", "END:VEVENT",
  "BEGIN:VEVENT", "UID:leg2@test", "DTSTART:20270114T200000Z", "DTEND:20270115T001500Z",
  "SUMMARY:\u2708\uFE0F CUN - YYZ", fold("LOCATION:(1500L-1915L) " + LOC1.slice(14)), "END:VEVENT",
  "BEGIN:VEVENT", "UID:leg4@test", "DTSTART:20270116T231500Z", "DTEND:20270117T012900Z",
  "SUMMARY:\u2708\uFE0F YVR - YEG", fold("LOCATION:" + LOC_DH), "END:VEVENT",
  "BEGIN:VEVENT", "UID:leg3@test", "DTSTART:20270115T160000Z", "DTEND:20270115T205000Z",
  "SUMMARY:\u2708\uFE0F YYZ - YVR", "LOCATION:(1100L-1350L) CA - 90001 Testpilot\\, Alice a@example.test", "END:VEVENT",
  "BEGIN:VEVENT", "UID:off@test", "DTSTART;VALUE=DATE:20270118", "DTEND;VALUE=DATE:20270119",
  "SUMMARY:GDO YEG", "END:VEVENT",
  "END:VCALENDAR", "",
].join("\r\n");

test("unfold joins continuation lines", () => {
  assert.deepEqual(unfoldIcs("A:12\r\n 34\r\n\t56\r\nB:x"), ["A:123456", "B:x"]);
});

test("unescape handles \\\\ \\; \\, \\n", () => {
  assert.equal(unescapeIcsText("a\\,b\\;c\\\\d\\ne\\Nf"), "a,b;c\\d\ne\nf");
});

test("crew parsing drops emails and reads flags", () => {
  const crew = parseCrew(unescapeIcsText(LOC_DH));
  assert.equal(crew.length, 4);
  assert.deepEqual(crew[0], { role: "CA", empNo: "90001", name: "Testpilot, Alice", flags: ["BKD", "DHD", "P"], deadhead: true });
  assert.deepEqual(crew[1], { role: "CA", empNo: "90010", name: "Other, Eve", flags: [], deadhead: false });
  assert.equal(crew[2].deadhead, true);
  for (const c of crew) assert.ok(!/@/.test(c.name));
  const c2 = parseCrew(unescapeIcsText(LOC1));
  assert.deepEqual(c2.map((c) => c.role), ["CA", "FO", "IFD", "FA"]);
  assert.equal(c2[2].name, "Demo, Carol-Ann");
});

test("roster parse: legs, folding, local times, check-in, ICAO mapping", () => {
  const { legs } = parseRosterIcs(ICS);
  assert.deepEqual(legs.map((l) => l.depIata + "-" + l.arrIata), ["YYZ-CUN", "CUN-YYZ", "YYZ-YVR", "YVR-YEG"]);
  const l1 = legs[0];
  assert.equal(l1.depIcao, "CYYZ");
  assert.equal(l1.arrIcao, "MMUN");
  assert.equal(l1.depUtc, "2027-01-14T14:40:00.000Z");
  assert.equal(l1.arrUtc, "2027-01-14T18:55:00.000Z");
  assert.equal(l1.depLocal, "0940");
  assert.equal(l1.arrLocal, "1355");
  assert.equal(l1.checkInUtc, "2027-01-14T13:00:00.000Z");
  assert.equal(l1.crew.length, 4, "folded LOCATION fully parsed");
  assert.equal(l1.crew[3].name, "Fake, Dan");
  assert.equal(legs[3].arrIcao, "CYEG");
});

test("deadhead detection uses the user's own employee number", () => {
  const { legs } = parseRosterIcs(ICS);
  const dh = legs[3];
  assert.equal(isDeadheadFor(dh, "90001"), true);
  assert.equal(isDeadheadFor(dh, "90010"), false);
  assert.equal(isDeadheadFor(dh, ""), false);
  assert.equal(isDeadheadFor(legs[0], "90001"), false);
});

test("IATA to ICAO for roster stations", () => {
  const map: Record<string, string> = {
    YEG: "CYEG", YYZ: "CYYZ", YVR: "CYVR", CUN: "MMUN", PUJ: "MDPC", POP: "MDPP", KIN: "MKJP", MBJ: "MKJS",
    SJD: "MMSD", PVR: "MMPR", LAS: "KLAS", MCO: "KMCO", SJO: "MROC", LIR: "MRLB", HUF: "KHUF",
  };
  for (const [iata, icao] of Object.entries(map)) assert.equal(iataToIcao(iata), icao, iata);
  assert.equal(iataToIcao("ZZZ"), null);
});

test("prune, duty days and next leg", () => {
  const { legs } = parseRosterIcs(ICS);
  const now = Date.parse("2027-01-15T20:00:00Z");
  const kept = pruneLegs(legs, now);
  assert.deepEqual(kept.map((l) => l.depIata + l.arrIata), ["CUNYYZ", "YYZYVR", "YVRYEG"]);
  const days = groupDutyDays(legs);
  assert.deepEqual(days.map((d) => d.legs.length), [2, 1, 1]);
  assert.equal(days[0].checkInUtc, "2027-01-14T13:00:00.000Z");
  assert.equal(nextLeg(legs, now)?.depIata + "-" + nextLeg(legs, now)?.arrIata, "YYZ-YVR", "airborne at 20:00Z, still next");
  assert.equal(nextLeg(legs, Date.parse("2027-01-14T16:00:00Z"))?.arrIata, "CUN", "airborne leg is still next");
});

test("only Google private iCal URLs are accepted", () => {
  assert.ok(isGoogleIcalUrl("https://calendar.google.com/calendar/ical/abc123%40group.calendar.google.com/private-0123456789abcdef0123456789abcdef/basic.ics"));
  assert.ok(!isGoogleIcalUrl("http://calendar.google.com/calendar/ical/x%40group.calendar.google.com/private-0123456789abcdef/basic.ics"));
  assert.ok(!isGoogleIcalUrl("https://evil.example/calendar/ical/x/private-0123456789abcdef/basic.ics"));
  assert.ok(!isGoogleIcalUrl("https://calendar.google.com/calendar/ical/x/public/basic.ics"));
});

test("leg airports: dep, dest, alternates, en-route", () => {
  const a = legAirports({ depIata: "YYZ", arrIata: "CUN", depIcao: "CYYZ", arrIcao: "MMUN" });
  assert.equal(a.departure, "CYYZ");
  assert.equal(a.destination, "MMUN");
  assert.deepEqual(a.alternates, ["MMMD", "MMCZ"]);
  assert.ok(a.enroute.length >= 2 && a.enroute.length <= 8, a.enroute.join(","));
  const b = legAirports({ depIata: "YVR", arrIata: "YEG", depIcao: "CYVR", arrIcao: "CYEG" });
  assert.ok(b.alternates.includes("CYYC"), b.alternates.join(","));
  const all = [b.departure, b.destination, ...b.alternates, ...b.enroute];
  assert.equal(new Set(all).size, all.length, "no duplicates");
});
