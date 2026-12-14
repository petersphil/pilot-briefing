/**
 * RAIDO crew-roster PDF → legs. Pure text parsing (no pdf.js import here): the browser reads the
 * PDF with pdf.js (roster-pdf-reader.ts), turns text items into lines, and passes the lines here.
 * Nothing in this module stores or transmits anything.
 *
 * Layout handled (all times LOCAL at each airport):
 *   header   "(01DEC26 - 31DEC26)", "<ver> 14DEC26 02:59 <empNo>", "<empNo> Last, First BASE CA/737 FO/737"
 *   leg row  "F8636 01 Tue Y,X YEG YYZ 0100 0140 0635 0718 03:42 04:00 C-FFLC J CA"
 *            flight no, optional "DD Www" date (inherited by later rows that day), optional
 *            designator (Y,X / BKD / DHD), dep, arr, CI STD STA [actual] times, block/duty, reg
 *   crew     "Crew: CA(Y,X): Last, First, FO: Last, First, FA(BKD,DHD,P): ..." (may wrap lines)
 *   type     "73H" / "7M8" on its own line (or after the crew)
 *   other    HTL / GDO / POFC / VAC / ILL / COMT … rows are ignored (only their date is tracked)
 * This PDF has no employee numbers for other crew; the owner's own number comes from the header.
 */
import { resolveCode } from "./airports";
import type { RosterCrew, RosterLeg } from "./roster-ics";
import { localToUtc, tzForCode } from "./roster-tz";

export interface PdfTextItem {
  str: string;
  /** pdf.js transform: [a,b,c,d,x,y] */
  transform: number[];
  width: number;
  height?: number;
  hasEOL?: boolean;
}

export interface ParsedPdfRoster {
  legs: RosterLeg[];
  ownerEmpNo: string | null;
  /** "Last, First" of the roster owner (used only to mark them in crew lists; not stored). */
  ownerName: string | null;
  base: string | null;
  /** e.g. "14 Dec 02:59" from the generation stamp. */
  generatedLabel: string | null;
  periodStart: string | null; // YYYY-MM-DD
  periodEnd: string | null;
  warnings: string[];
  /** Candidate flight rows that could not be understood (count only). */
  skippedRows: number;
}

/** Group pdf.js text items into text lines by y position (top to bottom), x ascending. */
export function itemsToLines(items: PdfTextItem[], yTol = 2.5): string[] {
  const its = items.filter((i) => i.str !== "" && i.transform);
  its.sort((a, b) => b.transform[5] - a.transform[5] || a.transform[4] - b.transform[4]);
  const rows: { y: number; items: PdfTextItem[] }[] = [];
  for (const it of its) {
    const y = it.transform[5];
    const row = rows.find((r) => Math.abs(r.y - y) <= yTol);
    if (row) row.items.push(it);
    else rows.push({ y, items: [it] });
  }
  rows.sort((a, b) => b.y - a.y);
  return rows
    .map((r) => {
      r.items.sort((a, b) => a.transform[4] - b.transform[4]);
      let out = "";
      let prevEnd = -Infinity;
      for (const it of r.items) {
        const x = it.transform[4];
        const gap = x - prevEnd;
        const sp = out === "" ? "" : gap > 1.2 || /\s$/.test(out) || /^\s/.test(it.str) ? " " : "";
        out += sp + it.str;
        prevEnd = x + (it.width || 0);
      }
      return out.replace(/\s+/g, " ").trim();
    })
    .filter(Boolean);
}

/** Stream-order lines: text items in the order the PDF draws them, broken at pdf.js end-of-line marks. */
export function itemsToLinesStream(items: PdfTextItem[]): string[] {
  const out: string[] = [];
  let cur = "";
  for (const it of items) {
    if (it.str !== "") cur += (cur && !/\s$/.test(cur) && !/^\s/.test(it.str) ? " " : "") + it.str;
    if (it.hasEOL) {
      out.push(cur.replace(/\s+/g, " ").trim());
      cur = "";
    }
  }
  if (cur.trim()) out.push(cur.replace(/\s+/g, " ").trim());
  return out.filter(Boolean);
}

