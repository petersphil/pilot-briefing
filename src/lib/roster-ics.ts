/**
 * Crew roster (iCalendar / .ics) parser. Runs in the browser only; roster data never leaves
 * the device except for the airport codes used to build briefings.
 *
 * Flight legs are VEVENTs whose SUMMARY looks like "✈️ YYZ - CUN". DTSTART/DTEND are the
 * scheduled departure/arrival (UTC). LOCATION carries "(0940L-1355L)" local times followed by
 * crew entries "ROLE - EMPNO Lastname, Firstname [(FLAGS)] [email]".
 * "CHECK_IN" events (LOCATION = station) give the duty check-in time. Everything else is ignored.
 */
import { resolveCode } from "./airports";
import { hhmmIn, tzForCode } from "./roster-tz";

export interface RosterCrew {
  role: string;
  empNo: string;
  name: string; // "Lastname, Firstname"
  flags: string[]; // e.g. ["BKD","DHD","P"]
  deadhead: boolean;
}

export interface RosterLeg {
  id: string;
  depIata: string;
  arrIata: string;
  depIcao: string | null;
  arrIcao: string | null;
  depUtc: string; // ISO
  arrUtc: string; // ISO
  depLocal: string | null; // "0940"
  arrLocal: string | null; // "1355"
  crew: RosterCrew[];
  checkInUtc?: string | null;
  /** PDF rosters: the roster owner is deadheading / positioning on this leg. */
  ownDeadhead?: boolean;
  /** PDF rosters: qualifier badge from the leg row, e.g. ["Y","X"]. */
  qual?: string[];
  reg?: string;
  acType?: string;
  flightNo?: string;
  /** An airport's time zone was unknown: UTC times are only approximate (local time shown). */
  tzUnknown?: boolean;
}

export interface RosterCheckIn {
  station: string;
  utc: string;
}

export interface ParsedRoster {
  legs: RosterLeg[];
  checkIns: RosterCheckIn[];
}

/** RFC 5545 unfolding: CRLF/LF followed by one space or tab continues the previous line. */
export function unfoldIcs(text: string): string[] {
  return text.replace(/\r\n/g, "\n").replace(/\r/g, "\n").replace(/\n[ \t]/g, "").split("\n");
}

/** RFC 5545 TEXT unescaping: \\ \; \, \n \N. */
export function unescapeIcsText(v: string): string {
  return v.replace(/\\([\\;,nN])/g, (_, c: string) => (c === "n" || c === "N" ? "\n" : c));
}

interface RawProp {
  name: string;
  params: Record<string, string>;
  value: string;
}

function parseLine(line: string): RawProp | null {
  // NAME;PARAM=VAL;PARAM="V:AL":value  — first ':' outside quotes splits.
  let inQ = false;
  let idx = -1;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') inQ = !inQ;
    else if (ch === ":" && !inQ) {
      idx = i;
      break;
    }
  }
  if (idx < 0) return null;
  const head = line.slice(0, idx);
  const value = line.slice(idx + 1);
  const parts = head.split(";");
  const params: Record<string, string> = {};
  for (const p of parts.slice(1)) {
    const eq = p.indexOf("=");
    if (eq > 0) params[p.slice(0, eq).toUpperCase()] = p.slice(eq + 1).replace(/^"|"$/g, "");
  }
  return { name: parts[0].toUpperCase(), params, value };
}

/** Parse an ICS DATE-TIME (UTC "Z", floating, or TZID — non-UTC treated as UTC with a flag). */
export function parseIcsDate(value: string, params: Record<string, string> = {}): Date | null {
  const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(value.trim());
  if (!m) return null;
  const [, y, mo, d, h = "00", mi = "00", s = "00"] = m;
  // Google exports rosters in UTC (Z). TZID/floating times are rare here; treat as UTC.
  void params;
  const t = Date.UTC(+y, +mo - 1, +d, +h, +mi, +s);
  return Number.isNaN(t) ? null : new Date(t);
}

