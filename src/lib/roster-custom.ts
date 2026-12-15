/**
 * Custom en-route / alternate airports for roster leg briefings.
 *
 * The auto-picked airports (roster-brief.ts) stay the baseline; a customisation is only a small
 * delta (airports added, auto airports hidden) so it keeps working if the auto picks change.
 * Scope: a city pair (every current and future leg DEP→ARR) or one leg (flight number + date + pair).
 * A leg entry replaces the city-pair entry for that leg. Browser localStorage only; never sent anywhere.
 */
import { resolveCode } from "./airports";
import type { LegAirports } from "./roster-brief";
import type { RosterLeg } from "./roster-ics";

export const CUSTOM_KEY = "pilot-briefing.custom-airports.v1";
export const MAX_PER_LIST = 12;

export type ListName = "alternates" | "enroute";

export interface ListDelta {
  add: string[];
  remove: string[];
}
export interface Delta {
  alternates: ListDelta;
  enroute: ListDelta;
}
export interface CustomStore {
  v: 1;
  /** key: "CYYZ>MMUN" */
  pairs: Record<string, Delta>;
  /** key: "FLIGHT|2027-01-14|CYYZ>MMUN" */
  legs: Record<string, Delta>;
}

/** What a leg briefing needs to know to edit its airports; no crew data. */
export interface LegCustomRef {
  legKey: string;
  pairKey: string;
  /** Auto-picked airports for this leg (before customisation). */
  autoAlternates: string[];
  autoEnroute: string[];
  departure: string;
  destination: string;
}

export const emptyDelta = (): Delta => ({ alternates: { add: [], remove: [] }, enroute: { add: [], remove: [] } });
export const emptyStore = (): CustomStore => ({ v: 1, pairs: {}, legs: {} });

export function pairKeyOf(leg: Pick<RosterLeg, "depIcao" | "arrIcao" | "depIata" | "arrIata">): string {
  return `${leg.depIcao || leg.depIata}>${leg.arrIcao || leg.arrIata}`.toUpperCase();
}
export function legKeyOf(leg: Pick<RosterLeg, "depIcao" | "arrIcao" | "depIata" | "arrIata" | "depUtc" | "flightNo">): string {
  return `${(leg.flightNo || "-").toUpperCase()}|${leg.depUtc.slice(0, 10)}|${pairKeyOf(leg)}`;
}

export function isDeltaEmpty(d: Delta | undefined): boolean {
  return !d || (!d.alternates.add.length && !d.alternates.remove.length && !d.enroute.add.length && !d.enroute.remove.length);
}
export function deltaSize(d: Delta | undefined): number {
  return d ? d.alternates.add.length + d.alternates.remove.length + d.enroute.add.length + d.enroute.remove.length : 0;
}

/** Which entry applies to a leg: the leg's own entry if it has one, else the city pair's. */
export function activeEntry(store: CustomStore, legKey: string, pairKey: string): { scope: "leg" | "pair" | "auto"; delta: Delta } {
  if (store.legs[legKey]) return { scope: "leg", delta: store.legs[legKey] };
  if (store.pairs[pairKey]) return { scope: "pair", delta: store.pairs[pairKey] };
  return { scope: "auto", delta: emptyDelta() };
}

const uniq = (xs: string[]) => Array.from(new Set(xs));

/** Auto picks + a delta → the airports to brief. Alternates win over en-route for the same airport. */
export function applyDelta(
  auto: { alternates: string[]; enroute: string[] },
  delta: Delta,
  fixed: string[] = []
): { alternates: string[]; enroute: string[] } {
  const fx = new Set(fixed.map((c) => c.toUpperCase()));
  const alternates = uniq([
    ...auto.alternates.filter((c) => !delta.alternates.remove.includes(c)),
    ...delta.alternates.add,
  ]).filter((c) => !fx.has(c));
  const alt = new Set(alternates);
  const enroute = uniq([
    ...auto.enroute.filter((c) => !delta.enroute.remove.includes(c)),
    ...delta.enroute.add,
  ]).filter((c) => !fx.has(c) && !alt.has(c));
  return { alternates, enroute };
}

/** Full leg airports with the customisation that applies to this leg. */
export function customizedLegAirports(auto: LegAirports, store: CustomStore, legKey: string, pairKey: string): LegAirports {
  const { delta } = activeEntry(store, legKey, pairKey);
  const m = applyDelta(auto, delta, [auto.departure, auto.destination]);
  return { ...auto, alternates: m.alternates, enroute: m.enroute };
}

export type AddResult = { ok: true; icao: string; delta: Delta } | { ok: false; error: string };

/** Resolve an ICAO/IATA code against the airport database only (unknown 4-letter codes are rejected). */
export function resolveKnownAirport(input: string): { icao: string; name: string } | null {
  const raw = input.trim().toUpperCase();
  if (!/^[A-Z0-9]{3,4}$/.test(raw)) return null;
  const a = resolveCode(raw);
  if (!a || a.type === "unknown") return null;
  return { icao: a.icao.toUpperCase(), name: a.name };
}

