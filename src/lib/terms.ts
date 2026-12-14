/**
 * Terms of Use & Privacy shown in the click-through gate and the footer link.
 * To change the terms: edit TERMS_SECTIONS, then bump TERMS_VERSION and TERMS_DATE.
 * Every user is asked to agree again whenever TERMS_VERSION changes.
 */
export const TERMS_VERSION = "1";
export const TERMS_DATE = "13 Dec 2026";
export const TERMS_TITLE = `Terms of Use & Privacy (v${TERMS_VERSION}, ${TERMS_DATE})`;

export const TERMS_SECTIONS: { heading: string; body: string }[] = [
  {
    heading: "Supplementary tool only",
    body:
      "This site is a supplementary situational-awareness tool only. It is not an official or approved briefing source, and it is not approved by or affiliated with any airline, NAV CANADA, the FAA or Transport Canada. Do not use it as the sole source for flight planning or operational decisions. Always get your official briefing through approved company and state sources.",
  },
  {
    heading: "Data accuracy",
    body:
      "Weather, NOTAM and other data come from third-party sources and may be incomplete, delayed or wrong. Everything is provided \"as is\", without warranty of any kind.",
  },
  {
    heading: "Limitation of liability",
    body:
      "To the maximum extent permitted by law, Empress Aero and Phil Peters (the operator) are not liable for any loss, damage or claim arising from your use of this site or your reliance on its data. You accept full responsibility for your use of it.",
  },
  {
    heading: "Roster data and privacy",
    body:
      "If you use the Roster feature, your roster link and crew information are stored only in your own browser on this device. They are not kept on Empress Aero's server: the server only passes the calendar file through to your browser without saving or logging it. You are responsible for complying with your employer's policies on roster and crew data, and for confirming that you are permitted to use this tool with it. \"Forget roster\" deletes it from this device.",
  },
  {
    heading: "Changes and governing law",
    body:
      "The site may change or stop operating at any time. These terms are governed by the laws of the Province of Alberta, Canada.",
  },
  {
    heading: "Contact",
    body: "phil@empressaero.com",
  },
];

const TERMS_KEY = "pilot-briefing.terms";

export interface TermsAcceptance {
  version: string;
  acceptedAt: string;
}

export function readTermsAcceptance(): TermsAcceptance | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = window.localStorage.getItem(TERMS_KEY);
    const v = raw ? (JSON.parse(raw) as TermsAcceptance) : null;
    return v && typeof v.version === "string" ? v : null;
  } catch {
    return null;
  }
}

/** True only when the current TERMS_VERSION was accepted on this device. */
export function termsAccepted(): boolean {
  return readTermsAcceptance()?.version === TERMS_VERSION;
}

export function acceptTerms(): TermsAcceptance {
  const v: TermsAcceptance = { version: TERMS_VERSION, acceptedAt: new Date().toISOString() };
  try {
    window.localStorage.setItem(TERMS_KEY, JSON.stringify(v));
  } catch {
    /* storage blocked: gate shows again next visit */
  }
  return v;
}
