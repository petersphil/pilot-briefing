/**
 * Roster storage and fetching — browser only. The iCal address, employee number and parsed legs
 * live in this device's localStorage; nothing is sent anywhere except the iCal address, which goes
 * to the same-origin proxy in a POST body (never a query string) or directly on the native app.
 */
import { Capacitor, CapacitorHttp } from "@capacitor/core";
import { proxyBase } from "./http";
import { isGoogleIcalUrl, parseRosterIcs, pruneLegs, type RosterLeg } from "./roster-ics";

export const ROSTER_KEY = "pilot-briefing.roster.v1";

export interface StoredRoster {
  source: "pdf" | "url" | "file" | null;
  url: string; // secret iCal address ("" when using a file)
  fileName?: string;
  empNo: string;
  hideCrew: boolean;
  legs: RosterLeg[];
  fetchedAt: string | null;
  /** PDF rosters: generation stamp from the PDF header, e.g. "14 Dec 02:59". */
  stamp?: string;
}

export const EMPTY_ROSTER: StoredRoster = { source: null, url: "", empNo: "", hideCrew: false, legs: [], fetchedAt: null };

export function loadRoster(): StoredRoster {
  if (typeof window === "undefined") return { ...EMPTY_ROSTER };
  try {
    const raw = window.localStorage.getItem(ROSTER_KEY);
    if (!raw) return { ...EMPTY_ROSTER };
    const r = { ...EMPTY_ROSTER, ...(JSON.parse(raw) as Partial<StoredRoster>) };
    r.legs = pruneLegs(Array.isArray(r.legs) ? r.legs : []);
    return r;
  } catch {
    return { ...EMPTY_ROSTER };
  }
}

export function saveRoster(r: StoredRoster): void {
  try {
    const pruned = { ...r, legs: pruneLegs(r.legs) };
    window.localStorage.setItem(ROSTER_KEY, JSON.stringify(pruned));
  } catch {
    /* storage full or blocked */
  }
}

export function forgetRoster(): void {
  try {
    window.localStorage.removeItem(ROSTER_KEY);
  } catch {
    /* ignore */
  }
}

/** Download the calendar. Throws with a user-facing message (never containing the URL). */
export async function fetchRosterIcs(url: string): Promise<string> {
  const u = url.trim();
  if (!isGoogleIcalUrl(u)) {
    throw new Error("Paste the Google Calendar \"Secret address in iCal format\" (https://calendar.google.com/calendar/ical/…/private-…/basic.ics).");
  }
  let native = false;
  try {
    native = typeof Capacitor !== "undefined" && Capacitor.isNativePlatform();
  } catch {
    native = false;
  }
  let text: string;
  if (native) {
    const res = await CapacitorHttp.request({ url: u, method: "GET", responseType: "text", headers: { Accept: "text/calendar" } });
    if (res.status !== 200) throw new Error(`Google Calendar answered HTTP ${res.status}`);
    text = typeof res.data === "string" ? res.data : String(res.data ?? "");
  } else {
    const base = proxyBase();
    const endpoint = base ? `${base}/proxy.php` : null;
    if (!endpoint) throw new Error("Roster fetch needs the wx.empressaero.com proxy (or the Android app). Upload an .ics file instead.");
    const res = await fetch(endpoint, {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "X-Roster-Request": "1", Accept: "text/calendar" },
      body: new URLSearchParams({ u }).toString(),
      cache: "no-store",
      credentials: "same-origin",
      referrerPolicy: "no-referrer",
    });
    const body = await res.text();
    if (!res.ok) {
      let msg = `HTTP ${res.status}`;
      try {
        msg = (JSON.parse(body) as { error?: string }).error || msg;
      } catch {
        /* not JSON */
      }
      throw new Error(msg);
    }
    text = body;
  }
  if (!/BEGIN:VCALENDAR/.test(text.slice(0, 500))) throw new Error("That address did not return a calendar file.");
  return text;
}

/** Parse ICS text and keep only legs from 24 h ago onward. */
export function legsFromIcs(text: string): RosterLeg[] {
  return pruneLegs(parseRosterIcs(text).legs);
}