export function addAirport(
  delta: Delta,
  list: ListName,
  input: string,
  ctx: { autoAlternates: string[]; autoEnroute: string[]; departure: string; destination: string }
): AddResult {
  const code = input.trim().toUpperCase();
  if (!code) return { ok: false, error: "Enter an ICAO or IATA code." };
  const found = resolveKnownAirport(code);
  if (!found) return { ok: false, error: `"${code}" is not in the airport database.` };
  const icao = found.icao;
  if (icao === ctx.departure.toUpperCase()) return { ok: false, error: `${icao} is the departure airport.` };
  if (icao === ctx.destination.toUpperCase()) return { ok: false, error: `${icao} is the destination airport.` };
  const cur = applyDelta({ alternates: ctx.autoAlternates, enroute: ctx.autoEnroute }, delta, [ctx.departure, ctx.destination]);
  if (cur[list].includes(icao)) return { ok: false, error: `${icao} is already in the ${list === "alternates" ? "alternates" : "en-route"} list.` };
  if (list === "enroute" && cur.alternates.includes(icao)) return { ok: false, error: `${icao} is already an alternate.` };
  if (cur[list].length >= MAX_PER_LIST) return { ok: false, error: `At most ${MAX_PER_LIST} airports per list.` };
  const next = structuredCloneDelta(delta);
  // An alternate that is also an en-route airport is shown only as an alternate (see applyDelta).
  const lst = next[list];
  const auto = list === "alternates" ? ctx.autoAlternates : ctx.autoEnroute;
  if (lst.remove.includes(icao)) lst.remove = lst.remove.filter((c) => c !== icao);
  else if (!auto.includes(icao) && !lst.add.includes(icao)) lst.add.push(icao);
  return { ok: true, icao, delta: next };
}

export function removeAirport(delta: Delta, list: ListName, icao: string, autoList: string[]): Delta {
  const next = structuredCloneDelta(delta);
  const lst = next[list];
  const c = icao.toUpperCase();
  if (lst.add.includes(c)) lst.add = lst.add.filter((x) => x !== c);
  else if (autoList.includes(c) && !lst.remove.includes(c)) lst.remove.push(c);
  return next;
}

/** Bring one hidden auto airport back. */
export function restoreAirport(delta: Delta, list: ListName, icao: string): Delta {
  const next = structuredCloneDelta(delta);
  next[list].remove = next[list].remove.filter((x) => x !== icao.toUpperCase());
  return next;
}

export function structuredCloneDelta(d: Delta): Delta {
  return {
    alternates: { add: [...d.alternates.add], remove: [...d.alternates.remove] },
    enroute: { add: [...d.enroute.add], remove: [...d.enroute.remove] },
  };
}

/** Save an edited delta under the chosen scope. Leg scope always keeps an entry (even empty = "this leg only, defaults"). */
export function setDelta(store: CustomStore, scope: "leg" | "pair", legKey: string, pairKey: string, delta: Delta): CustomStore {
  const next: CustomStore = { v: 1, pairs: { ...store.pairs }, legs: { ...store.legs } };
  if (scope === "leg") next.legs[legKey] = delta;
  else if (isDeltaEmpty(delta)) delete next.pairs[pairKey];
  else next.pairs[pairKey] = delta;
  return next;
}

/** Switch the "apply to all legs DEP→ARR" toggle. Off: this leg gets its own copy of what applies now. On: drop the leg's own entry. */
export function setApplyToPair(store: CustomStore, applyToPair: boolean, legKey: string, pairKey: string): CustomStore {
  const next: CustomStore = { v: 1, pairs: { ...store.pairs }, legs: { ...store.legs } };
  if (applyToPair) delete next.legs[legKey];
  else if (!next.legs[legKey]) next.legs[legKey] = structuredCloneDelta(next.pairs[pairKey] || emptyDelta());
  return next;
}

/** Restore defaults for the scope being edited. */
export function restoreDefaults(store: CustomStore, scope: "leg" | "pair", legKey: string, pairKey: string): CustomStore {
  return setDelta(store, scope, legKey, pairKey, emptyDelta());
}

/** Drop leg-only entries whose flight date is more than 2 days past; city-pair entries stay. */
export function pruneStore(store: CustomStore, nowMs: number): CustomStore {
  const legs: Record<string, Delta> = {};
  for (const [k, v] of Object.entries(store.legs)) {
    const t = Date.parse(k.split("|")[1] + "T00:00:00Z");
    if (Number.isNaN(t) || nowMs - t < 3 * 86400000) legs[k] = v;
  }
  return { v: 1, pairs: store.pairs, legs };
}

function cleanList(x: unknown): string[] {
  return Array.isArray(x) ? x.filter((c): c is string => typeof c === "string" && /^[A-Z0-9]{3,4}$/.test(c)).slice(0, 40) : [];
}
function cleanDelta(x: unknown): Delta {
  const o = (x || {}) as Partial<Record<ListName, Partial<ListDelta>>>;
  return {
    alternates: { add: cleanList(o.alternates?.add), remove: cleanList(o.alternates?.remove) },
    enroute: { add: cleanList(o.enroute?.add), remove: cleanList(o.enroute?.remove) },
  };
}
export function parseStore(raw: string | null): CustomStore {
  if (!raw) return emptyStore();
  try {
    const j = JSON.parse(raw) as { pairs?: Record<string, unknown>; legs?: Record<string, unknown> };
    const s = emptyStore();
    for (const [k, v] of Object.entries(j.pairs || {})) s.pairs[k] = cleanDelta(v);
    for (const [k, v] of Object.entries(j.legs || {})) s.legs[k] = cleanDelta(v);
    return s;
  } catch {
    return emptyStore();
  }
}

export function loadCustom(): CustomStore {
  if (typeof window === "undefined") return emptyStore();
  try {
    return pruneStore(parseStore(window.localStorage.getItem(CUSTOM_KEY)), Date.now());
  } catch {
    return emptyStore();
  }
}
export function saveCustom(s: CustomStore): void {
  try {
    if (!Object.keys(s.pairs).length && !Object.keys(s.legs).length) window.localStorage.removeItem(CUSTOM_KEY);
    else window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked */
  }
}
export function clearCustom(): void {
  try {
    window.localStorage.removeItem(CUSTOM_KEY);
  } catch {
    /* ignore */
  }
}
