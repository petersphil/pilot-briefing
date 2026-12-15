"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { BriefingForm, type BriefingFormValues } from "./BriefingForm";
import { BriefingResults } from "./BriefingResults";
import { UtcClockStrip } from "./UtcClockStrip";
import { buildBriefing } from "@/lib/briefing";
import { shouldUseClientBriefing } from "@/lib/http";
import type { BriefingRequest, BriefingResponse } from "@/lib/types";
import { RosterPanel, utcDay, utcHm } from "./RosterPanel";
import { TermsDialog } from "./TermsGate";
import { acceptTerms, termsAccepted } from "@/lib/terms";
import { EMPTY_ROSTER, fetchRosterIcs, forgetRoster, legsFromIcs, loadRoster, saveRoster, type StoredRoster } from "@/lib/roster-store";
import { nextLeg, type RosterLeg } from "@/lib/roster-ics";
import { legAirports } from "@/lib/roster-brief";
import {
  clearCustom, customizedLegAirports, legKeyOf, loadCustom, pairKeyOf, saveCustom,
  type CustomStore, type LegCustomRef, emptyStore,
} from "@/lib/roster-custom";
import { LegAirportsEditor } from "./LegAirportsEditor";

/** Region form values, or a roster leg (departure/destination/alternates/enroute, airports empty). */
type RunValues = BriefingFormValues &
  Partial<Pick<BriefingRequest, "departure" | "destination" | "alternates" | "enroute">> & {
    /** Roster leg only: lets the briefing page edit the leg's airports. Airport codes and a flight/date key; no crew data. */
    custom?: LegCustomRef;
  };

/** Briefing request for one roster leg. Only airport codes and times; never crew data. */
function legValues(leg: RosterLeg, store: CustomStore): RunValues {
  const auto = legAirports(leg);
  const legKey = legKeyOf(leg);
  const pairKey = pairKeyOf(leg);
  const a = customizedLegAirports(auto, store, legKey, pairKey);
  const mins = Math.max(30, Math.round((Date.parse(leg.arrUtc) - Date.parse(leg.depUtc)) / 60000));
  return {
    airports: [],
    label: `${leg.depIata} → ${leg.arrIata} · ${utcDay(leg.depUtc)} ${utcHm(leg.depUtc)}`,
    departureUtc: leg.depUtc,
    enrouteMinutes: mins,
    departure: a.departure,
    destination: a.destination,
    alternates: a.alternates,
    enroute: a.enroute,
    custom: { legKey, pairKey, autoAlternates: auto.alternates, autoEnroute: auto.enroute, departure: auto.departure, destination: auto.destination },
  };
}

const CACHE_KEY = "pilot-briefing.last.v1";
/** Opaque marker for a briefing history entry (no roster data in the URL). */
const BRIEF_MARK = "briefing";

type CachedBriefing = { values: RunValues; data: BriefingResponse; savedAt: string };

function ageText(fromIso: string, now: number): { text: string; stale: boolean } {
  const mins = Math.max(0, Math.floor((now - new Date(fromIso).getTime()) / 60000));
  const text = mins < 1 ? "just now" : mins < 60 ? `${mins} min old` : `${Math.floor(mins / 60)} h ${mins % 60} min old`;
  return { text, stale: mins >= 30 };
}

