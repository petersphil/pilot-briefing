import { resolveLeg, resolveList, sortWestToEast } from "./airports";
import { isRouteLeg, sortByRoute } from "./route-order";
import { categoryFromMetar } from "./flightCategory";
import { groupNotams, fetchNotams, isCanadianAirport, type NotamFetchOptions } from "./notams";
import { fetchFirBriefings, orderFirSections, withoutFirLevel } from "./fir-notams";
import { buildTafSnapshots, horizonTimes } from "./taf";
import { ensureTafFcsts } from "./taf-parse";
import type { BriefingRequest, BriefingResponse, AirportBriefing, FirBriefing } from "./types";
import { COVERAGE_NOTE, fetchMetars, fetchTafs } from "./weather";

export type BriefingOptions = NotamFetchOptions;

export async function buildBriefing(
  req: BriefingRequest,
  options: BriefingOptions = {}
): Promise<BriefingResponse> {
  const warnings: string[] = [];
  const { airports: resolved, errors } = req.airports?.length
    ? resolveList(req.airports)
    : resolveLeg(req.departure || "", req.destination || "", req.alternates || [], req.enroute || []);
  warnings.push(...errors);

  if (!resolved.length) {
    return {
      label: req.label,
      generatedAt: new Date().toISOString(),
      departureUtc: req.departureUtc,
      enrouteMinutes: req.enrouteMinutes,
      airports: [],
      sortedWestToEast: [],
      horizons: horizonTimes(new Date(req.departureUtc)),
      notamSource: "none",
      warnings,
      coverageNote: COVERAGE_NOTE,
    };
  }

  const depDate = new Date(req.departureUtc);
  if (Number.isNaN(depDate.getTime())) {
    throw new Error("Invalid departureUtc — use ISO-8601 UTC (e.g. 2026-09-18T15:00:00Z)");
  }

  const icaos = resolved.map((a) => a.icao);
  const [metars, tafs, notamResult, firRaw] = await Promise.all([
    fetchMetars(icaos).catch((e: Error) => {
      warnings.push(`METAR fetch failed: ${e.message}`);
      return new Map();
    }),
    fetchTafs(icaos).catch((e: Error) => {
      warnings.push(`TAF fetch failed: ${e.message}`);
      return new Map();
    }),
    fetchNotams(icaos, options).catch((e: Error) => {
      warnings.push(`NOTAM fetch failed: ${e.message}`);
      return { items: new Map<string, never[]>(), source: "none", warnings: [] as string[] };
    }),
    // All Canadian FIRs, in parallel; partial results if one fails.
    // Skipped when no Canadian airport is briefed (US / Mexico regions): FIRs are Canada-only.
    (resolved.some((a) => isCanadianAirport(a.icao)) ? fetchFirBriefings(resolved) : Promise.resolve([] as FirBriefing[])).catch((e: Error) => {
      warnings.push(`FIR NOTAM fetch failed: ${e.message}`);
      return [];
    }),
  ]);
  warnings.push(...notamResult.warnings);
  const loadedFirs = new Set(firRaw.filter((f) => !f.error).map((f) => f.fir));
  const failedFirs = firRaw.filter((f) => f.error).map((f) => `${f.fir} (${f.error})`);
  if (failedFirs.length) warnings.push(`FIR NOTAMs unavailable: ${failedFirs.join(", ")}`);

  // Roster/route legs follow the route (dep, en-route, dest, alternates); region lists stay west→east.
  const sorted = isRouteLeg(resolved) ? sortByRoute(resolved) : sortWestToEast(resolved);
  const briefings: AirportBriefing[] = sorted.map((airport) => {
    const metar = metars.get(airport.icao) || null;
    const tafRaw = tafs.get(airport.icao) || null;
    // Fill fcsts from raw TAF when AWC structured periods missing (Android tgftp/CFPS)
    const taf = ensureTafFcsts(tafRaw);
    // Keep every NOTAM: the brief shows the grouped headings (groupNotams skips crane/birds/
    // wildlife; OTHER isn't a brief heading); "Show all NOTAMs" lists the rest.
    // FIR-level items (A) = FIR) move to the FIR section when that FIR loaded.
    const notams = withoutFirLevel(notamResult.items.get(airport.icao) || [], loadedFirs);
    const errs: string[] = [];
    if (!metar) errs.push("No METAR");
    if (!taf) errs.push("No TAF");
    return {
      airport,
      metar,
      taf,
      flightCategory: categoryFromMetar(metar),
      tafSnapshots: buildTafSnapshots(taf, depDate),
      notams,
      notamsByGroup: groupNotams(notams),
      errors: errs,
    };
  });

  return {
    label: req.label,
    generatedAt: new Date().toISOString(),
    departureUtc: depDate.toISOString(),
    enrouteMinutes: req.enrouteMinutes,
    airports: briefings,
    sortedWestToEast: sorted.map((a) => a.icao),
    horizons: horizonTimes(depDate),
    notamSource: notamResult.source,
    warnings,
    coverageNote: COVERAGE_NOTE,
    firs: orderFirSections(
      firRaw,
      resolved.map((a) => ({ icao: a.icao, notams: notamResult.items.get(a.icao) || [] }))
    ),
  };
}