type VEvent = Record<string, RawProp>;

export function parseVEvents(text: string): VEvent[] {
  const out: VEvent[] = [];
  let cur: VEvent | null = null;
  for (const line of unfoldIcs(text)) {
    if (!line) continue;
    const up = line.toUpperCase();
    if (up === "BEGIN:VEVENT") {
      cur = {};
      continue;
    }
    if (up === "END:VEVENT") {
      if (cur) out.push(cur);
      cur = null;
      continue;
    }
    if (!cur) continue;
    const p = parseLine(line);
    if (p && !(p.name in cur)) cur[p.name] = p;
  }
  return out;
}

const LEG_RE = /(?:^|[^A-Z])([A-Z]{3})\s*[-–>→]+\s*([A-Z]{3})(?![A-Z])/;
/** Crew entries from a roster LOCATION string. Emails are dropped. */
export function parseCrew(location: string): RosterCrew[] {
  const text = location.replace(/\s+/g, " ").trim();
  const out: RosterCrew[] = [];
  // Split before each "ROLE - EMPNO " token.
  const chunks = text.split(/(?=(?:^|\s)[A-Z]{2,4} - \d{1,7} )/);
  for (const raw of chunks) {
    const m = /^\s*([A-Z]{2,4}) - (\d{1,7}) (.*)$/.exec(raw);
    if (!m) continue;
    let rest = m[3].replace(/\S+@\S+/g, " ");
    let flags: string[] = [];
    rest = rest.replace(/\(([A-Z0-9 ,]+)\)/g, (_, f: string) => {
      flags = flags.concat(f.split(/[,\s]+/).map((x) => x.trim().toUpperCase()).filter(Boolean));
      return " ";
    });
    const name = rest.replace(/\s+/g, " ").replace(/\s+,/g, ",").trim();
    if (!name) continue;
    out.push({ role: m[1], empNo: m[2], name, flags, deadhead: flags.includes("DHD") });
  }
  return out;
}

export function parseLocalTimes(location: string): { dep: string; arr: string } | null {
  const m = /\((\d{4})L\s*-\s*(\d{4})L\)/.exec(location);
  return m ? { dep: m[1], arr: m[2] } : null;
}

/** IATA → ICAO from the app's airport DB (null when unknown). */
export function iataToIcao(iata: string): string | null {
  const a = resolveCode(iata);
  return a && a.type !== "unknown" ? a.icao : null;
}

function stripEmoji(s: string): string {
  return s.replace(/[^\x20-\x7E]/g, " ").replace(/\s+/g, " ").trim();
}

function zoneHhmm(iata: string, d: Date): string | null {
  const tz = tzForCode(iata);
  return tz ? hhmmIn(d.getTime(), tz) : null;
}