const MONTHS = ["JAN", "FEB", "MAR", "APR", "MAY", "JUN", "JUL", "AUG", "SEP", "OCT", "NOV", "DEC"];
const MON_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const WD = "(?:Mon|Tue|Wed|Thu|Fri|Sat|Sun)";
const AC_TYPE = /^(?:7[A-Z0-9]{2}|73[A-Z0-9]|3[12][0-9]|DH[0-9A-Z]|E[0-9]{2})$/;
const REG_RE = /^[A-Z]{1,2}-[A-Z0-9]{3,5}$/;
const p2 = (n: number) => String(n).padStart(2, "0");

function dmy(dd: string, mon: string, yy: string): { y: number; mo: number; d: number } | null {
  const mo = MONTHS.indexOf(mon.toUpperCase());
  if (mo < 0) return null;
  return { y: 2000 + +yy, mo: mo + 1, d: +dd };
}

/** Role flags: "CA(Y,X): Last, First, FO: Last, First, FA(BKD,DHD,P): ..." */
export function parsePdfCrew(text: string): RosterCrew[] {
  const t = text.replace(/^\s*Crew\s*:?\s*/i, "").replace(/\s+/g, " ").trim();
  const marker = /(?:^|[\s,])([A-Z]{2,4})\s*(?:\(([A-Z0-9, ]+)\))?\s*:\s*/g;
  const marks: { role: string; flags: string[]; start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = marker.exec(t))) {
    marks.push({
      role: m[1],
      flags: (m[2] || "").split(/[,\s]+/).map((f) => f.trim().toUpperCase()).filter(Boolean),
      start: m.index,
      end: m.index + m[0].length,
    });
  }
  const out: RosterCrew[] = [];
  marks.forEach((mk, i) => {
    const raw = t.slice(mk.end, i + 1 < marks.length ? marks[i + 1].start : t.length);
    const name = raw.replace(/[\s,]+$/g, "").replace(/\s+,/g, ",").replace(/\s+/g, " ").trim();
    if (!name || !/[A-Za-z]/.test(name)) return;
    out.push({ role: mk.role, empNo: "", name, flags: mk.flags, deadhead: mk.flags.includes("DHD") });
  });
  return out;
}

