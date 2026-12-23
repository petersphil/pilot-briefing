import { nativeAwareFetch } from "./http";

/**
 * FAA SWIM (SCDS AIM FNS) NOTAM store, maintained by the always-on listener on
 * the cPanel server (~/faa-notam) and served by a small PHP endpoint.
 * Override with FAA_NOTAM_URL / NEXT_PUBLIC_FAA_NOTAM_URL.
 */
export const DEFAULT_FAA_NOTAM_URL = "https://empressaero.com/faa-notams/notams.php";

export interface FaaNotamRecord {
  id: string;
  icao: string;
  location?: string | null;
  raw: string;
  text: string;
  domestic?: string | null;
  start?: string | null;
  end?: string | null;
  estimatedEnd?: boolean;
  issued?: string | null;
  classification?: string | null;
}

export interface FaaNotamResponse {
  source: string;
  status: {
    connected: boolean;
    lastMsgAt: string | null;
    active: number;
    updatedAt: string | null;
    baseline?: string | null;
  };
  items: Record<string, FaaNotamRecord[]>;
}

export function faaNotamUrl(override?: string): string | null {
  if (override !== undefined) return override.trim() || null;
  const env =
    typeof process !== "undefined" && process.env
      ? process.env.FAA_NOTAM_URL || process.env.NEXT_PUBLIC_FAA_NOTAM_URL
      : undefined;
  if (env === "off") return null;
  return (env && env.trim()) || DEFAULT_FAA_NOTAM_URL;
}

/** True when the listener store is live enough to trust an empty list. */
export function faaStoreIsLive(r: FaaNotamResponse | null): boolean {
  if (!r?.status) return false;
  const last = r.status.lastMsgAt ? Date.parse(r.status.lastMsgAt) : NaN;
  // Baseline loaded (FIL) + stream received within 15 min.
  return !!r.status.baseline && Number.isFinite(last) && Date.now() - last < 15 * 60_000;
}

/**
 * Store freshness from status.json (written by the feed on the server).
 * Returns a warning when the feed is disconnected or has not updated for a while, else null.
 */
/**
 * True when the FAA store answered, has a full Initial Load baseline (NMS-API), is connected
 * and is fresh. Then an airport with 0 stored NOTAMs really has no active NOTAMs, rather than
 * having no NOTAM source.
 */
export function faaStoreAuthoritative(r: FaaNotamResponse | null, now = Date.now()): boolean {
  if (!r?.status) return false;
  if (!r.status.baseline || !Number.isFinite(Date.parse(r.status.baseline))) return false;
  if (r.status.connected === false) return false;
  return faaStoreHealthWarning(r, now) === null;
}

export const FAA_STORE_STALE_MS = 30 * 60_000;

export function faaStoreHealthWarning(r: FaaNotamResponse | null, now = Date.now()): string | null {
  if (!r?.status) return null;
  const st = r.status as FaaNotamResponse["status"] & { updatedAt?: string | null };
  const stamps = [st.updatedAt, st.lastMsgAt]
    .map((v) => (v ? Date.parse(v) : NaN))
    .filter((v) => Number.isFinite(v));
  const newest = stamps.length ? Math.max(...stamps) : NaN;
  if (Number.isFinite(newest) && now - newest > FAA_STORE_STALE_MS) {
    const mins = Math.round((now - newest) / 60_000);
    const age = mins < 120 ? `${mins} min` : `${Math.round(mins / 60)} h`;
    return `FAA NOTAM data may be stale: the FAA NOTAM store last updated ${age} ago. Check an official briefing source.`;
  }
  if (st.connected === false) {
    return "FAA NOTAM feed reports it is disconnected; recent FAA NOTAMs may be missing. Check an official briefing source.";
  }
  return null;
}

async function fetchFaaNotamsOnce(
  url: string,
  timeoutMs: number
): Promise<FaaNotamResponse> {
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await nativeAwareFetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: ctrl?.signal,
    });
    if (!res.ok) {
      const err = new Error(`FAA NOTAM store HTTP ${res.status}`) as Error & { status?: number };
      err.status = res.status;
      throw err;
    }
    const data = (await res.json()) as FaaNotamResponse;
    if (!data || typeof data !== "object" || !data.items) throw new Error("FAA NOTAM store: bad payload");
    return data;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

/**
 * Fetch the FAA store for the given ICAOs. Retries once on a network error, timeout or 5xx/429;
 * other HTTP errors (4xx) are not retried.
 */
export async function fetchFaaNotams(
  icaos: string[],
  urlOverride?: string,
  timeoutMs = 8000
): Promise<FaaNotamResponse | null> {
  const base = faaNotamUrl(urlOverride);
  if (!base || !icaos.length) return null;
  const url = `${base}${base.includes("?") ? "&" : "?"}icao=${encodeURIComponent(
    icaos.map((c) => c.toUpperCase()).join(",")
  )}`;
  try {
    return await fetchFaaNotamsOnce(url, timeoutMs);
  } catch (e) {
    const status = (e as { status?: number }).status;
    const retryable = status === undefined || status >= 500 || status === 429;
    if (!retryable) throw e;
    await new Promise((r) => setTimeout(r, 700));
    return await fetchFaaNotamsOnce(url, timeoutMs);
  }
}
