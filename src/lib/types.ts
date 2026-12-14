export type FlightCategory = "VFR" | "MVFR" | "IFR" | "LIFR" | "UNK";

export type AirportRole = "departure" | "destination" | "alternate" | "enroute" | "region";

export interface Airport {
  icao: string;
  iata: string | null;
  name: string;
  city: string | null;
  country: string;
  lat: number;
  lon: number;
  elev_ft: number | null;
  type: string;
}

export interface ResolvedAirport extends Airport {
  input: string;
  role: AirportRole;
}

export interface CloudLayer {
  cover: string;
  base: number | null;
}

export interface MetarData {
  icaoId: string;
  rawOb: string;
  reportTime?: string;
  temp?: number;
  dewp?: number;
  wdir?: number | string;
  wspd?: number;
  wgst?: number;
  visib?: number | string;
  cover?: string;
  clouds?: CloudLayer[];
  fltCat?: FlightCategory | string;
  wxString?: string;
  altim?: number;
  lat?: number;
  lon?: number;
  name?: string;
}

export interface TafPeriod {
  timeFrom: number;
  timeTo: number;
  timeBec?: number | null;
  fcstChange?: string | null;
  probability?: number | null;
  wdir?: number | string;
  wspd?: number;
  wgst?: number | null;
  visib?: number | string;
  wxString?: string | null;
  clouds?: CloudLayer[];
  vertVis?: number | null;
}

export interface TafData {
  icaoId: string;
  rawTAF: string;
  issueTime?: string;
  validTimeFrom?: number;
  validTimeTo?: number;
  fcsts?: TafPeriod[];
  name?: string;
  lat?: number;
  lon?: number;
}

export type NotamGroup =
  | "rwy_closure"
  | "dep_apch"
  | "runway"
  | "taxiway"
  | "fuel"
  | "ifr_approach"
  | "lighting"
  | "other";

export interface NotamItem {
  id: string;
  icao: string;
  raw: string;
  text: string;
  group: NotamGroup;
  start?: string | null;
  end?: string | null;
  excluded?: boolean;
}

export type FirGroup = "dep_apch" | "airspace" | "navaids" | "obstacles" | "other";

export interface FirNotamItem extends NotamItem {
  number: string | null;
  firGroup: FirGroup;
  /** Within ~25 NM of a briefed airport, or area-wide (large radius). */
  nearby: boolean;
}

export interface FirBriefing {
  fir: string;
  name: string;
  /** Briefed airports inside this FIR. */
  containsAirports: string[];
  /** FIR-level NOTAMs (A) = FIR), de-duplicated. */
  items: FirNotamItem[];
  error?: string;
}

export interface AirportBriefing {
  airport: ResolvedAirport;
  metar: MetarData | null;
  taf: TafData | null;
  flightCategory: FlightCategory;
  tafSnapshots: Record<TafHorizonKey, TafSnapshot | null>;
  notams: NotamItem[];
  notamsByGroup: Record<NotamGroup, NotamItem[]>;
  errors: string[];
}

export type TafHorizonKey = "dep" | "plus6" | "plus12" | "plus18" | "plus24";

export interface TafSnapshot {
  horizon: TafHorizonKey;
  atUtc: string;
  period: TafPeriod | null;
  flightCategory: FlightCategory;
  summary: string;
  rawFragment?: string;
}

export interface BriefingRequest {
  /** Region / list mode: brief these airports (no dep/dest roles). */
  airports?: string[];
  /** Header text for what is being briefed, e.g. "Western CA". */
  label?: string;
  departure?: string;
  destination?: string;
  alternates?: string[];
  /** Leg mode: airports near the route (role "enroute"). */
  enroute?: string[];
  departureUtc: string;
  enrouteMinutes: number;
}

export interface BriefingResponse {
  label?: string;
  generatedAt: string;
  departureUtc: string;
  enrouteMinutes: number;
  airports: AirportBriefing[];
  sortedWestToEast: string[];
  horizons: { key: TafHorizonKey; label: string; atUtc: string }[];
  notamSource: string;
  warnings: string[];
  coverageNote: string;
  /** Canadian FIR (FIC) NOTAMs; absent in briefs saved before this existed. */
  firs?: FirBriefing[];
}
