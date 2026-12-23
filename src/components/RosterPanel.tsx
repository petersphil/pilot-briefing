"use client";

import { useMemo, useRef, useState } from "react";
import { groupDutyDays, isDeadheadFor, nextLeg, pruneLegs, type RosterLeg } from "@/lib/roster-ics";
import { fetchRosterIcs, legsFromIcs, type StoredRoster, EMPTY_ROSTER } from "@/lib/roster-store";
import { legAirports } from "@/lib/roster-brief";

const DAY_MS = 86_400_000;
const p2 = (n: number) => String(n).padStart(2, "0");
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function utcHm(iso: string): string {
  const d = new Date(iso);
  return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}z`;
}
export function utcDay(iso: string): string {
  const d = new Date(iso);
  return `${p2(d.getUTCDate())} ${MON[d.getUTCMonth()]}`;
}
const localHm = (s: string | null) => (s ? `${s.slice(0, 2)}:${s.slice(2)}L` : null);

function ago(iso: string | null, now: number): string {
  if (!iso) return "never";
  const m = Math.max(0, Math.round((now - Date.parse(iso)) / 60000));
  if (m < 1) return "just now";
  if (m < 60) return `${m} min ago`;
  if (m < 1440) return `${Math.floor(m / 60)} h ${m % 60} min ago`;
  return `${utcDay(iso)} ${utcHm(iso)}`;
}

function durHm(a: string, b: string): string {
  const m = Math.round((Date.parse(b) - Date.parse(a)) / 60000);
  return `${Math.floor(m / 60)}:${p2(m % 60)}`;
}

export function RosterPanel({
  roster,
  onChange,
  onBrief,
  onForget,
  refreshing,
  refreshError,
  onRefresh,
  disabled,
  briefLoading,
}: {
  roster: StoredRoster;
  onChange: (r: StoredRoster) => void;
  onBrief: (leg: RosterLeg) => void;
  onForget: () => void;
  refreshing: boolean;
  refreshError: string | null;
  onRefresh: (url: string) => void;
  disabled: boolean;
  briefLoading: boolean;
}) {
  const configured = roster.source !== null;
  const [setupOpen, setSetupOpen] = useState(!configured);
  const [urlDraft, setUrlDraft] = useState("");
  const [fileError, setFileError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string[]>([]);
  const [pdfBusy, setPdfBusy] = useState(false);
  const pdfRef = useRef<HTMLInputElement>(null);
  const [testing, setTesting] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const now = Date.now();

  const upcoming = useMemo(
    () => roster.legs.filter((l) => Date.parse(l.arrUtc) > now && Date.parse(l.depUtc) < now + 7 * DAY_MS),
    [roster.legs, now]
  );
  const next = useMemo(() => nextLeg(roster.legs, now), [roster.legs, now]);
  const days = useMemo(() => groupDutyDays(upcoming), [upcoming]);
  // Legs further out than 7 days (e.g. next month's roster loaded early) are listed too, so a loaded
  // roster never looks empty or "not recognized".
  const later = useMemo(
    () => roster.legs.filter((l) => Date.parse(l.arrUtc) > now && Date.parse(l.depUtc) >= now + 7 * DAY_MS),
    [roster.legs, now]
  );
  const laterDays = useMemo(() => groupDutyDays(later), [later]);

  async function connectUrl() {
    const u = urlDraft.trim();
    if (!u) return;
    setTesting(true);
    setFileError(null);
    try {
      const text = await fetchRosterIcs(u);
      const legs = legsFromIcs(text);
      onChange({ ...roster, source: "url", url: u, fileName: undefined, legs, fetchedAt: new Date().toISOString() });
      setUrlDraft("");
      setSetupOpen(false);
    } catch (e) {
      setFileError((e as Error).message);
    } finally {
      setTesting(false);
    }
  }

  /** Read a roster PDF entirely in this browser; keep only the parsed legs and crew. */
  async function onPdf(f: File | undefined) {
    if (!f) return;
    setFileError(null);
    setNotice([]);
    if (f.size > 20 * 1024 * 1024) {
      setFileError("File is larger than 20 MB.");
      return;
    }
    setPdfBusy(true);
    try {
      const bytes = new Uint8Array(await f.arrayBuffer());
      if (Array.from(bytes.slice(0, 5)).map((c) => String.fromCharCode(c)).join("") !== "%PDF-") throw new Error("That is not a PDF file.");
      const { parseRosterPdf } = await import("@/lib/roster-pdf-reader");
      const parsed = await parseRosterPdf(bytes);
      const legs = pruneLegs(parsed.legs);
      if (!parsed.legs.length) throw new Error("No flight legs found. Is this a RAIDO crew roster PDF? " + parsed.warnings.join(" "));
      onChange({
        ...roster,
        source: "pdf",
        url: "",
        fileName: undefined,
        legs,
        stamp: parsed.generatedLabel || undefined,
        empNo: roster.empNo || parsed.ownerEmpNo || "",
        fetchedAt: new Date().toISOString(),
      });
      setNotice(legs.length ? parsed.warnings : [...parsed.warnings, "All legs in this PDF are already more than 24 h in the past."]);
      setSetupOpen(false);
    } catch (e) {
      setFileError((e as Error).message || "Could not read that PDF.");
    } finally {
      setPdfBusy(false);
      if (pdfRef.current) pdfRef.current.value = "";
    }
  }

  async function onFile(f: File | undefined) {
    if (!f) return;
    setFileError(null);
    if (f.size > 5 * 1024 * 1024) {
      setFileError("File is larger than 5 MB.");
      return;
    }
    try {
      const text = await f.text();
      if (!/BEGIN:VCALENDAR/.test(text.slice(0, 500))) throw new Error("Not an iCalendar (.ics) file.");
      const legs = legsFromIcs(text);
      onChange({ ...roster, source: "file", url: "", fileName: f.name.slice(0, 80), legs, fetchedAt: new Date().toISOString() });
      setSetupOpen(false);
    } catch (e) {
      setFileError((e as Error).message);
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  }

  const caption = "mb-1 block text-[11px] font-semibold uppercase tracking-wider text-cyan-400/90";
  const field =
    "w-full rounded-lg border border-slate-700 bg-slate-900/80 px-3 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-cyan-500 focus:outline-none focus:ring-1 focus:ring-cyan-500";

  return (
    <section id="roster" className="mb-6 rounded-2xl bg-slate-900/70 p-4 shadow-xl shadow-black/40 ring-1 ring-slate-800" aria-label="Roster">
      <div className="mb-2 flex items-center justify-between gap-2">
        <h2 className="text-sm font-bold uppercase tracking-wider text-white">Roster</h2>
        <div className="flex items-center gap-2">
          {configured && roster.source === "url" && (
            <button
              type="button"
              onClick={() => onRefresh(roster.url)}
              disabled={refreshing || disabled}
              className="rounded-lg px-2 py-1 text-xs font-semibold text-cyan-300 ring-1 ring-slate-700 disabled:opacity-40"
            >
              {refreshing ? "Updating…" : "↻ Update"}
            </button>
          )}
          <button
            type="button"
            onClick={() => setSetupOpen((v) => !v)}
            aria-expanded={setupOpen}
            className="rounded-lg px-2 py-1 text-xs font-semibold text-slate-300 ring-1 ring-slate-700"
          >
            {setupOpen ? "Close settings" : configured ? "Settings" : "Set up"}
          </button>
        </div>
      </div>

      {configured && (
        <p className="mb-2 text-[11px] text-slate-500" data-testid="roster-fetched">
          {roster.source === "pdf"
            ? `Roster PDF${roster.stamp ? ` · Roster from ${roster.stamp}` : ""} · loaded `
            : roster.source === "url"
              ? "Calendar link · last fetched "
              : `File ${roster.fileName || ".ics"} · last fetched `}
          {ago(roster.fetchedAt, now)}
          {roster.empNo ? "" : " · add your employee number to mark deadheads"}
        </p>
      )}
      {notice.length > 0 && (
        <p className="mb-2 rounded-lg border border-amber-800 bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-200" data-testid="roster-notice">
          {notice.join(" ")}
        </p>
      )}
      {refreshError && (
        <p className="mb-2 rounded-lg border border-amber-800 bg-amber-950/40 px-2 py-1.5 text-[11px] text-amber-200">
          Roster update failed ({refreshError}) · showing the saved legs
        </p>
      )}

      {setupOpen && (
        <div className="mb-3 space-y-3 rounded-xl bg-slate-950/50 p-3 ring-1 ring-slate-800">
          <div>
            <span className={caption}>Roster PDF (recommended)</span>
            <label
              className={`block w-full cursor-pointer rounded-xl bg-gradient-to-r from-cyan-500 to-teal-400 px-4 py-3 text-center text-sm font-bold uppercase tracking-wide text-slate-950 ${
                disabled || pdfBusy ? "pointer-events-none opacity-50" : ""
              }`}
            >
              {pdfBusy ? "Reading PDF…" : "Upload roster PDF"}
              <input
                ref={pdfRef}
                type="file"
                accept="application/pdf,.pdf"
                disabled={disabled || pdfBusy}
                onChange={(e) => onPdf(e.target.files?.[0])}
                className="sr-only"
                data-testid="roster-pdf-input"
              />
            </label>
            <span className="mt-1 block text-[11px] text-slate-500">
              Export your roster from RAIDO with crew names. The PDF is read in this browser only: it is never uploaded or stored,
              only the legs and crew are kept on this device.
            </span>
          </div>
          <details className="rounded-lg ring-1 ring-slate-800" data-testid="other-ways">
            <summary className="cursor-pointer px-3 py-2 text-xs font-semibold text-slate-300">Other ways to load</summary>
            <div className="space-y-3 px-3 pb-3">
          <label className="block">
            <span className={caption}>Calendar secret iCal address</span>
            <input
              className={field}
              type="password"
              autoComplete="off"
              spellCheck={false}
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder={roster.source === "url" ? "Saved on this device · paste to replace" : "https://calendar.google.com/calendar/ical/…/basic.ics"}
              disabled={disabled}
            />
            <span className="mt-1 block text-[11px] text-slate-500">
              Google Calendar → Settings → your roster calendar → &quot;Secret address in iCal format&quot;.
            </span>
          </label>
          <button
            type="button"
            onClick={connectUrl}
            disabled={disabled || testing || !urlDraft.trim()}
            className="w-full rounded-lg bg-cyan-600 px-3 py-2.5 text-sm font-bold text-slate-950 disabled:opacity-50"
          >
            {testing ? "Loading roster…" : "Load roster from link"}
          </button>
          <div className="text-center text-[11px] text-slate-500">or</div>
          <label className="block">
            <span className={caption}>Upload an .ics file</span>
            <input
              ref={fileRef}
              type="file"
              accept=".ics,text/calendar"
              disabled={disabled}
              onChange={(e) => onFile(e.target.files?.[0])}
              className="block w-full text-xs text-slate-300 file:mr-3 file:rounded-lg file:border-0 file:bg-slate-700 file:px-3 file:py-2 file:text-xs file:font-semibold file:text-slate-100"
            />
          </label>
            </div>
          </details>
          <label className="block">
            <span className={caption}>My employee number (optional)</span>
            <input
              className={field}
              inputMode="numeric"
              autoComplete="off"
              value={roster.empNo}
              onChange={(e) => onChange({ ...roster, empNo: e.target.value.replace(/[^0-9]/g, "").slice(0, 8) })}
              placeholder="Used only to mark your deadhead legs"
            />
          </label>
          <label className="flex items-center gap-2 text-sm text-slate-200">
            <input
              type="checkbox"
              checked={roster.hideCrew}
              onChange={(e) => onChange({ ...roster, hideCrew: e.target.checked })}
              className="h-4 w-4 accent-cyan-500"
            />
            Hide crew names
          </label>
          {fileError && <p className="rounded-lg border border-red-800 bg-red-950/50 px-2 py-1.5 text-xs text-red-200">{fileError}</p>}
          <p className="text-[11px] leading-relaxed text-slate-400" data-testid="roster-privacy">
            🔒 Your roster stays on this device. It is not stored on the server: a PDF is read in your browser and never
            uploaded; a calendar link is passed through only to download the calendar, and nothing is saved or logged there.
            Legs older than 24 h are deleted automatically. Follow your company&apos;s policy on roster and crew data.
          </p>
          {configured && (
            <button
              type="button"
              onClick={() => {
                if (window.confirm("Delete the roster link, employee number, all legs and your custom alternate / en-route airports from this device?")) {
                  onForget();
                  setNotice([]);
                  setSetupOpen(true);
                }
              }}
              className="w-full rounded-lg px-3 py-2 text-sm font-semibold text-red-300 ring-1 ring-red-900"
            >
              Forget roster
            </button>
          )}
        </div>
      )}

      {configured && next && (
        <NextLegCard leg={next} roster={roster} onBrief={onBrief} disabled={disabled || briefLoading} now={now} />
      )}
      {configured && !next && <p className="text-xs text-slate-500">No upcoming flight legs in this roster.</p>}
      {configured && roster.legs.length > 0 && (
        <p className="mt-2 text-[11px] text-slate-500" data-testid="roster-summary">
          {roster.legs.length} flight leg{roster.legs.length === 1 ? "" : "s"} · {utcDay(roster.legs[0].depUtc)} –{" "}
          {utcDay(roster.legs[roster.legs.length - 1].depUtc)}
          {later.length > 0 && upcoming.length === 0 ? " · all later than 7 days from now" : ""}
        </p>
      )}

      {days.length > 0 && (
        <div className="mt-3 space-y-3" data-testid="roster-legs">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Next 7 days</p>
          {days.map((d) => (
            <div key={d.key} className="rounded-xl ring-1 ring-slate-800">
              <div className="flex items-center justify-between rounded-t-xl bg-slate-800/60 px-3 py-1.5 text-xs">
                <span className="font-semibold text-slate-200">Duty {utcDay(d.legs[0].depUtc)}</span>
                {d.checkInUtc && <span className="text-slate-400">Check-in {utcHm(d.checkInUtc)}</span>}
              </div>
              <ul className="divide-y divide-slate-800">
                {d.legs.map((l) => (
                  <LegRow key={l.id} leg={l} roster={roster} onBrief={onBrief} disabled={disabled || briefLoading} isNext={l.id === next?.id} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {laterDays.length > 0 && (
        <div className="mt-3 space-y-3" data-testid="roster-legs-later">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-500">Later in this roster</p>
          {laterDays.map((d) => (
            <div key={d.key} className="rounded-xl ring-1 ring-slate-800">
              <div className="flex items-center justify-between rounded-t-xl bg-slate-800/60 px-3 py-1.5 text-xs">
                <span className="font-semibold text-slate-200">Duty {utcDay(d.legs[0].depUtc)}</span>
                {d.checkInUtc && <span className="text-slate-400">Check-in {utcHm(d.checkInUtc)}</span>}
              </div>
              <ul className="divide-y divide-slate-800">
                {d.legs.map((l) => (
                  <LegRow key={l.id} leg={l} roster={roster} onBrief={onBrief} disabled={disabled || briefLoading} isNext={l.id === next?.id} />
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {!configured && !setupOpen && (
        <p className="text-xs text-slate-500">Load your roster to brief each leg with its own airports and NOTAM window.</p>
      )}
    </section>
  );
}

function legRoute(l: RosterLeg) {
  return (
    <>
      <span className="font-bold text-white">{l.depIata}</span>
      <span className="mx-1 text-slate-500">→</span>
      <span className="font-bold text-white">{l.arrIata}</span>
    </>
  );
}

function OpsBadge({ dh }: { dh: boolean }) {
  return dh ? (
    <span className="rounded bg-violet-800/80 px-1.5 py-0.5 text-[10px] font-bold text-violet-100">DEADHEAD</span>
  ) : (
    <span className="rounded bg-emerald-800/80 px-1.5 py-0.5 text-[10px] font-bold text-emerald-100">OPERATING</span>
  );
}

function LegBadges({ leg }: { leg: RosterLeg }) {
  return (
    <>
      {leg.qual && leg.qual.length > 0 && (
        <span className="rounded bg-slate-700 px-1 py-0.5 text-[9px] font-bold text-slate-200" title="Pilot qualifier">{leg.qual.join(",")}</span>
      )}
      {leg.tzUnknown && <span className="rounded bg-amber-800/80 px-1 py-0.5 text-[9px] font-bold text-amber-100" title="Airport time zone unknown">LOCAL ONLY</span>}
    </>
  );
}

function CrewList({ leg, roster }: { leg: RosterLeg; roster: StoredRoster }) {
  if (!leg.crew.length) return null;
  if (roster.hideCrew) return <p className="mt-1 text-[11px] text-slate-500">{leg.crew.length} crew (names hidden)</p>;
  const me = roster.empNo.replace(/^0+/, "");
  return (
    <ul className="mt-1.5 grid grid-cols-1 gap-0.5 text-[11px] text-slate-300" data-testid="crew-list">
      {leg.crew.map((c, i) => (
        <li key={i} className="flex gap-2">
          <span className="w-8 shrink-0 font-semibold text-cyan-300">{c.role}</span>
          <span className={me && c.empNo.replace(/^0+/, "") === me ? "font-semibold text-white" : ""}>{c.name}</span>
          {c.empNo && <span className="text-slate-500">#{c.empNo}</span>}
          {c.deadhead && <span className="text-violet-300">DHD</span>}
        </li>
      ))}
    </ul>
  );
}

function times(l: RosterLeg) {
  const lt = localHm(l.depLocal) && localHm(l.arrLocal) ? `${localHm(l.depLocal)}–${localHm(l.arrLocal)}` : null;
  return (
    <span>
      {utcDay(l.depUtc)} {utcHm(l.depUtc)}–{utcHm(l.arrUtc)} <span className="text-slate-500">({durHm(l.depUtc, l.arrUtc)})</span>
      {lt && <span className="ml-1 text-slate-500">· {lt}</span>}
    </span>
  );
}

function LegRow({ leg, roster, onBrief, disabled, isNext }: { leg: RosterLeg; roster: StoredRoster; onBrief: (l: RosterLeg) => void; disabled: boolean; isNext: boolean }) {
  const [open, setOpen] = useState(false);
  const dh = isDeadheadFor(leg, roster.empNo);
  return (
    <li className={`px-3 py-2 ${dh ? "opacity-80" : ""}`} data-testid="roster-leg">
      <div className="flex items-center gap-2">
        <button type="button" onClick={() => setOpen((v) => !v)} className="min-w-0 flex-1 text-left" aria-expanded={open}>
          <div className="flex items-center gap-2 text-sm">
            {legRoute(leg)}
            <OpsBadge dh={dh} />
            <LegBadges leg={leg} />
            {isNext && <span className="text-[10px] font-bold text-cyan-300">NEXT</span>}
          </div>
          <div className="text-[11px] text-slate-400">{times(leg)}</div>
        </button>
        <button
          type="button"
          onClick={() => onBrief(leg)}
          disabled={disabled}
          className="shrink-0 rounded-lg bg-slate-800 px-3 py-2 text-xs font-bold text-cyan-300 ring-1 ring-cyan-800/70 disabled:opacity-40"
        >
          Brief
        </button>
      </div>
      {open && <CrewList leg={leg} roster={roster} />}
    </li>
  );
}

function NextLegCard({ leg, roster, onBrief, disabled, now }: { leg: RosterLeg; roster: StoredRoster; onBrief: (l: RosterLeg) => void; disabled: boolean; now: number }) {
  const dh = isDeadheadFor(leg, roster.empNo);
  const a = legAirports(leg);
  const mins = Math.round((Date.parse(leg.depUtc) - now) / 60000);
  const when = mins <= 0 ? "airborne / departed" : mins < 120 ? `departs in ${mins} min` : mins < 2880 ? `departs in ${Math.floor(mins / 60)} h ${mins % 60} min` : `departs in ${Math.round(mins / 1440)} days`;
  return (
    <div className="rounded-xl bg-cyan-950/40 p-3 ring-1 ring-cyan-800/70" data-testid="next-leg">
      <div className="mb-1 flex items-center justify-between gap-2">
        <span className="text-[11px] font-semibold uppercase tracking-wider text-cyan-300">Next leg · {when}</span>
        <OpsBadge dh={dh} />
      </div>
      <div className="flex items-center gap-2 text-lg">
        {legRoute(leg)}
        <LegBadges leg={leg} />
      </div>
      <div className="text-xs text-slate-300">{times(leg)}</div>
      {(leg.flightNo || leg.reg || leg.acType) && (
        <div className="text-[11px] text-slate-500">{[leg.flightNo, leg.reg, leg.acType].filter(Boolean).join(" · ")}</div>
      )}
      {leg.checkInUtc && <div className="text-[11px] text-slate-400">Check-in {utcHm(leg.checkInUtc)}</div>}
      <div className="mt-1 text-[11px] text-slate-400">
        Brief: {a.departure} → {a.destination}
        {a.alternates.length ? ` · ALT ${a.alternates.join(" ")}` : ""}
        {a.enroute.length ? ` · ENR ${a.enroute.join(" ")}` : ""}
      </div>
      <CrewList leg={leg} roster={roster} />
      <button
        type="button"
        onClick={() => onBrief(leg)}
        disabled={disabled}
        className="mt-2 w-full rounded-xl bg-gradient-to-r from-cyan-500 to-teal-400 px-4 py-3 text-sm font-bold uppercase tracking-wide text-slate-950 disabled:opacity-60"
      >
        Brief next leg
      </button>
    </div>
  );
}

export { EMPTY_ROSTER };
