import { lookupIcao } from "./airports";
import { SERVER_KEY_SENTINEL, isNativeApp, nativeAwareFetch, proxyBase } from "./http";
import { faaStoreAuthoritative, faaStoreHealthWarning, fetchFaaNotams, type FaaNotamResponse } from "./faa-notams";
import { isDepApch } from "./dep-apch";
import type { NotamGroup, NotamItem } from "./types";

/** Options for client or server callers (avoid raw process.env on client). */
export interface NotamFetchOptions {
  rapidApiKey?: string;
  enableSampleNotams?: boolean;
  /** FAA SWIM NOTAM store URL ("" disables). Defaults to env / DEFAULT_FAA_NOTAM_URL. */
  faaNotamUrl?: string;
}

/** Ordered groups for UI. */
export const NOTAM_GROUP_ORDER: NotamGroup[] = [
  "rwy_closure",
  "dep_apch",
  "runway",
  "taxiway",
  "fuel",
  "ifr_approach",
  "lighting",
];

export const NOTAM_GROUP_LABELS: Record<NotamGroup, string> = {
  rwy_closure: "RUNWAY CLOSURES",
  dep_apch: "DEPARTURE / APPROACH",
  runway: "RUNWAYS",
  taxiway: "TAXIWAYS",
  fuel: "FUEL",
  ifr_approach: "NAV / APPROACH AIDS",
  lighting: "LIGHTING",
  other: "OTHER",
};

/** Exclude crane, birds, wildlife per requirements. */
const EXCLUDE_PATTERNS = [
  /\bcrane\b/i,
  /\bcranes\b/i,
  /\bbird\b/i,
  /\bbirds\b/i,
  /\bwildlife\b/i,
  /\bbird\s*hazard\b/i,
  /\bbird\s*activity\b/i,
];

const RUNWAY_RE =
  /\b(RWY|RUNWAY|RWYS|RUNWAYS)\b.*\b(CLSD|CLOSED|CLOSURE|CONSTRUCTION|WIP|SHORTEN|SHORTENED|LENGTH|RESTRICT|RESTRICTION|NOT\s+AVBL|UNUSABLE|CLOSED\s+TO)\b|\b(CLSD|CLOSED|CONSTRUCTION|WIP|SHORTEN|SHORTENED|RESTRICT|RESTRICTION|NOT\s+AVBL)\b.*\b(RWY|RUNWAY|RWYS)\b/i;

const TAXIWAY_RE = /\b(TWY|TAXIWAY|TAXIWAYS|TWYS)\b/i;

const FUEL_RE = /\b(FUEL|FUELER|FUELLING|FUELING|100LL|JET\s*A|FBO\s*FUEL|NO\s+FUEL)\b/i;

const IFR_RE =
  /\b(ILS|LOC|LDA|SDF|VOR|RNAV|RNP|GPS|APPROACH|APCH|IAP|MISSED\s+APPROACH|PROCEDURE)\b.*\b(U\/S|UNSERVICEABLE|OUT\s+OF\s+SERVICE|NOT\s+AVBL|NA|RESTRICT|LIMIT|CLOSED|CLSD)\b|\b(U\/S|UNSERVICEABLE|NOT\s+AVBL)\b.*\b(ILS|LOC|APPROACH|APCH|RNAV|VOR)\b|\bCAT\s*(II|III|IIIA|IIIB|IIIC)\b/i;

const LIGHTING_RE =
  /\b(ALSF|SSALR|MALSR|MALSF|ODALS|REIL|PAPI|VASI|HIRL|MIRL|LIRL|APPROACH\s+LIGHT|APCH\s+LIGHT|RWY\s+LIGHT|RUNWAY\s+LIGHT|TWY\s+LIGHT|AIRPORT\s+LIGHT|LIGHTING|LGTS|LIGHTS)\b/i;

export function shouldExcludeNotam(text: string): boolean {
  return EXCLUDE_PATTERNS.some((re) => re.test(text));
}

const RSC_RE = /\bRSC\b/i;

/** Runway closure NOTAM: Q-code QMRLC (runway closed), or a closure phrase without a procedure Q-code. */
const RWY_CLOSURE_RE =
  /\b(?:RWY|RUNWAY)S?\s+\d{2}[LCR]?(?:\s*\/\s*\d{2}[LCR]?)?(?:\s*(?:,|AND)\s*\d{2}[LCR]?(?:\s*\/\s*\d{2}[LCR]?)?)*\s+(?:CLSD|CLOSED)\b/i;

