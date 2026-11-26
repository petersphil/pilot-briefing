/**
 * "Departure / Approach" classifier: NOTAMs that change instrument approach / departure
 * procedures, landing or take-off minima, or climb gradients — whatever the cause
 * (crane, construction, navaid U/S). Pure; unit-tested in dep-apch.test.ts.
 */

export type DepApchReason =
  | "qcode-procedure" // QPI/QPD/QPM/QPO/QPU…
  | "qcode-ils" // ILS / LOC / GP component
  | "qcode-navaid" // VOR / NDB / DME U/S at an aerodrome
  | "minima"
  | "climb-gradient"
  | "departure-procedure"
  | "approach-procedure"
  | "ils-us"
  | "rvr-us";

/** Q-code from `Q) CZEG/QPICH/…`. */
export function qcodeOf(text: string): string | null {
  const m = /Q\)\s*[A-Z]{4}\/(Q[A-Z]{4})\//.exec(text);
  return m ? m[1] : null;
}

/** First A) location. */
function firstA(text: string): string | null {
  const m = /\bA\)\s*([A-Z]{4})\b/.exec(text);
  return m ? m[1] : null;
}

/** E) field (falls back to the whole text, e.g. FAA domestic format). */
export function eField(text: string): string {
  const m = /\bE\)\s*([\s\S]*?)(?:\n\s*[FG]\)|$)/.exec(text);
  return m ? m[1] : text;
}

// Q-code subjects (2nd–3rd letters): PI instrument approach, PD SID/departure, PM aerodrome
// operating minima, PO obstacle clearance alt/height, PU missed approach, PX minimum holding alt.
const PROC_SUBJECTS = new Set(["PI", "PD", "PM", "PO", "PU", "PX"]);
// ILS components: IC ILS, IG glide path, IL localizer, IS ILS cat, ID ILS DME, IU/IO/IM markers.
const ILS_SUBJECTS = new Set(["IC", "IG", "IL", "IS", "ID"]);
// Navaids that commonly carry approaches: NV VOR, NM VOR/DME, NB NDB, ND DME, NT VORTAC, NN TACAN.
const NAVAID_SUBJECTS = new Set(["NV", "NM", "NB", "ND", "NT", "NN"]);
const FIR_IDENT = /^CZ(VR|EG|WG|YZ|UL|QM|QX|HQ)$/;

const UNSERVICEABLE = /\b(U\/S|UNSERVICEABLE|OUT OF SERVICE|NOT AVBL|UNAVBL)\b/;

/** Approach procedure names: `ILS RWY 17R APCH`, `RNAV (GNSS) Z RWY 12 APCH`, `NDB/DME RWY 35 APCH`. */
export const APCH_PROC_RE =
  /\b(?:(?:ILS|LOC|LOC\/DME|LOC\(BC\)|LDA|SDF|PAR|TACAN|HI TACAN|NDB|NDB\/DME|VOR|VOR\/DME|GNSS|GPS|RNAV|RNP)(?:\s*\((?:GNSS|RNP|GPS)\))?(?:\s+CAT\s+I{1,3})?(?:\s+[A-Z])?(?:\s+OR\s+[A-Z/]+)?\s+RWY\s+\d{2}[LCR]?(?:\s*\([A-Z]+\))?\s+APCH|(?:ILS|LOC|RNAV|GNSS|VOR|NDB)(?:\s+CAT\s+I{1,3}(?:\s+AND\s+I{1,3})?)?\s+APCH\s+RWY\s+\d{2}[LCR]?|ALL\s+INSTR(?:UMENT)?\s+APCH(?:\s+PROC)?|INSTR(?:UMENT)?\s+APCH\s+PROC(?:EDURES?)?|\bIAP\b)/g;

/** Minima statements: `LPV MINIMA TO READ: 2573 (250) 1 RVR 50`, `CIRCLING MINIMA CAT C TO READ: …`. */
export const MINIMA_RE =
  /\b(?:(?:LPV|LNAV\/VNAV|LNAV|LP|RNP\s+\d\.\d+|LOC\/DME|LOC|ILS|NDB\/DME|NDB|VOR\/DME|VOR|CIRCLING|CIRLCING|STRAIGHT-IN|S-I|TKOF|TAKE-?OFF|ALTERNATE|ALTN)\s+)?(?:MINIMA|MNM|MINIMUMS?)(?:\s+CAT\s+[A-E](?:\s*(?:\/|AND)\s*[A-E])*)?(?:\s*:\s*CAT\s+[A-E](?:\s*(?:\/|AND)\s*[A-E])*)?\s*(?:TO READ|RAISED|INCREASED|CHANGED|AMENDED)?\s*:?\s*(?:\d[\d ()\/]*(?:RVR\s*\d+)?)?/g;

/** Procedure altitudes: `SEGMENT MIN ALT BTN MEKNI AND XOMDI TO READ 4260`, `LAST ALT TO READ 1.3/1200`. */
export const MIN_ALT_RE =
  /\b(?:SEGMENT\s+)?(?:MIN(?:IMUM)?\s+ALT|LAST\s+ALT|TDZE|MSA|MDA)\b[^\n:]{0,60}?\bTO READ:?\s*[\d.\/]+/g;

