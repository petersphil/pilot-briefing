import type { Airport } from "./types";

export type AtisLink = {
  url: string;
  /** Short button label */
  label: string;
  /** Sheet title */
  title: string;
};

/**
 * Canadian airports that have a NAV CANADA Aeroview page (spaces.navcanada.ca/workspace/aeroview/<ICAO>).
 * Any other Canadian ICAO (e.g. CYXC, CYOJ, CYSM) gets a 404 from the Aeroview site's sites API and
 * lands on its FIR picker instead of an airport page, so we don't offer the button for them.
 * Source: the site picker on https://spaces.navcanada.ca/workspace/aeroview/ (checked 2026-12-13).
 */
export const AEROVIEW_SITES: ReadonlySet<string> = new Set([
  // Toronto FIR
  "CYAM", "CYHM", "CYKF", "CYOO", "CYQG", "CYSB", "CYTZ", "CYXU", "CYYB", "CYYZ",
  // Edmonton FIR
  "CYBW", "CYEG", "CYMM", "CYQF", "CYXY", "CYYC", "CYZF", "CZVL",
  // Vancouver FIR
  "CYCD", "CYHC", "CYLW", "CYNJ", "CYPK", "CYVR", "CYWH", "CYXS", "CYXX", "CYYJ", "CZBB",
  // Montreal FIR
  "CYFB", "CYHU", "CYMX", "CYOW", "CYQB", "CYRC", "CYUL",
  // Moncton FIR
  "CYFC", "CYHZ", "CYQM",
  // Winnipeg FIR
  "CYQR", "CYQT", "CYWG", "CYXE",
  // Gander FIR
  "CYQX", "CYYT",
]);

/**
 * Per-airport ATIS / aerodrome page for in-app viewing.
 * CA → Nav Canada AeroView (Phil's pattern).
 * US / others → atis.info digital ATIS (common FAA D-ATIS transcript host;
 * FAA has no stable public per-airport ATIS HTML page).
 */
/** Caribbean countries in the MEX+CARIB region (no ATIS button). */
const NO_ATIS_COUNTRIES: ReadonlySet<string> = new Set(["DO", "JM", "KY"]);

export function atisLinkForAirport(airport: Pick<Airport, "icao" | "country">): AtisLink | null {
  const icao = airport.icao?.trim().toUpperCase();
  if (!icao || icao.length < 3) return null;

  const country = (airport.country || "").toUpperCase();
  const isCanada =
    country === "CA" ||
    country === "CANADA" ||
    ((!country || country === "UNK") && /^C[A-Z]/.test(icao));

  if (isCanada) {
    if (!AEROVIEW_SITES.has(icao)) return null;
    return {
      url: `https://spaces.navcanada.ca/workspace/aeroview/${icao}`,
      label: "AeroView",
      title: `${icao} · Nav Canada AeroView`,
    };
  }

  // Mexico and Caribbean (MEX+CARIB region): no public digital ATIS page
  if (country === "MX" || NO_ATIS_COUNTRIES.has(country)) return null;
  if ((!country || country === "UNK") && /^(MM|MD|MK|MW)/.test(icao)) return null;

  // US and Caribbean / other: digital ATIS transcript
  return {
    url: `https://atis.info/${icao}`,
    label: "ATIS",
    title: `${icao} · ATIS`,
  };
}