export function isRunwayClosure(text: string): boolean {
  const q = /Q\)\s*[A-Z]{4}\/(Q[A-Z]{4})\//.exec(text)?.[1] ?? "";
  if (q.startsWith("QMRLC")) return true;
  if (q.startsWith("QP")) return false; // procedure NOTAM that mentions a closure → Departure / Approach
  return !RSC_RE.test(text) && RWY_CLOSURE_RE.test(text);
}

export function classifyNotam(text: string): NotamGroup {
  // Brief order: runway closures, then Departure / Approach (procedures, minima, climb gradients,
  // ILS U/S, STARs — whatever the cause, e.g. crane), then the rest of Runways (RSC etc.).
  if (isRunwayClosure(text)) return "rwy_closure";
  if (isDepApch(text)) return "dep_apch";
  // Canadian runway surface condition reports belong with runways
  if (RSC_RE.test(text)) return "runway";
  // IFR approach and lighting before runway: bare "RWY nn" must not steal ILS/ALSF NOTAMs
  if (IFR_RE.test(text)) return "ifr_approach";
  if (LIGHTING_RE.test(text)) return "lighting";
  if (RUNWAY_RE.test(text)) return "runway";
  if (TAXIWAY_RE.test(text)) return "taxiway";
  if (FUEL_RE.test(text)) return "fuel";
  return "other";
}

export function groupNotams(items: NotamItem[]): Record<NotamGroup, NotamItem[]> {
  const out: Record<NotamGroup, NotamItem[]> = {
    rwy_closure: [],
    dep_apch: [],
    runway: [],
    taxiway: [],
    fuel: [],
    ifr_approach: [],
    lighting: [],
    other: [],
  };
  for (const n of items) {
    if (n.excluded) continue;
    out[n.group].push(n);
  }
  return out;
}

function toNotamItem(
  icao: string,
  id: string,
  text: string,
  start: string | null,
  end: string | null
): NotamItem {
  const raw = String(text || "").trim();
  // Crane/bird exclusion never applies to procedure/minima NOTAMs ("DUE CRANE: … MINIMA TO READ").
  const excluded = shouldExcludeNotam(raw) && !isDepApch(raw) && !isRunwayClosure(raw);
  return {
    id,
    icao,
    raw,
    text: raw,
    group: classifyNotam(raw),
    start,
    end,
    excluded,
  };
}

/** Airport.country is ISO country (OurAirports); treat as iso_country. */
export function isCanadianAirport(icao: string): boolean {
  const a = lookupIcao(icao);
  if (a?.country) return a.country.toUpperCase() === "CA";
  return /^C[A-Z0-9]{3}$/i.test(icao) && !/^CA\d{2}$/i.test(icao);
}

function parseNavCanadaText(text: unknown): string {
  if (text == null) return "";
  if (typeof text !== "string") return String(text);
  const trimmed = text.trim();
  if (!trimmed.startsWith("{")) return trimmed;
  try {
    const obj = JSON.parse(trimmed) as {
      english?: string | null;
      raw?: string | null;
      french?: string | null;
    };
    return (
      (obj.english && String(obj.english).trim()) ||
      (obj.raw && String(obj.raw).trim()) ||
      (obj.french && String(obj.french).trim()) ||
      trimmed
    );
  } catch {
    return trimmed;
  }
}

export function normalizeNavCanadaItems(icao: string, payload: unknown): NotamItem[] {
  const items: NotamItem[] = [];
  const root = payload as { data?: unknown[] };
  const list = Array.isArray(root?.data) ? root.data : [];

  for (const entry of list) {
    const e = entry as Record<string, unknown>;
    if (e.type && e.type !== "notam") continue;
    const text = parseNavCanadaText(e.text);
    if (!text) continue;
    const id = String(e.pk || e.id || `${icao}-${items.length + 1}`);
    items.push(
      toNotamItem(
        icao,
        id,
        text,
        e.startValidity != null ? String(e.startValidity) : null,
        e.endValidity != null ? String(e.endValidity) : null
      )
    );
  }
  return items;
}

async function fetchNavCanadaNotams(icao: string): Promise<NotamItem[]> {
  const url = new URL("https://plan.navcanada.ca/weather/api/alpha/");
  url.searchParams.set("site", icao.toUpperCase());
  url.searchParams.set("alpha", "notam");
  url.searchParams.set("notam_choice", "default");

  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), 12000) : null;
  let res: Response;
  try {
    res = await nativeAwareFetch(url.toString(), {
      headers: {
        Accept: "application/json",
        "User-Agent": "Mozilla/5.0",
        Referer: "https://plan.navcanada.ca/wxrecall/",
      },
      cache: "no-store",
      signal: ctrl?.signal,
    });
  } finally {
    if (timer) clearTimeout(timer);
  }
  if (!res.ok) {
    throw new Error(`Nav Canada NOTAM HTTP ${res.status} for ${icao}`);
  }
  const data = await res.json();
  return normalizeNavCanadaItems(icao, data);
}