/** Climb gradients: `MINIMUM CLIMB GRADIENT OF 230 FT/NM TO 1300`, `5.2%`. */
export const CLIMB_RE =
  /\b(?:(?:MINIMUM|MIN)\s+)?(?:CLIMB|CLB)\s+GRADIENT(?:\s+OF)?\s*(?:\d+\s*(?:FT\/NM|%))?(?:\s+TO\s+\d+)?|\b\d{3}\s*FT\/NM\b|\b\d+(?:\.\d+)?\s*%\s+CLIMB\b/g;

/** Departure procedures: SIDs (`OLOKA FIVE DEP`), `DEP PROC`, `ODP`, `DEP RTE`. */
export const DEP_PROC_RE =
  /\b(?:(?:ALL\s+)?SIDS?\b(?:\s+AND\s+DEPARTURE\s+PROCEDURES?)?|(?:ALL\s+)?(?:OBST\s+)?DEP(?:ARTURE)?\s+PROC(?:EDURES?)?|\bODP\b|DEP\s+RTE|[A-Z][A-Z-]+\s+(?:ONE|TWO|THREE|FOUR|FIVE|SIX|SEVEN|EIGHT|NINE)\s+(?:DEP|ARR)\b)/g;

// OCA/OCH only with a value ("NEW YORK OCA" is an oceanic control area).
const MISSED_RE = /\b(?:MISSED\s+APCH|MISSED\s+APPROACH|OC[AH]\s*(?:\(H\))?\s*(?:TO READ|:)?\s*\d)/;
const ILS_US_RE =
  /\b(?:ILS|LOC|LOCALIZER|GP|GLIDE\s*PATH|GS|GLIDESLOPE)\b(?:\s+(?:GP|GS|DME))?(?:\s+(?:RWY|RUNWAY)\s+\d{2}[LCR]?(?:\s+AND\s+(?:RWY\s+)?\d{2}[LCR]?)?)?\s+(?:U\/S|UNSERVICEABLE|OUT OF SERVICE|NOT AVBL)/;
const RVR_US_RE = /\bRVR\b[^.]{0,30}\b(?:U\/S|UNSERVICEABLE|NOT AVBL)/;

function test(re: RegExp, s: string): boolean {
  return new RegExp(re.source, re.flags.replace("g", "")).test(s);
}

/**
 * Why a NOTAM belongs under "Departure / Approach" (empty = it doesn't).
 * A crane/obstacle NOTAM only qualifies when it states a procedure, minima or gradient effect.
 */
export function depApchReasons(text: string): DepApchReason[] {
  if (!text) return [];
  const up = text.toUpperCase();
  const e = eField(up);
  const reasons = new Set<DepApchReason>();
  const q = qcodeOf(up);
  const subj = q ? q.slice(1, 3) : "";
  const cond = q ? q.slice(3, 5) : "";
  const unmonitoredOnly = /UNMONITORED|OPR\s+\d+\s*PCT\s+PWR/.test(e) && !UNSERVICEABLE.test(e);

  if (PROC_SUBJECTS.has(subj)) reasons.add("qcode-procedure");
  if (ILS_SUBJECTS.has(subj) && !unmonitoredOnly) reasons.add("qcode-ils");
  if (NAVAID_SUBJECTS.has(subj) && (cond === "AS" || UNSERVICEABLE.test(e)) && !unmonitoredOnly) {
    const a = firstA(up);
    // Navaid U/S filed at an aerodrome (not FIR-wide) → its approaches are affected.
    if (a && !FIR_IDENT.test(a)) reasons.add("qcode-navaid");
  }
  if (test(MINIMA_RE, e) && /\b(MINIMA|MNM|MINIMUMS?)\b/.test(e)) reasons.add("minima");
  if (test(CLIMB_RE, e)) reasons.add("climb-gradient");
  if (test(DEP_PROC_RE, e)) reasons.add("departure-procedure");
  if (test(APCH_PROC_RE, e) || MISSED_RE.test(e)) reasons.add("approach-procedure");
  if (ILS_US_RE.test(e)) reasons.add("ils-us");
  if (RVR_US_RE.test(e)) reasons.add("rvr-us");
  return Array.from(reasons);
}

export function isDepApch(text: string): boolean {
  return depApchReasons(text).length > 0;
}

/** Phrases to highlight: procedure names, minima lines, climb gradients, departure procedures. */
export function depApchSpans(text: string): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const re of [APCH_PROC_RE, MINIMA_RE, CLIMB_RE, DEP_PROC_RE, MIN_ALT_RE]) {
    const r = new RegExp(re.source, "gi");
    let m: RegExpExecArray | null;
    while ((m = r.exec(text)) !== null) {
      if (!m[0].trim()) {
        r.lastIndex++;
        continue;
      }
      // MINIMA_RE can match a bare qualifier; require the keyword.
      if (re === MINIMA_RE && !/MINIMA|MNM|MINIMUM/i.test(m[0])) continue;
      const raw = m[0].replace(/\s+$/, "");
      spans.push({ start: m.index, end: m.index + raw.length });
    }
  }
  spans.sort((a, b) => a.start - b.start || b.end - a.end);
  const out: { start: number; end: number }[] = [];
  for (const s of spans) {
    const last = out[out.length - 1];
    if (last && s.start <= last.end) last.end = Math.max(last.end, s.end);
    else out.push({ ...s });
  }
  return out;
}