const LEG_HEAD = /^([A-Z][A-Z0-9]\d{2,5})\s+(.*)$/;
const NONFLIGHT = new RegExp("^[A-Z]{2,6}\\s+(?:\\d{1,2}\\s+" + WD + "\\s+)?(?:[A-Z]{3}\\s+)?[A-Z]{3}\\s+\\d{4}");
const NONFLIGHT_DATE = new RegExp("^[A-Z]{2,6}\\s+(\\d{1,2})\\s+" + WD + "\\b");
const CREW_OK = /^(?:\(|[A-Z]{2,4}\s*(?:\([A-Z0-9, ]+\))?\s*:|[A-Za-z][A-Za-z' .-]*,\s*[A-Za-z])/;

export function parseRosterPdfLines(rawLines: string[]): ParsedPdfRoster {
  const res: ParsedPdfRoster = {
    legs: [], ownerEmpNo: null, ownerName: null, base: null, generatedLabel: null,
    periodStart: null, periodEnd: null, warnings: [], skippedRows: 0,
  };
  const lines = rawLines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  let start: { y: number; mo: number; d: number } | null = null;
  let end: { y: number; mo: number; d: number } | null = null;

  // Pass 1: header facts.
  for (const l of lines) {
    const per = /\((\d{2})([A-Z]{3})(\d{2})\s*-\s*(\d{2})([A-Z]{3})(\d{2})\)/.exec(l);
    if (per && !start) {
      start = dmy(per[1], per[2], per[3]);
      end = dmy(per[4], per[5], per[6]);
    }
    const gen = /(\d{2})([A-Z]{3})(\d{2})\s+(\d{2}):(\d{2})\s+(\d{3,7})\b/.exec(l);
    if (gen && !res.generatedLabel) {
      const g = dmy(gen[1], gen[2], gen[3]);
      if (g) {
        res.generatedLabel = `${p2(g.d)} ${MON_NAMES[g.mo - 1]} ${gen[4]}:${gen[5]}`;
        res.ownerEmpNo = gen[6];
      }
    }
    const own = /^(\d{3,7})\s+([^,\d]+,\s*[^\d]+?)\s+([A-Z]{3})\s+(?:[A-Z]{2}\/\d{3}\s*)+$/.exec(l);
    if (own && !res.ownerName) {
      res.ownerEmpNo = own[1];
      res.ownerName = own[2].replace(/\s+/g, " ").trim();
      res.base = own[3];
    }
  }
  if (start && end) {
    res.periodStart = `${start.y}-${p2(start.mo)}-${p2(start.d)}`;
    res.periodEnd = `${end.y}-${p2(end.mo)}-${p2(end.d)}`;
  } else {
    res.warnings.push("Roster period (DDMMMYY - DDMMMYY) not found in the PDF.");
    return res;
  }
  const startMs = Date.UTC(start.y, start.mo - 1, start.d);
  const endMs = Date.UTC(end.y, end.mo - 1, end.d);
  const dateForDay = (day: number): { y: number; mo: number; d: number } | null => {
    for (let t = startMs; t <= endMs; t += 86400000) {
      const dt = new Date(t);
      if (dt.getUTCDate() === day) return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: day };
    }
    return null;
  };
  const addDay = (d: { y: number; mo: number; d: number }, n: number) => {
    const dt = new Date(Date.UTC(d.y, d.mo - 1, d.d + n));
    return { y: dt.getUTCFullYear(), mo: dt.getUTCMonth() + 1, d: dt.getUTCDate() };
  };

  // Pass 2: rows.
  let curDate: { y: number; mo: number; d: number } | null = null;
  let last: RosterLeg | null = null;
  let crewBuf: string[] | null = null;
  const unknownTz = new Set<string>();
  const flushCrew = () => {
    if (last && crewBuf) {
      const crew = parsePdfCrew(crewBuf.join(" "));
      if (crew.length) last.crew = crew;
    }
    crewBuf = null;
  };
  const ownerKey = res.ownerName ? res.ownerName.toLowerCase().replace(/[\s,]+/g, " ") : null;

  for (const l0 of lines) {
    const l = l0;
    // Aircraft type glued to the end of a crew continuation line.
    const tail = /^(.*\S)\s+(7[A-Z0-9]{2}|73[A-Z0-9])$/.exec(l);
    if (crewBuf && tail && AC_TYPE.test(tail[2]) && !LEG_HEAD.test(l) && !NONFLIGHT.test(l)) {
      crewBuf.push(tail[1]);
      flushCrew();
      if (last) last.acType = tail[2];
      continue;
    }
    if (/^Crew\s*:/i.test(l)) {
      flushCrew();
      crewBuf = [l];
      continue;
    }
    if (AC_TYPE.test(l) && last && !last.acType) {
      flushCrew();
      last.acType = l;
      continue;
    }
    if (REG_RE.test(l) && last && !last.reg) {
      last.reg = l;
      continue;
    }
    const nf = NONFLIGHT.test(l) && !LEG_HEAD.test(l);
    const head = LEG_HEAD.exec(l);
    if (nf || head) {
      flushCrew();
    } else if (crewBuf) {
      // Wrapped crew continuation: name/role text only (no digits except inside flags).
      if (crewBuf.length < 6 && CREW_OK.test(l) && !/\d/.test(l.replace(/\([A-Z0-9, ]+\)/g, ""))) {
        crewBuf.push(l);
        continue;
      }
      flushCrew();
    }
    if (nf) {
      const d = NONFLIGHT_DATE.exec(l);
      if (d) curDate = dateForDay(+d[1]) ?? curDate;
      continue;
    }
    if (!head) continue;

    // ---- flight row ----
    const toks = head[2].split(" ");
    let i = 0;
    let rowDate: { y: number; mo: number; d: number } | null = null;
    if (/^\d{1,2}$/.test(toks[0]) && new RegExp("^" + WD + "$").test(toks[1] || "")) {
      rowDate = dateForDay(+toks[0]);
      if (rowDate) curDate = rowDate;
      i = 2;
    }
    let k = -1;
    for (let j = i; j + 2 < toks.length + 0; j++) {
      if (/^[A-Z]{3}$/.test(toks[j]) && /^[A-Z]{3}$/.test(toks[j + 1]) && /^\d{4}$/.test(toks[j + 2])) {
        k = j;
        break;
      }
    }
    if (k < 0 || !curDate) {
      res.skippedRows++;
      continue;
    }
    const desig = toks.slice(i, k).join(",").split(/[,\s]+/).filter(Boolean);
    const dep = toks[k];
    const arr = toks[k + 1];
    const rest = toks.slice(k + 2);
    const times: string[] = [];
    let ri = 0;
    while (ri < rest.length && /^\d{4}$/.test(rest[ri]) && times.length < 6) times.push(rest[ri++]);
    const reg = rest.slice(ri).find((t) => REG_RE.test(t));
    const typeTok = rest.slice(ri).find((t) => AC_TYPE.test(t) && !/^(?:[A-Z]|CA|FO)$/.test(t));
    if (times.length < 3) {
      res.skippedRows++;
      continue;
    }
    const ciStr = times[0];
    const stdStr = times[1];
    const arrCands = times.slice(2);
    const tzDep = tzForCode(dep);
    const tzArr = tzForCode(arr);
    if (!tzDep) unknownTz.add(dep);
    if (!tzArr) unknownTz.add(arr);
    const tzFallback = !tzDep || !tzArr;
    const zDep = tzDep || "UTC";
    const zArr = tzArr || "UTC";

    const depAt = (date: { y: number; mo: number; d: number }) => localToUtc(date.y, date.mo, date.d, +stdStr.slice(0, 2), +stdStr.slice(2), zDep);
    let date = curDate;
    let depMs = depAt(date);
    if (!rowDate && last) {
      for (let n = 0; n < 2 && depMs <= Date.parse(last.depUtc); n++) {
        date = addDay(date, 1);
        depMs = depAt(date);
      }
      curDate = date;
    }
    const arrMsFor = (s: string) => {
      let d2 = date;
      let t = localToUtc(d2.y, d2.mo, d2.d, +s.slice(0, 2), +s.slice(2), zArr);
      for (let n = 0; n < 3 && t <= depMs; n++) {
        d2 = addDay(d2, 1);
        t = localToUtc(d2.y, d2.mo, d2.d, +s.slice(0, 2), +s.slice(2), zArr);
      }
      return t;
    };
    // STA is the first arrival time; a later one is the actual arrival and is ignored.
    const arrStr = arrCands[0];
    const arrMs = arrMsFor(arrStr);
    let checkInUtc: string | null = null;
    if (ciStr !== "0000") {
      let cd = date;
      let t = localToUtc(cd.y, cd.mo, cd.d, +ciStr.slice(0, 2), +ciStr.slice(2), zDep);
      if (t > depMs) {
        cd = addDay(cd, -1);
        t = localToUtc(cd.y, cd.mo, cd.d, +ciStr.slice(0, 2), +ciStr.slice(2), zDep);
      }
      checkInUtc = new Date(t).toISOString();
    }
    const depA = resolveCode(dep);
    const arrA = resolveCode(arr);
    const ownDh = desig.includes("BKD") || desig.includes("DHD");
    const qual = desig.filter((x) => x !== "BKD" && x !== "DHD" && x !== "P");
    const leg: RosterLeg = {
      id: `pdf-${new Date(depMs).toISOString().slice(0, 16)}-${dep}${arr}`,
      depIata: dep,
      arrIata: arr,
      depIcao: depA && depA.type !== "unknown" ? depA.icao : null,
      arrIcao: arrA && arrA.type !== "unknown" ? arrA.icao : null,
      depUtc: new Date(depMs).toISOString(),
      arrUtc: new Date(arrMs).toISOString(),
      depLocal: stdStr,
      arrLocal: arrStr,
      crew: [],
      checkInUtc,
      flightNo: head[1],
      ...(ownDh ? { ownDeadhead: true } : {}),
      ...(qual.length ? { qual } : {}),
      ...(reg ? { reg } : {}),
      ...(typeTok ? { acType: typeTok } : {}),
      ...(tzFallback ? { tzUnknown: true } : {}),
    };
    res.legs.push(leg);
    last = leg;
  }
  flushCrew();

  // Owner: employee number on their own crew entry, deadhead from their own flags.
  for (const leg of res.legs) {
    for (const c of leg.crew) {
      if (ownerKey && c.name.toLowerCase().replace(/[\s,]+/g, " ") === ownerKey) {
        if (res.ownerEmpNo) c.empNo = res.ownerEmpNo;
        if (c.deadhead) leg.ownDeadhead = true;
      }
    }
  }
  if (unknownTz.size) {
    res.warnings.push(`Time zone unknown for ${Array.from(unknownTz).join(", ")}: those legs show local times only (UTC is approximate).`);
  }
  if (res.skippedRows) res.warnings.push(`${res.skippedRows} flight row(s) could not be read and were skipped.`);
  if (!res.legs.length) res.warnings.push("No flight legs found in this PDF.");
  res.legs.sort((a, b) => a.depUtc.localeCompare(b.depUtc));
  return res;
}