/** Server-only helper: read RapidAPI key from env when options omit it. */
export function rapidApiKeyFromEnv(): string | undefined {
  if (typeof process === "undefined" || !process.env) return undefined;
  return (
    process.env.RAPIDAPI_KEY?.trim() ||
    process.env.SKYLINK_RAPIDAPI_KEY?.trim() ||
    undefined
  );
}

export function enableSampleNotamsFromEnv(): boolean {
  if (typeof process === "undefined" || !process.env) return false;
  return process.env.ENABLE_SAMPLE_NOTAMS === "1";
}

interface SkyLinkNotamEntry {
  raw?: string;
  body?: string;
  notam_id?: string | null;
  notam_id_domestic?: string | null;
  effective?: string | null;
  expiration?: string | null;
  location?: string | null;
}

function normalizeSkyLinkItems(icao: string, payload: unknown): NotamItem[] {
  const items: NotamItem[] = [];
  const root = payload as Record<string, unknown>;
  const list =
    (root?.notams as unknown[]) ||
    (root?.notamList as unknown[]) ||
    (Array.isArray(payload) ? (payload as unknown[]) : []);

  for (const entry of list) {
    if (typeof entry === "string") {
      if (!entry.trim()) continue;
      items.push(toNotamItem(icao, `${icao}-${items.length + 1}`, entry, null, null));
      continue;
    }
    const e = entry as SkyLinkNotamEntry;
    const text = (e.body && String(e.body).trim()) || (e.raw && String(e.raw).trim()) || "";
    if (!text) continue;
    const id = String(
      e.notam_id || e.notam_id_domestic || `${icao}-${items.length + 1}`
    );
    items.push(
      toNotamItem(
        icao,
        id,
        text,
        e.effective != null ? String(e.effective) : null,
        e.expiration != null ? String(e.expiration) : null
      )
    );
  }
  return items;
}

class NoNotamSourceError extends Error {
  constructor(icao: string) {
    super(`no NOTAM source for ${icao}`);
  }
}

async function fetchSkyLinkNotams(icao: string, apiKey: string): Promise<NotamItem[]> {
  const url = `https://skylink-api.p.rapidapi.com/v3/notams/${encodeURIComponent(
    icao.toUpperCase()
  )}`;
  const res = await nativeAwareFetch(url, {
    headers: {
      Accept: "application/json",
      "x-rapidapi-key": apiKey,
      "x-rapidapi-host": "skylink-api.p.rapidapi.com",
    },
    cache: "no-store",
  });
  if (res.status === 204) return [];
  if (res.status === 503 && proxyBase() && apiKey === SERVER_KEY_SENTINEL) {
    // No SkyLink key on the server: backup is simply off.
    throw new NoNotamSourceError(icao);
  }
  if (!res.ok) {
    throw new Error(`SkyLink NOTAM HTTP ${res.status} for ${icao}`);
  }
  const data = await res.json();
  return normalizeSkyLinkItems(icao, data);
}

/** Sample NOTAMs for UI/dev when enableSampleNotams */
function sampleNotams(icao: string): NotamItem[] {
  const samples = [
    `${icao} RWY 16/34 CLSD DUE TO CONSTRUCTION 1200-2200 DAILY`,
    `${icao} TWY A BETWEEN A1 AND A3 CLSD`,
    `${icao} FUEL 100LL NOT AVBL`,
    `${icao} ILS RWY 28 U/S`,
    `${icao} ALSF-2 RWY 10 OUT OF SERVICE`,
    `${icao} CRANE 1NM NE OF ARPT 250FT AGL`,
    `${icao} BIRD ACTIVITY IN VICINITY`,
  ];
  return samples.map((raw, i) => {
    const excluded = shouldExcludeNotam(raw);
    return {
      id: `SAMPLE-${icao}-${i}`,
      icao,
      raw,
      text: raw,
      group: classifyNotam(raw),
      start: null,
      end: null,
      excluded,
    };
  });
}

/**
 * Keep every NOTAM; `excluded` (crane / birds / wildlife) items are left out of the grouped
 * brief by groupNotams() but stay in `notams` for the "Show all NOTAMs" list.
 */
function keepPrimary(list: NotamItem[]): NotamItem[] {
  return list;
}

