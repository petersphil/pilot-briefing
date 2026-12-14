/**
 * Which airports a roster leg's briefing covers: departure, destination, destination alternates
 * and en-route airports near the great-circle route. Only ICAO codes leave this module.
 */
import { getAllAirports, lookupIcao } from "./airports";
import { REGIONS } from "./regions";
import type { Airport } from "./types";
import type { RosterLeg } from "./roster-ics";

const R_NM = 3440.065;
const rad = (d: number) => (d * Math.PI) / 180;

export function distanceNm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const dLat = rad(b.lat - a.lat);
  const dLon = rad(b.lon - a.lon);
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLon / 2) ** 2;
  return 2 * R_NM * Math.asin(Math.min(1, Math.sqrt(h)));
}

function bearing(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const y = Math.sin(rad(b.lon - a.lon)) * Math.cos(rad(b.lat));
  const x = Math.cos(rad(a.lat)) * Math.sin(rad(b.lat)) - Math.sin(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.cos(rad(b.lon - a.lon));
  return Math.atan2(y, x);
}

/** Cross-track and along-track distance (NM) of p from the great circle a→b. */
export function trackDistances(a: Airport, b: Airport, p: { lat: number; lon: number }) {
  const d13 = distanceNm(a, p) / R_NM;
  const t13 = bearing(a, p);
  const t12 = bearing(a, b);
  const xt = Math.asin(Math.sin(d13) * Math.sin(t13 - t12));
  const at = Math.acos(Math.max(-1, Math.min(1, Math.cos(d13) / Math.cos(xt))));
  const sign = Math.cos(t13 - t12) < 0 ? -1 : 1;
  return { xtNm: Math.abs(xt * R_NM), atNm: sign * at * R_NM };
}

/** Known alternates for common destinations (others: nearest suitable airports). */
const ALTERNATES: Record<string, string[]> = {
  MMUN: ["MMMD", "MMCZ"],
  MDPC: ["MDLR", "MDSD"],
  MDPP: ["MDST", "MDSD"],
  MKJP: ["MKJS", "MWCR"],
  MKJS: ["MKJP", "MWCR"],
  MMPR: ["MMGL", "MMMZ"],
  MMSD: ["MMLP", "MMMZ"],
};

let candidateCache: Airport[] | null = null;
/** Airports suitable as alternates / en-route points: large airports plus every region airport. */
export function candidateAirports(): Airport[] {
  if (candidateCache) return candidateCache;
  const regionSet = new Set(REGIONS.flatMap((r) => r.airports));
  candidateCache = getAllAirports().filter(
    (a) => (a.type === "large_airport" || regionSet.has(a.icao)) && (a.lat !== 0 || a.lon !== 0)
  );
  return candidateCache;
}

export interface LegAirports {
  departure: string;
  destination: string;
  alternates: string[];
  enroute: string[];
  distanceNm: number | null;
}

export function legAirports(
  leg: Pick<RosterLeg, "depIcao" | "arrIcao" | "depIata" | "arrIata">,
  opts: { maxAlternates?: number; maxEnroute?: number; corridorNm?: number } = {}
): LegAirports {
  const maxAlt = opts.maxAlternates ?? 2;
  const maxEnr = opts.maxEnroute ?? 8;
  const corridor = opts.corridorNm ?? 75;
  const departure = leg.depIcao || leg.depIata;
  const destination = leg.arrIcao || leg.arrIata;
  const dep = leg.depIcao ? lookupIcao(leg.depIcao) : undefined;
  const arr = leg.arrIcao ? lookupIcao(leg.arrIcao) : undefined;
  if (!dep || !arr) return { departure, destination, alternates: [], enroute: [], distanceNm: null };

  const used = new Set([dep.icao, arr.icao]);
  const cands = candidateAirports();

  let alternates = (ALTERNATES[arr.icao] || []).filter((c) => !used.has(c) && lookupIcao(c)).slice(0, maxAlt);
  if (alternates.length < maxAlt) {
    const near = cands
      .filter((a) => !used.has(a.icao) && !alternates.includes(a.icao))
      .map((a) => ({ a, d: distanceNm(arr, a) }))
      .filter((x) => x.d >= 15 && x.d <= 300)
      .sort((x, y) => x.d - y.d)
      .map((x) => x.a.icao);
    alternates = alternates.concat(near.slice(0, maxAlt - alternates.length));
  }
  alternates.forEach((c) => used.add(c));

  const total = distanceNm(dep, arr);
  const onRoute = cands
    .filter((a) => !used.has(a.icao))
    .map((a) => ({ a, ...trackDistances(dep, arr, a) }))
    .filter((x) => x.xtNm <= corridor && x.atNm > 60 && x.atNm < total - 60)
    .sort((x, y) => x.atNm - y.atNm);
  // Spread picks along the route: at least ~1/(max+1) of the distance apart (min 80 NM).
  const spacing = Math.max(80, total / (maxEnr + 1));
  const enroute: string[] = [];
  let lastAt = -Infinity;
  for (const x of onRoute) {
    if (enroute.length >= maxEnr) break;
    if (x.atNm - lastAt < spacing) {
      // Prefer the one closer to the track within the same slot.
      continue;
    }
    enroute.push(x.a.icao);
    lastAt = x.atNm;
  }
  return { departure: dep.icao, destination: arr.icao, alternates, enroute, distanceNm: Math.round(total) };
}
