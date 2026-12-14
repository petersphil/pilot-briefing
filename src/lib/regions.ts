/**
 * Briefing regions. CYWG and CYQT sit on the boundary and belong to both.
 * US / Mexico+Caribbean regions list large hubs by ICAO; MEX+CARIB adds Flair Airlines Caribbean
 * destinations (MD…, MK…) and their likely alternates. Airports may repeat across regions
 * and the selection is de-duplicated.
 */
export type RegionKey = "west" | "east" | "nwus" | "neus" | "swus" | "seus" | "mex";

export interface Region {
  key: RegionKey;
  label: string;
  short: string;
  airports: string[];
}

export const REGIONS: Region[] = [
  {
    key: "west",
    label: "Western CA",
    short: "West CA",
    airports: [
      "CYYJ", "CYVR", "CYXX", "CYLW", "CYXC", "CYYC", "CYEG", "CYQF",
      "CYXE", "CYQR", "CYWG", "CYQT",
    ],
  },
  {
    key: "east",
    label: "Eastern CA",
    short: "East CA",
    airports: ["CYWG", "CYQT", "CYAM", "CYSB", "CYYZ", "CYHM", "CYOW", "CYUL", "CYYT"],
  },
  {
    key: "nwus",
    label: "NW US",
    short: "NW US",
    airports: ["KSEA", "KPDX", "KGEG", "KBOI", "KBZN", "KSLC", "KDEN", "KMSP"],
  },
  {
    key: "neus",
    label: "NE US",
    short: "NE US",
    airports: ["KBOS", "KJFK", "KLGA", "KEWR", "KPHL", "KIAD", "KBWI", "KPIT", "KDTW", "KORD"],
  },
  {
    key: "swus",
    label: "SW US",
    short: "SW US",
    airports: ["KSFO", "KLAX", "KSAN", "KLAS", "KPHX", "KABQ", "KSMF", "KSJC"],
  },
  {
    key: "seus",
    label: "SE US",
    short: "SE US",
    airports: ["KATL", "KMIA", "KMCO", "KDFW", "KIAH", "KCLT", "KTPA", "KFLL", "KMSY", "KBNA"],
  },
  {
    key: "mex",
    label: "MEX+CARIB",
    short: "MEX+CARIB",
    airports: [
      // Mexico
      "MMMX", "MMUN", "MMGL", "MMMY", "MMPR", "MMSD", "MMTJ", "MMMD", "MMLO", "MMCZ",
      // Dominican Republic: Punta Cana (alt MDLR, MDSD), Puerto Plata (alt MDST, MDSD)
      "MDPC", "MDLR", "MDSD", "MDPP", "MDST",
      // Jamaica: Kingston, Montego Bay (each other's alternate), Grand Cayman as alternate
      "MKJP", "MKJS", "MWCR",
    ],
  },
];

export const REGION_KEYS: RegionKey[] = REGIONS.map((r) => r.key);

export function parseAirportList(text: string): string[] {
  return text
    .split(/[\s,;]+/)
    .map((s) => s.trim().toUpperCase())
    .filter(Boolean);
}

/** Union of selected regions + custom airports, de-duplicated, order preserved. */
export function airportsForSelection(regions: RegionKey[], custom: string[]): string[] {
  const out: string[] = [];
  const seen = new Set<string>();
  const add = (c: string) => {
    const k = c.toUpperCase();
    if (!seen.has(k)) {
      seen.add(k);
      out.push(k);
    }
  };
  for (const r of REGIONS) if (regions.includes(r.key)) r.airports.forEach(add);
  custom.forEach(add);
  return out;
}

/** Header text: "Western CA", "Western CA + Eastern CA", "CYOJ, CYSM, CYZF", or both. */
export function selectionLabel(regions: RegionKey[], custom: string[]): string {
  const parts: string[] = REGIONS.filter((r) => regions.includes(r.key)).map((r) => r.label);
  const regionText = parts.join(" + ");
  const customText = custom.join(", ");
  if (regionText && customText) return `${regionText} + ${customText}`;
  return regionText || customText;
}
