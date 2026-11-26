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
  const ctrl = typeof AbortController !== "undefined" ? new AbortController() : null;
  const timer = ctrl ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await nativeAwareFetch(url, {
      headers: { Accept: "application/json" },
      cache: "no-store",
      signal: ctrl?.signal,
    });
    if (!res.ok) throw new Error(`FAA NOTAM store HTTP ${res.status}`);
    const data = (await res.json()) as FaaNotamResponse;
    if (!data || typeof data !== "object" || !data.items) throw new Error("FAA NOTAM store: bad payload");
    return data;
  } finally {
    if (timer) clearTimeout(timer);
  }
}