export async function fetchNotams(
  icaos: string[],
  options: NotamFetchOptions = {}
): Promise<{ items: Map<string, NotamItem[]>; source: string; warnings: string[] }> {
  const items = new Map<string, NotamItem[]>();
  const warnings: string[] = [];
  const useSamples =
    options.enableSampleNotams ?? enableSampleNotamsFromEnv();
  const rapidKey =
    (options.rapidApiKey && options.rapidApiKey.trim()) ||
    // Only fall back to env on server; client must pass key via options
    (typeof window === "undefined" ? rapidApiKeyFromEnv() : undefined) ||
    // Web static build: proxy.php holds the SkyLink key server-side
    (typeof window !== "undefined" && proxyBase() && !isNativeApp() ? SERVER_KEY_SENTINEL : undefined);
  const unique = Array.from(new Set(icaos.map((c) => c.toUpperCase())));

  const caIcaos = unique.filter(isCanadianAirport);
  const otherIcaos = unique.filter((c) => !isCanadianAirport(c));

  const sourcesUsed = new Set<string>();

  if (useSamples && !rapidKey && otherIcaos.length && !caIcaos.length) {
    for (const icao of unique) items.set(icao, keepPrimary(sampleNotams(icao)));
    warnings.push("Showing SAMPLE NOTAMs (enableSampleNotams). Not live data.");
    return { items, source: "sample", warnings };
  }

  // FAA SWIM (FNS) store for non-Canadian airports; SkyLink is the fallback.
  let faa: FaaNotamResponse | null = null;
  if (otherIcaos.length) {
    try {
      faa = await fetchFaaNotams(otherIcaos, options.faaNotamUrl);
    } catch (e) {
      faa = null;
      if (!rapidKey) warnings.push(`FAA NOTAM store unavailable: ${(e as Error).message}`);
    }
  }
  if (faa) {
    const stale = faaStoreHealthWarning(faa);
    if (stale) warnings.push(stale);
  }
  const faaHasAny = (icao: string) => (faa?.items?.[icao]?.length ?? 0) > 0;

  // Non-Canadian airports the FAA store has nothing for and no SkyLink backup covers.
  const noSource: string[] = [];
  // Airports the healthy FAA store (full baseline) covers but that have no active NOTAMs.
  const noActive: string[] = [];
  const faaHealthy = faaStoreAuthoritative(faa);
  const markEmpty = (icao: string) => (faaHealthy ? noActive : noSource).push(icao);

  await Promise.all(
    unique.map(async (icao) => {
      try {
        if (isCanadianAirport(icao)) {
          const list = await fetchNavCanadaNotams(icao);
          items.set(icao, keepPrimary(list));
          sourcesUsed.add("navcanada-cfps");
          return;
        }

        if (faaHasAny(icao)) {
          const list = (faa!.items[icao] || []).map((n) =>
            toNotamItem(icao, n.id || `${icao}-faa`, n.raw || n.text, n.start ?? null, n.end ?? null)
          );
          items.set(icao, keepPrimary(list));
          sourcesUsed.add("faa-swim");
          return;
        }

        if (rapidKey) {
          const list = await fetchSkyLinkNotams(icao, rapidKey);
          items.set(icao, keepPrimary(list));
          sourcesUsed.add("skylink-rapidapi");
          return;
        }

        if (useSamples) {
          items.set(icao, keepPrimary(sampleNotams(icao)));
          sourcesUsed.add("sample");
          return;
        }

        items.set(icao, []);
        markEmpty(icao);
      } catch (e) {
        if (e instanceof NoNotamSourceError) {
          items.set(icao, []);
          markEmpty(icao);
          return;
        }
        warnings.push(`NOTAM fetch failed for ${icao}: ${(e as Error).message}`);
        if (useSamples) {
          items.set(icao, keepPrimary(sampleNotams(icao)));
          sourcesUsed.add("sample");
        } else {
          items.set(icao, []);
        }
      }
    })
  );

  if (noActive.length) {
    warnings.push(`No active NOTAMs for ${noActive.slice().sort().join(", ")}.`);
  }

  if (noSource.length) {
    const isMx = (c: string) => lookupIcao(c)?.country === "MX" || /^MM/.test(c);
    const mx = noSource.filter(isMx).sort();
    const rest = noSource.filter((c) => !isMx(c)).sort();
    if (rest.length) {
      warnings.push(`No NOTAM source for ${rest.join(", ")}: the FAA feed has none stored yet.`);
    }
    if (mx.length) {
      warnings.push(`No NOTAM source for ${mx.join(", ")}: Mexican NOTAMs are not available in this app.`);
    }
  }

  if (useSamples && sourcesUsed.has("sample") && !warnings.some((w) => w.includes("SAMPLE"))) {
    warnings.push("Showing SAMPLE NOTAMs for some airports. Not live data.");
  }

  const source =
    sourcesUsed.size === 0 ? "none" : Array.from(sourcesUsed).sort().join("+");

  return { items, source, warnings };
}
