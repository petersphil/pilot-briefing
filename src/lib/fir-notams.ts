/**
 * Canadian FIR (FIC) NOTAMs from Nav Canada CFPS: one `alpha=notam&site=<FIR>` query per FIR.
 * Only FIR-level items (A) = the FIR) are shown; aerodrome NOTAMs stay with their airport.
 * CZHQ (national) is intentionally not included. CZQO (Gander Oceanic) is not a valid CFPS site.
 */
import { nativeAwareFetch } from "./http";
import { normalizeNavCanadaItems } from "./notams";
import { isDepApch } from "./dep-apch";
import type { FirBriefing, FirGroup, FirNotamItem, NotamItem } from "./types";

export const CANADIAN_FIRS: { id: string; name: string }[] = [
  { id: "CZVR", name: "Vancouver FIR" },
  { id: "CZEG", name: "Edmonton FIR" },
  { id: "CZWG", name: "Winnipeg FIR" },
  { id: "CZYZ", name: "Toronto FIR" },
  { id: "CZUL", name: "Montreal FIR" },
  { id: "CZQM", name: "Moncton FIR" },
  { id: "CZQX", name: "Gander FIR" },
];
const FIR_IDS = new Set(CANADIAN_FIRS.map((f) => f.id));

export function isFirIdent(id: string): boolean {
  return FIR_IDS.has(id.toUpperCase());
}

/** Default view: within this many NM of a briefed airport (plus the NOTAM's own radius). */
export const FIR_NEARBY_NM = 25;
/** Q-line radius at/above this is treated as area-wide and always shown. */
export const FIR_AREA_WIDE_NM = 100;

export const FIR_GROUP_ORDER: FirGroup[] = ["dep_apch", "airspace", "navaids", "obstacles", "other"];
export const FIR_GROUP_LABELS: Record<FirGroup, string> = {
  dep_apch: "DEPARTURE / APPROACH",
  airspace: "AIRSPACE / RESTRICTIONS",
  navaids: "NAVAIDS / COMMS / GNSS",
  obstacles: "OBSTACLES",
  other: "OTHER",
};

export interface QLine {
  fir: string;
  qcode: string; // e.g. QOBCE
  lowerFl: number;
  upperFl: number;
  lat: number | null;
  lon: number | null;
  radiusNm: number | null;
}

/** `Q) CZEG/QOLAS/IV/M/E/000/030/5617N12102W002` */
export function parseQLine(text: string): QLine | null {
  const m =
    /Q\)\s*([A-Z]{4})\/(Q[A-Z]{4})\/[A-Z]*\/[A-Z]*\/[A-Z]*\/(\d{3})\/(\d{3})\/(?:(\d{2})(\d{2})([NS])(\d{3})(\d{2})([EW])(\d{3}))?/.exec(
      text
    );
  if (!m) return null;
  let lat: number | null = null;
  let lon: number | null = null;
  let radiusNm: number | null = null;
  if (m[5]) {
    lat = (Number(m[5]) + Number(m[6]) / 60) * (m[7] === "S" ? -1 : 1);
    lon = (Number(m[8]) + Number(m[9]) / 60) * (m[10] === "W" ? -1 : 1);
    radiusNm = Number(m[11]);
  }
  return { fir: m[1], qcode: m[2], lowerFl: Number(m[3]), upperFl: Number(m[4]), lat, lon, radiusNm };
}

/** `(A8107/26 NOTAMR A8074/26` → number, kind, replaced/cancelled number. */
export function parseNotamNumber(
  text: string
): { number: string; kind: "N" | "R" | "C"; ref: string | null } | null {
  const m = /\(?\s*([A-Z]\d{3,4}\/\d{2})\s+NOTAM([NRC])(?:\s+([A-Z]\d{3,4}\/\d{2}))?/.exec(text);
  if (!m) return null;
  return { number: m[1], kind: m[2] as "N" | "R" | "C", ref: m[3] || null };
}

/** A) field locations, e.g. `A) CZEG` or `A) CZVR CZEG`. */
export function aLocations(text: string): string[] {
  const m = /\bA\)\s*((?:[A-Z]{4}\s*)+?)(?=\s*B\)|\n|$)/.exec(text);
  return m ? m[1].trim().split(/\s+/) : [];
}

/** ICAO Q-code subject (2nd–3rd letters) → display group. */
export function firGroupForQcode(qcode: string | null | undefined): FirGroup {
  if (!qcode || qcode.length < 3) return "other";
  const subj = qcode.slice(1, 3);
  if (subj === "OB" || subj === "OL") return "obstacles";
  const first = subj[0];
  if ("ARWPS".includes(first)) return "airspace";
  if ("NICG".includes(first)) return "navaids";
  return "other";
}

export function distanceNm(aLat: number, aLon: number, bLat: number, bLon: number): number {
  const toRad = (d: number) => (d * Math.PI) / 180;
  const dLat = toRad(bLat - aLat);
  const dLon = toRad(bLon - aLon);
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLon / 2) ** 2;
  return 2 * 3440.065 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Within FIR_NEARBY_NM (+ own radius) of any briefed airport, area-wide, or unplaceable. */
export function isNearby(q: QLine | null, airports: { lat: number; lon: number }[]): boolean {
  if (!q || q.lat == null || q.lon == null) return true;
  const r = q.radiusNm ?? 0;
  if (r >= FIR_AREA_WIDE_NM) return true;
  return airports.some((a) => distanceNm(q.lat!, q.lon!, a.lat, a.lon) <= r + FIR_NEARBY_NM);
}

