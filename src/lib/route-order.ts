/**
 * Card order for roster leg briefings: departure, en-route airports in route order (along-track
 * distance from the departure on the great circle DEP→ARR), destination, then every alternate
 * (nearest to the destination first), wherever it lies along the route.
 */
import { distanceNm, trackDistances } from "./roster-brief";
import type { Airport } from "./types";

type Placed = Airport & { role: string };

const hasPos = (a: { lat: number; lon: number }) => a.lat !== 0 || a.lon !== 0;
const byIcao = (a: { icao: string }, b: { icao: string }) => a.icao.localeCompare(b.icao);

/** Order a leg's airports. Falls back to the input order when the departure or destination is missing. */
export function sortByRoute<T extends Placed>(list: T[]): T[] {
  const dep = list.filter((a) => a.role === "departure");
  const dest = list.filter((a) => a.role === "destination");
  const alts = list.filter((a) => a.role === "alternate");
  const enr = list.filter((a) => a.role === "enroute");
  const other = list.filter((a) => !["departure", "destination", "alternate", "enroute"].includes(a.role));
  const d = dep[0];
  const t = dest[0];
  const canProject = !!d && !!t && hasPos(d) && hasPos(t);

  const enrSorted = canProject
    ? enr
        .map((a) => ({ a, at: hasPos(a) ? trackDistances(d, t, a).atNm : Infinity }))
        .sort((x, y) => (x.at === y.at ? byIcao(x.a, y.a) : x.at - y.at))
        .map((x) => x.a)
    : [...enr].sort(byIcao);

  const altSorted = t && hasPos(t)
    ? alts
        .map((a) => ({ a, dist: hasPos(a) ? distanceNm(t, a) : Infinity }))
        .sort((x, y) => (x.dist === y.dist ? byIcao(x.a, y.a) : x.dist - y.dist))
        .map((x) => x.a)
    : [...alts].sort(byIcao);

  return [...dep, ...enrSorted, ...dest, ...altSorted, ...other];
}

/** True when the airport set is a roster/route leg (has a departure and a destination). */
export function isRouteLeg(list: { role: string }[]): boolean {
  return list.some((a) => a.role === "departure") && list.some((a) => a.role === "destination");
}