export function BriefingApp() {
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [data, setData] = useState<BriefingResponse | null>(null);
  const [page, setPage] = useState<"form" | "results">("form");
  const [departureUtc, setDepartureUtc] = useState<string | null>(null);
  const [enrouteMinutes, setEnrouteMinutes] = useState<number | null>(null);
  const clientMode = shouldUseClientBriefing();
  const [lastValues, setLastValues] = useState<RunValues | null>(null);
  // Terms gate: null until mounted (static export prerender), then accepted or not.
  const [termsOk, setTermsOk] = useState<boolean | null>(null);
  const [showTerms, setShowTerms] = useState(false);
  const [roster, setRosterState] = useState<StoredRoster>(EMPTY_ROSTER);
  const [rosterRefreshing, setRosterRefreshing] = useState(false);
  const [rosterError, setRosterError] = useState<string | null>(null);
  const rosterAutoFetched = useRef(false);
  // Custom alternates / en-route airports per roster leg or city pair (browser localStorage only).
  const [customStore, setCustomStoreState] = useState<CustomStore>(() => emptyStore());
  const customRef = useRef<CustomStore>(customStore);
  const runSeq = useRef(0);
  const [fromCache, setFromCache] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const [pull, setPull] = useState(0);
  const pullStart = useRef<number | null>(null);
  // Back navigation (browser/phone back) between the briefing and the itinerary/setup page.
  // History entries carry only an opaque marker; no roster data ever goes in the URL.
  const pageRef = useRef<"form" | "results">("form");
  const itineraryScroll = useRef(0);
  const pushedBrief = useRef(false);
  const lastScrollPos = useRef(0);

  useEffect(() => {
    setTermsOk(termsAccepted());
    setRosterState(loadRoster());
    const cs = loadCustom();
    customRef.current = cs;
    setCustomStoreState(cs);
  }, []);

  useEffect(() => {
    pageRef.current = page;
  }, [page]);

  // Remember the itinerary scroll position while that page is showing.
  useEffect(() => {
    const onScroll = () => {
      if (pageRef.current === "form") lastScrollPos.current = window.scrollY;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, []);

  useEffect(() => {
    const onPop = (e: PopStateEvent) => {
      const st = e.state as { pb?: string } | null;
      if (pageRef.current === "results" && st?.pb !== BRIEF_MARK) {
        // Back from a briefing: return to the itinerary / setup page, roster kept.
        pushedBrief.current = false;
        showItinerary();
      } else if (pageRef.current === "form" && st?.pb === BRIEF_MARK) {
        setPage("results");
        window.scrollTo({ top: 0 });
      }
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function showItinerary() {
    setPage("form");
    const y = itineraryScroll.current;
    window.setTimeout(() => window.scrollTo({ top: y }), 0);
  }

  /** Saved briefing shown on load: put an itinerary entry underneath so back returns there. */
  function restoreBriefHash() {
    try {
      if ((window.history.state as { pb?: string } | null)?.pb === BRIEF_MARK) {
        pushedBrief.current = true; // reloaded on a briefing entry we pushed earlier
        return;
      }
      window.history.replaceState({ ...((window.history.state as object) || {}), pb: "itinerary" }, "");
      window.history.pushState({ ...((window.history.state as object) || {}), pb: BRIEF_MARK }, "");
      pushedBrief.current = true;
    } catch {
      /* ignore */
    }
  }

  /** Back button on the briefing page: use history when we pushed it, so forward still works. */
  function backFromBriefing() {
    if (pushedBrief.current && (window.history.state as { pb?: string } | null)?.pb === BRIEF_MARK) {
      window.history.back();
      return;
    }
    showItinerary();
  }

  const setRoster = useCallback((r: StoredRoster) => {
    setRosterState(r);
    saveRoster(r);
  }, []);

  const refreshRoster = useCallback(
    async (url: string) => {
      if (!termsAccepted() || !url) return;
      setRosterRefreshing(true);
      setRosterError(null);
      try {
        const legs = legsFromIcs(await fetchRosterIcs(url));
        setRosterState((cur) => {
          const next = { ...cur, legs, fetchedAt: new Date().toISOString() };
          saveRoster(next);
          return next;
        });
      } catch (e) {
        setRosterError((e as Error).message);
      } finally {
        setRosterRefreshing(false);
      }
    },
    []
  );

  // Re-fetch the roster calendar each time the page opens (after the terms are accepted).
  useEffect(() => {
    if (!termsOk || rosterAutoFetched.current) return;
    const r = loadRoster();
    if (r.source === "url" && r.url) {
      rosterAutoFetched.current = true;
      refreshRoster(r.url);
    }
  }, [termsOk, refreshRoster]);

  function doForgetRoster() {
    forgetRoster();
    // Custom airports are tied to the roster's legs and city pairs: forget them together.
    clearCustom();
    customRef.current = emptyStore();
    setCustomStoreState(emptyStore());
    setRosterState({ ...EMPTY_ROSTER });
    setRosterError(null);
    // The saved last briefing of a roster leg carries its route and times: drop it too.
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (raw && (JSON.parse(raw) as CachedBriefing)?.values?.departure) localStorage.removeItem(CACHE_KEY);
    } catch {
      /* ignore */
    }
  }

  // Open straight to the last saved briefing (works offline).
  useEffect(() => {
    try {
      const raw = localStorage.getItem(CACHE_KEY);
      if (!raw) return;
      const c = JSON.parse(raw) as CachedBriefing;
      if (!c?.data?.airports) return;
      setData(c.data);
      setLastValues(c.values);
      setDepartureUtc(c.data.departureUtc);
      setEnrouteMinutes(c.data.enrouteMinutes);
      setFromCache(true);
      setPage("results");
      restoreBriefHash();
    } catch {
      /* ignore bad cache */
    }
  }, []);

  // Tick the data-age label.
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30000);
    return () => clearInterval(id);
  }, []);

  const onScheduleChange = useCallback((dep: string, enroute: number) => {
    setDepartureUtc(dep);
    setEnrouteMinutes(enroute);
  }, []);

  async function run(values: RunValues, opts: { refresh?: boolean } = {}) {
    if (!termsAccepted()) {
      setTermsOk(false);
      return;
    }
    const seq = ++runSeq.current;
    setLoading(true);
    setError(null);
    setDepartureUtc(values.departureUtc);
    setEnrouteMinutes(values.enrouteMinutes);
    try {
      if (clientMode) {
        const result = await buildBriefing(values);
        if (seq !== runSeq.current) return; // a newer edit/run superseded this one
        onResult(values, result);
      } else {
        const res = await fetch("/api/briefing", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          // The custom-airport key stays in this browser: only airport codes and times go to the API.
          body: JSON.stringify({ ...values, custom: undefined }),
        });
        const json = await res.json();
        if (!res.ok) throw new Error(json.error || `HTTP ${res.status}`);
        if (seq !== runSeq.current) return;
        onResult(values, json as BriefingResponse);
      }
      if (!opts.refresh && pageRef.current === "form") {
        itineraryScroll.current = lastScrollPos.current;
        try {
          window.history.pushState({ ...((window.history.state as object) || {}), pb: BRIEF_MARK }, "");
          pushedBrief.current = true;
        } catch {
          /* ignore */
        }
        window.scrollTo({ top: 0 });
      }
    } catch (e) {
      if (seq !== runSeq.current) return;
      const msg = e instanceof Error ? e.message : "Request failed";
      setError(opts.refresh ? `Refresh failed (${msg}) · showing the saved briefing` : msg);
    } finally {
      if (seq === runSeq.current) setLoading(false);
    }
  }

  function onResult(values: RunValues, result: BriefingResponse) {
    setData(result);
    setLastValues(values);
    setFromCache(false);
    setNow(Date.now());
    setPage("results");
    try {
      const c: CachedBriefing = { values, data: result, savedAt: new Date().toISOString() };
      localStorage.setItem(CACHE_KEY, JSON.stringify(c));
    } catch {
      /* storage full: skip cache */
    }
  }

  /** Airports edited on the briefing page: save (this device only) and re-brief right away. */
  function changeCustom(next: CustomStore) {
    customRef.current = next;
    setCustomStoreState(next);
    saveCustom(next);
    const c = lastValues?.custom;
    if (!lastValues || !c) return;
    const auto = { departure: c.departure, destination: c.destination, alternates: c.autoAlternates, enroute: c.autoEnroute, distanceNm: null };
    const m = customizedLegAirports(auto, next, c.legKey, c.pairKey);
    run({ ...lastValues, alternates: m.alternates, enroute: m.enroute }, { refresh: true });
  }

  function refresh() {
    if (loading || !lastValues) return;
    // Same airports and planned departure, fresh data.
    run(lastValues, { refresh: true });
  }

  const showResults = page === "results" && !!data;
  const age = data ? ageText(data.generatedAt, now) : null;

  return (
    <>
      <UtcClockStrip
        departureUtc={showResults && data ? data.departureUtc : departureUtc}
        enrouteMinutes={showResults && data ? data.enrouteMinutes : enrouteMinutes}
      />
      <div
        className={`mx-auto flex min-h-dvh max-w-lg flex-col px-4 pt-[5.25rem] ${
          showResults ? "pb-28" : "pb-10"
        }`}
        onTouchStart={(e) => {
          pullStart.current = showResults && window.scrollY <= 0 ? e.touches[0].clientY : null;
        }}
        onTouchMove={(e) => {
          if (pullStart.current == null) return;
          setPull(Math.max(0, Math.min(120, e.touches[0].clientY - pullStart.current)));
        }}
        onTouchEnd={() => {
          if (pull > 80) refresh();
          pullStart.current = null;
          setPull(0);
        }}
      >
        {showResults && (pull > 0 || loading) && (
          <div
            className="flex justify-center text-xs font-semibold text-cyan-300"
            style={{ height: loading ? 28 : pull / 2 }}
          >
            {loading ? "Refreshing…" : pull > 80 ? "Release to refresh" : "Pull to refresh"}
          </div>
        )}
        {/* Page 1: briefing setup (kept mounted so selections survive) */}
        <div className={showResults ? "hidden" : ""}>
          <header className="mb-5">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 ring-1 ring-cyan-500/40">
                  <span className="text-lg" aria-hidden>
                    ✈
                  </span>
                </div>
                <div>
                  <h1 className="text-lg font-bold tracking-tight text-white">Pilot Briefing</h1>
                  <p className="text-xs text-slate-400">CA / USA / Caribbean · UTC</p>
                </div>
              </div>
            </div>
          </header>

          <RosterPanel
            roster={roster}
            onChange={setRoster}
            onBrief={(leg) => run(legValues(leg, customRef.current))}
            onForget={doForgetRoster}
            refreshing={rosterRefreshing}
            refreshError={rosterError}
            onRefresh={refreshRoster}
            disabled={!termsOk}
            briefLoading={loading}
          />

          <section className="mb-6 rounded-2xl bg-slate-900/70 p-4 shadow-xl shadow-black/40 ring-1 ring-slate-800">
            <BriefingForm onSubmit={(v) => run(v)} loading={loading} onScheduleChange={onScheduleChange} />
          </section>

          {error && (
            <div className="mb-4 rounded-lg border border-red-800 bg-red-950/50 px-3 py-2 text-sm text-red-200">
              {error}
            </div>
          )}

          {data && !loading && (
            <button
              type="button"
              onClick={() => {
                itineraryScroll.current = window.scrollY;
                try {
                  window.history.pushState({ ...((window.history.state as object) || {}), pb: BRIEF_MARK }, "");
                  pushedBrief.current = true;
                } catch {
                  /* ignore */
                }
                setPage("results");
                window.scrollTo({ top: 0 });
              }}
              className="mb-4 w-full rounded-xl px-4 py-3 text-sm font-semibold text-cyan-300 ring-1 ring-cyan-800/80"
            >
              Back to last briefing{data.label ? ` · ${data.label}` : ""}
            </button>
          )}

          {!data && !loading && (
            <p className="mt-2 text-center text-xs text-slate-600">
              {clientMode && process.env.NEXT_PUBLIC_PROXY_BASE
                ? "Weather & NOTAMs load in your browser via wx.empressaero.com proxy."
                : clientMode
                ? "Weather & NOTAMs load on-device (native HTTP)."
                : "METARs, TAFs & NOTAMs load via server proxy (no CORS)."}
            </p>
          )}
        </div>

        {/* Page 2: briefing */}
        {showResults && data && (
          <>
            <div className="mb-3 flex items-center gap-3">
              <button
                type="button"
                onClick={backFromBriefing}
                data-testid="back-button"
                aria-label={roster.source ? "Back to itinerary" : "Back to setup"}
                className="shrink-0 rounded-xl bg-gradient-to-r from-cyan-500 to-teal-400 px-3 py-2.5 text-sm font-bold text-slate-950"
              >
                ← {roster.source ? "Itinerary" : "Setup"}
              </button>
              <div className="min-w-0">
                <p className="truncate text-sm font-semibold text-white">
                  {data.label || data.sortedWestToEast.join(", ")}
                </p>
                <p className="text-[11px] text-slate-500">
                  {data.airports.length} airports · {data.enrouteMinutes} min flight ·{" "}
                  <span className={age?.stale ? "font-semibold text-amber-400" : "text-slate-400"}>
                    data {age?.text}
                    {fromCache ? " (saved)" : ""}
                  </span>
                </p>
              </div>
              <button
                type="button"
                onClick={refresh}
                disabled={loading || !lastValues}
                aria-label="Refresh briefing"
                className="ml-auto shrink-0 rounded-xl px-3 py-2 text-lg text-cyan-300 ring-1 ring-slate-700 disabled:opacity-40"
              >
                <span className={loading ? "inline-block animate-spin" : "inline-block"}>↻</span>
              </button>
            </div>
            {error && (
              <div className="mb-3 rounded-lg border border-red-800 bg-red-950/50 px-3 py-2 text-xs text-red-200">
                {error}
              </div>
            )}
            {(() => {
              const nl = nextLeg(roster.legs);
              if (!nl) return null;
              const v = legValues(nl, customStore);
              if (data.label === v.label) return null;
              return (
                <button
                  type="button"
                  onClick={() => run(v)}
                  disabled={loading}
                  className="mb-3 w-full rounded-xl bg-cyan-950/50 px-3 py-2 text-left text-xs text-cyan-200 ring-1 ring-cyan-800/70 disabled:opacity-50"
                  data-testid="next-leg-banner"
                >
                  <span className="font-bold">Next leg</span> · {v.label} · <span className="font-bold underline">Brief it</span>
                </button>
              );
            })()}
            {lastValues?.custom && (
              <LegAirportsEditor customRef={lastValues.custom} store={customStore} onStoreChange={changeCustom} busy={loading} />
            )}
            <BriefingResults data={data} />
          </>
        )}

        <footer className="mt-auto pt-6 text-center text-[11px] text-slate-500">
          <button type="button" onClick={() => setShowTerms(true)} className="underline hover:text-slate-300">
            Terms &amp; Privacy
          </button>
        </footer>

      </div>
      {termsOk === false && (
        <TermsDialog
          mode="gate"
          onAccept={() => {
            acceptTerms();
            setTermsOk(true);
          }}
        />
      )}
      {showTerms && termsOk !== false && <TermsDialog mode="view" onClose={() => setShowTerms(false)} />}
    </>
  );
}