/** Drop NOTAMC cancellations (and what they cancel) and anything superseded by a NOTAMR. */
export function dedupeByNumber<T extends { text: string }>(items: T[]): T[] {
  const superseded = new Set<string>();
  const seen = new Set<string>();
  for (const n of items) {
    const p = parseNotamNumber(n.text);
    if (p?.ref) superseded.add(p.ref);
  }
  const out: T[] = [];
  for (const n of items) {
    const p = parseNotamNumber(n.text);
    if (p) {
      if (p.kind === "C" || superseded.has(p.number) || seen.has(p.number)) continue;
      seen.add(p.number);
    }
    out.push(n);
  }
  return out;
}

/**
 * Build one FIR section from the raw CFPS list for that FIR.
 * `exclude`: NOTAM numbers already shown elsewhere (other FIRs) — skipped.
 */
export function buildFirSection(
  fir: string,
  raw: NotamItem[],
  airports: { icao: string; lat: number; lon: number }[],
  exclude: Set<string> = new Set()
): FirBriefing {
  const meta = CANADIAN_FIRS.find((f) => f.id === fir);
  const briefed = new Set(airports.map((a) => a.icao));
  const contains = new Set<string>();
  const firLevel: NotamItem[] = [];
  for (const n of raw) {
    const locs = aLocations(n.text);
    // CFPS FIR queries also return neighbouring aerodromes: trust the Q-line FIR, not A).
    if (locs.length && briefed.has(locs[0]) && parseQLine(n.text)?.fir === fir) contains.add(locs[0]);
    if (locs[0] === fir) firLevel.push(n);
  }
  const items: FirNotamItem[] = [];
  for (const n of dedupeByNumber(firLevel)) {
    const num = parseNotamNumber(n.text)?.number ?? null;
    if (num && exclude.has(num)) continue;
    const q = parseQLine(n.text);
    items.push({
      ...n,
      icao: fir,
      number: num,
      firGroup: isDepApch(n.text) ? "dep_apch" : firGroupForQcode(q?.qcode),
      nearby: isNearby(q, airports),
    });
  }
  return {
    fir,
    name: meta?.name ?? fir,
    containsAirports: Array.from(contains).sort(),
    items,
  };
}

async function fetchFirRaw(fir: string, timeoutMs: number): Promise<NotamItem[]> {
  const url = new URL("https://plan.navcanada.ca/weather/api/alpha/");
  url.searchParams.set("site", fir);
  url.searchParams.set("alpha", "notam");
  url.searchParams.set("notam_choice", "default");
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await nativeAwareFetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0",
        Referer: "https://plan.navcanada.ca/wxrecall/",
      },
      cache: "no-store",
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return normalizeNavCanadaItems(fir, await res.json());
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * All Canadian FIRs in parallel (partial results if one fails). FIRs containing briefed airports
 * first (W→E), then the rest W→E. `airportFirs`: FIR ident from each airport NOTAM's Q-line.
 */
export async function fetchFirBriefings(
  airports: { icao: string; lat: number; lon: number }[],
  timeoutMs = 12000
): Promise<FirBriefing[]> {
  const raws = await Promise.all(
    CANADIAN_FIRS.map(async (f) => {
      try {
        return { fir: f.id, raw: await fetchFirRaw(f.id, timeoutMs), error: undefined as string | undefined };
      } catch (e) {
        const msg = (e as Error)?.name === "AbortError" ? "timed out" : (e as Error).message;
        return { fir: f.id, raw: [] as NotamItem[], error: msg };
      }
    })
  );
  const used = new Set<string>();
  return raws.map(({ fir, raw, error }) => {
    const s = buildFirSection(fir, raw, airports, used);
    for (const n of s.items) if (n.number) used.add(n.number);
    if (error) s.error = error;
    return s;
  });
}

/**
 * Merge airport→FIR info from airport NOTAM Q-lines, then order: FIRs containing briefed
 * airports first, the rest after (both W→E as in CANADIAN_FIRS).
 */
export function orderFirSections(
  sections: FirBriefing[],
  airportNotams: { icao: string; notams: { text: string }[] }[]
): FirBriefing[] {
  const byFir = new Map<string, Set<string>>();
  for (const a of airportNotams) {
    // The airport's own NOTAMs (A) = airport) carry its FIR in the Q-line.
    for (const n of a.notams) {
      if (aLocations(n.text)[0] !== a.icao) continue;
      const q = parseQLine(n.text);
      if (q && isFirIdent(q.fir)) {
        if (!byFir.has(q.fir)) byFir.set(q.fir, new Set());
        byFir.get(q.fir)!.add(a.icao);
        break;
      }
    }
  }
  const merged = sections.map((s) => ({
    ...s,
    containsAirports: Array.from(new Set(s.containsAirports.concat(Array.from(byFir.get(s.fir) ?? [])))).sort(),
  }));
  return [...merged.filter((s) => s.containsAirports.length), ...merged.filter((s) => !s.containsAirports.length)];
}

/** Airport list minus FIR-level items (they live in the FIR section when that FIR loaded). */
export function withoutFirLevel<T extends { text: string }>(list: T[], loadedFirs: Set<string>): T[] {
  return list.filter((n) => {
    const a = aLocations(n.text)[0];
    return !(a && loadedFirs.has(a));
  });
}