export function parseRosterIcs(text: string): ParsedRoster {
  const legs: RosterLeg[] = [];
  const checkIns: RosterCheckIn[] = [];
  for (const ev of parseVEvents(text)) {
    const summaryRaw = ev.SUMMARY ? unescapeIcsText(ev.SUMMARY.value) : "";
    const summary = stripEmoji(summaryRaw).toUpperCase();
    const start = ev.DTSTART ? parseIcsDate(ev.DTSTART.value, ev.DTSTART.params) : null;
    const end = ev.DTEND ? parseIcsDate(ev.DTEND.value, ev.DTEND.params) : null;
    const location = ev.LOCATION ? unescapeIcsText(ev.LOCATION.value) : "";
    if (!start) continue;

    if (/CHECK[_ ]?IN/.test(summary)) {
      const st = /\b([A-Z]{3})\b/.exec(location.toUpperCase());
      if (st) checkIns.push({ station: st[1], utc: start.toISOString() });
      continue;
    }
    // A flight leg: aeroplane emoji or plain "AAA - BBB" summary; never layovers.
    if (/LAYOVER|HOTEL|OFF\b|VACATION|TRAINING/.test(summary)) continue;
    const isPlane = /\u2708/.test(summaryRaw);
    const lm = LEG_RE.exec(summary);
    if (!lm || !end) continue;
    if (!isPlane && !/^\s*[A-Z]{3}\s*-\s*[A-Z]{3}\s*$/.test(summary)) continue;
    const [, dep, arr] = lm;
    const lt = parseLocalTimes(location);
    const uid = ev.UID ? ev.UID.value : "";
    legs.push({
      id: (uid || dep + arr + start.toISOString()).replace(/[^A-Za-z0-9@._-]/g, "").slice(0, 120) || dep + arr + start.getTime(),
      depIata: dep,
      arrIata: arr,
      depIcao: iataToIcao(dep),
      arrIcao: iataToIcao(arr),
      depUtc: start.toISOString(),
      arrUtc: end.toISOString(),
      depLocal: lt?.dep ?? zoneHhmm(dep, start),
      arrLocal: lt?.arr ?? zoneHhmm(arr, end),
      crew: parseCrew(location),
    });
  }
  legs.sort((a, b) => a.depUtc.localeCompare(b.depUtc));
  checkIns.sort((a, b) => a.utc.localeCompare(b.utc));
  // Attach a check-in to the first leg departing that station within 4 h after it.
  for (const ci of checkIns) {
    const t = Date.parse(ci.utc);
    const leg = legs.find((l) => l.depIata === ci.station && Date.parse(l.depUtc) >= t && Date.parse(l.depUtc) - t <= 4 * 3600_000);
    if (leg && !leg.checkInUtc) leg.checkInUtc = ci.utc;
  }
  return { legs, checkIns };
}

/** Deadhead for this user: their own employee number carries DHD. Unknown user → false. */
export function isDeadheadFor(leg: RosterLeg, myEmpNo: string | null | undefined): boolean {
  if (leg.ownDeadhead) return true;
  const me = (myEmpNo || "").trim().replace(/^0+/, "");
  if (!me) return false;
  return leg.crew.some((c) => c.empNo.replace(/^0+/, "") === me && c.deadhead);
}

/** Legs whose arrival is no older than keepPastHours (default 24 h). */
export function pruneLegs(legs: RosterLeg[], now = Date.now(), keepPastHours = 24): RosterLeg[] {
  return legs.filter((l) => Date.parse(l.arrUtc) >= now - keepPastHours * 3600_000);
}

export interface DutyDay {
  key: string;
  checkInUtc: string | null;
  legs: RosterLeg[];
}

/** Group legs into duty days: a new duty starts after a ground gap of 8 h or more. */
export function groupDutyDays(legs: RosterLeg[], gapHours = 8): DutyDay[] {
  const days: DutyDay[] = [];
  let cur: DutyDay | null = null;
  let lastArr = 0;
  for (const l of [...legs].sort((a, b) => a.depUtc.localeCompare(b.depUtc))) {
    const dep = Date.parse(l.depUtc);
    if (!cur || dep - lastArr >= gapHours * 3600_000) {
      cur = { key: l.id, checkInUtc: l.checkInUtc ?? null, legs: [] };
      days.push(cur);
    }
    cur.legs.push(l);
    lastArr = Date.parse(l.arrUtc);
  }
  return days;
}

/** Next leg not yet arrived (departing in the future, or airborne now). */
export function nextLeg(legs: RosterLeg[], now = Date.now()): RosterLeg | null {
  return [...legs].sort((a, b) => a.depUtc.localeCompare(b.depUtc)).find((l) => Date.parse(l.arrUtc) > now) ?? null;
}

/** Only calendar.google.com secret/private iCal addresses are accepted by the proxy. */
export function isGoogleIcalUrl(u: string): boolean {
  return /^https:\/\/calendar\.google\.com\/calendar\/ical\/[A-Za-z0-9._%@+-]{3,200}\/private-[0-9a-fA-F]{16,64}\/basic\.ics$/.test(u.trim());
}
