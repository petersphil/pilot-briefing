/** Client-safe NOTAM labels (no Node APIs). */
export type NotamGroupClient =
  | "dep_apch"
  | "runway"
  | "taxiway"
  | "fuel"
  | "ifr_approach"
  | "lighting"
  | "other";

export const NOTAM_GROUP_ORDER: NotamGroupClient[] = [
  "dep_apch",
  "runway",
  "taxiway",
  "fuel",
  "ifr_approach",
  "lighting",
];

export const NOTAM_GROUP_LABELS: Record<NotamGroupClient, string> = {
  dep_apch: "DEPARTURE / APPROACH",
  runway: "RUNWAYS",
  taxiway: "TAXIWAYS",
  fuel: "FUEL",
  ifr_approach: "NAV / APPROACH AIDS",
  lighting: "LIGHTING",
  other: "OTHER",
};
