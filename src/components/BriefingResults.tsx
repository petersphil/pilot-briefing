"use client";

import { Fragment, useEffect, useState, type TouchEvent } from "react";
import { CategoryBadge } from "./CategoryBadge";
import { TafRawDisplay } from "./TafRawDisplay";
import { MetarRawDisplay } from "./MetarRawDisplay";
import { NotamDisplay } from "./NotamDisplay";
import {
  applyLearnToGroup,
  directMark,
  emptyLearnPrefs,
  isNotamHidden,
  loadLearnPrefs,
  nonStandardTokens,
  saveLearnPrefs,
  unmarkNotam,
  voteNotam,
  type LearnPrefs,
  type LearnVote,
} from "@/lib/notam-learn";
import { AtisSheet } from "./AtisSheet";
import { FirNotams } from "./FirNotams";
import { AirportTabJump, Tabs, type TabKey } from "./Tabs";
import { NOTAM_GROUP_LABELS, NOTAM_GROUP_ORDER } from "@/lib/notams-client";
import { worstCategoryInFlightWindow } from "@/lib/taf";
import { atisLinkForAirport, type AtisLink } from "@/lib/atis";
import type {
  AirportBriefing,
  BriefingResponse,
  FlightCategory,
  NotamItem,
} from "@/lib/types";

function RoleChip({ role }: { role: string }) {
  if (role === "region") return null;
  return (
    <span className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${roleClass(role)}`}>
      {roleLabel(role)}
    </span>
  );
}

function roleLabel(role: string) {
  if (role === "departure") return "DEP";
  if (role === "destination") return "DEST";
  if (role === "enroute") return "ENR";
  return "ALT";
}

function roleClass(role: string) {
  if (role === "departure") return "bg-emerald-700/80 text-emerald-100";
  if (role === "destination") return "bg-sky-700/80 text-sky-100";
  if (role === "enroute") return "bg-slate-700/80 text-slate-200";
  return "bg-amber-700/80 text-amber-100";
}

function cardBorder(cat: FlightCategory | string) {
  const c = String(cat).toUpperCase();
  if (c === "VFR") return "#008000";
  if (c === "MVFR") return "#FFFF00";
  if (c === "IFR") return "#FF0000";
  if (c === "LIFR") return "#FF00FF";
  return "#475569";
}

function formatUtc(iso: string) {
  try {
    const d = new Date(iso);
    return d.toISOString().replace(".000Z", "Z").replace("T", " ");
  } catch {
    return iso;
  }
}

const SECTION_LABELS: Record<string, string> = {
  departure: "Departure",
  enroute: "En route",
  destination: "Destination",
  alternate: "Alternates",
};

/** Small heading before the first card of each group in a route-ordered (roster leg) briefing. */
function SectionLabel({ airports, index }: { airports: AirportBriefing[]; index: number }) {
  const isLeg = airports.some((b) => b.airport.role === "departure") && airports.some((b) => b.airport.role === "destination");
  if (!isLeg) return null;
  const role = airports[index].airport.role;
  if (index > 0 && airports[index - 1].airport.role === role) return null;
  const label = SECTION_LABELS[role];
  if (!label) return null;
  return (
    <p data-testid="section-label" className="-mb-1 px-1 pt-1 text-[10px] font-bold uppercase tracking-widest text-slate-500">
      {label}
    </p>
  );
}

type Jump = { tab: TabKey; onJump: (k: TabKey, icao: string) => void };

function AirportHeader({
  b,
  atis,
  onOpenAtis,
  category,
  jump,
}: {
  b: AirportBriefing;
  atis?: AtisLink | null;
  onOpenAtis?: () => void;
  category?: FlightCategory | string;
  jump?: Jump;
}) {
  return (
    <div className="flex items-start justify-between gap-2">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <RoleChip role={b.airport.role} />
          <span className="font-mono text-lg font-bold text-white">{b.airport.icao}</span>
          {b.airport.iata && (
            <span className="font-mono text-xs text-slate-400">{b.airport.iata}</span>
          )}
        </div>
        <p className="mt-0.5 text-xs text-slate-400 line-clamp-2">
          {b.airport.name}
          {b.airport.city ? ` · ${b.airport.city}` : ""}
          {` · ${b.airport.country}`}
        </p>
      </div>
      <div className="flex shrink-0 flex-col items-end gap-1.5">
        <CategoryBadge category={(category ?? b.flightCategory) as FlightCategory} />
        {atis && onOpenAtis && (
          <button
            type="button"
            onClick={onOpenAtis}
            className="rounded-md bg-slate-800 px-2 py-1 text-[10px] font-bold uppercase tracking-wide text-cyan-300 ring-1 ring-cyan-800/80 active:bg-slate-700"
          >
            {atis.label}
          </button>
        )}
        {jump && <AirportTabJump active={jump.tab} icao={b.airport.icao} onJump={jump.onJump} />}
      </div>
    </div>
  );
}

function cardId(tab: TabKey, icao: string) {
  return `card-${tab}-${icao}`;
}

function cardClass(flash: string | null, icao: string) {
  return `scroll-mt-28 rounded-xl bg-slate-900/90 p-3 ring-1 transition-shadow duration-500 ${
    flash === icao ? "ring-2 ring-cyan-400 shadow-lg shadow-cyan-500/30" : "ring-slate-800"
  }`;
}

type CardNav = {
  onOpenAtis: (link: AtisLink) => void;
  onJump: (k: TabKey, icao: string) => void;
  flash: string | null;
};

function atisFor(b: AirportBriefing) {
  // Only airports that are reporting a METAR get an ATIS button
  return b.metar ? atisLinkForAirport(b.airport) : null;
}

function MetarCards({
  airports,
  onOpenAtis,
  onJump,
  flash,
}: {
  airports: AirportBriefing[];
} & CardNav) {
  return (
    <div className="space-y-3">
      {airports.map((b, idx) => {
        const atis = atisFor(b);
        return (
          <Fragment key={b.airport.icao}>
          <SectionLabel airports={airports} index={idx} />
          <article
            key={b.airport.icao}
            id={cardId("metars", b.airport.icao)}
            className={cardClass(flash, b.airport.icao)}
            style={{ borderLeft: `4px solid ${cardBorder(b.flightCategory)}` }}
          >
            <AirportHeader
              b={b}
              atis={atis}
              onOpenAtis={atis ? () => onOpenAtis(atis) : undefined}
              jump={{ tab: "metars", onJump }}
            />
            {b.metar ? (
              <MetarRawDisplay rawOb={b.metar.rawOb} />
            ) : (
              <p className="mt-3 text-sm text-slate-500">No METAR available</p>
            )}
            {b.metar?.reportTime && (
              <p className="mt-2 text-[10px] text-slate-500">
                Report {formatUtc(b.metar.reportTime)} · {airports.some((x) => x.airport.role === "departure") ? "route order" : "sorted W→E"}
              </p>
            )}
          </article>
        </Fragment>
        );
      })}
    </div>
  );
}

function TafCards({
  airports,
  departureUtc,
  enrouteMinutes,
  onOpenAtis,
  onJump,
  flash,
}: {
  airports: AirportBriefing[];
  departureUtc: string;
  enrouteMinutes: number;
} & CardNav) {
  const dep = new Date(departureUtc);
  return (
    <div className="space-y-3">
      <p className="text-xs text-slate-400">
        Badge = worst category in flight window (dep → enroute + 2h). Bold clauses in that window.
      </p>
      {airports.map((b, idx) => {
        const cat = worstCategoryInFlightWindow(b.taf, dep, enrouteMinutes);
        const depSnap = b.tafSnapshots?.dep;
        return (
          <Fragment key={b.airport.icao}>
          <SectionLabel airports={airports} index={idx} />
          <article
            key={b.airport.icao}
            id={cardId("tafs", b.airport.icao)}
            className={cardClass(flash, b.airport.icao)}
            style={{ borderLeft: `4px solid ${cardBorder(cat)}` }}
          >
            <AirportHeader
              b={b}
              category={cat}
              atis={atisFor(b)}
              onOpenAtis={atisFor(b) ? () => onOpenAtis(atisFor(b)!) : undefined}
              jump={{ tab: "tafs", onJump }}
            />
            {b.taf?.rawTAF ? (
              <>
                {depSnap?.summary && (
                  <p className="mt-3 text-sm font-medium text-slate-100">
                    At dep: {depSnap.summary}
                  </p>
                )}
                <TafRawDisplay
                  taf={b.taf}
                  departureUtc={departureUtc}
                  enrouteMinutes={enrouteMinutes}
                />
              </>
            ) : (
              <p className="mt-3 text-sm text-slate-500">No TAF available</p>
            )}
          </article>
        </Fragment>
        );
      })}
    </div>
  );
}

function LearnToggle({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label="Learn"
      onClick={onToggle}
      className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold ring-1 ${
        on
          ? "bg-cyan-500 text-slate-950 ring-cyan-400"
          : "bg-slate-800 text-slate-300 ring-slate-700"
      }`}
    >
      Learn
    </button>
  );
}

function VoteButtons({
  mark,
  onVote,
}: {
  mark: string | undefined;
  onVote: (vote: LearnVote) => void;
}) {
  const base = "rounded-md px-2 py-0.5 font-bold ring-1";
  return (
    <div className="mt-1.5 flex items-center gap-1">
      <button
        type="button"
        aria-label="Not applicable"
        aria-pressed={mark === "na"}
        onClick={() => onVote("na")}
        className={`${base} ${
          mark === "na"
            ? "bg-slate-700 text-white ring-slate-500"
            : "bg-slate-900 text-slate-300 ring-slate-700"
        }`}
      >
        N/A
      </button>
      <button
        type="button"
        aria-label="More relevant"
        title="More relevant"
        aria-pressed={mark === "up"}
        onClick={() => onVote("up")}
        className={`${base} ${
          mark === "up"
            ? "bg-emerald-800 text-emerald-100 ring-emerald-600"
            : "bg-slate-900 text-slate-300 ring-slate-700"
        }`}
      >
        ↑
      </button>
      <button
        type="button"
        aria-label="Less relevant"
        title="Less relevant"
        aria-pressed={mark === "down"}
        onClick={() => onVote("down")}
        className={`${base} ${
          mark === "down"
            ? "bg-amber-800 text-amber-100 ring-amber-600"
            : "bg-slate-900 text-slate-300 ring-slate-700"
        }`}
      >
        ↓
      </button>
    </div>
  );
}

/** Brief heading; Departure / Approach stands out (violet, icon, count). */
function GroupHeading({ g, count }: { g: NotamItem["group"]; count: number }) {
  if (g === "dep_apch") {
    return (
      <h4 className="mb-1.5 flex items-center gap-1.5 rounded-md bg-fuchsia-500/15 px-2 py-1 text-[12px] font-extrabold uppercase tracking-wide text-fuchsia-300 ring-1 ring-fuchsia-500/50">
        <span aria-hidden>✈</span>
        Departure / Approach
        <span className="ml-auto rounded-full bg-fuchsia-500/30 px-1.5 text-[10px] text-fuchsia-100">{count}</span>
      </h4>
    );
  }
  return (
    <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-400/90">
      {NOTAM_GROUP_LABELS[g]}
    </h4>
  );
}

const ALL_GROUP_ORDER: NotamItem["group"][] = [...NOTAM_GROUP_ORDER, "other"];

/** Every NOTAM for the airport (briefs cached before this change only have grouped ones). */
function allNotamsOf(b: AirportBriefing): NotamItem[] {
  if (b.notams?.length) return b.notams;
  return ALL_GROUP_ORDER.flatMap((g) => b.notamsByGroup[g] || []);
}

/**
 * "Show all": the full source list, by heading, in source order — includes OTHER (not in the
 * brief headings), crane / birds / wildlife (excluded from the brief) and Learn-hidden items.
 */
function AllNotams({
  notams,
  prefs,
  learnOn,
  departureUtc,
  enrouteMinutes,
  onUnmark,
}: {
  notams: NotamItem[];
  prefs: LearnPrefs;
  learnOn: boolean;
  departureUtc: string;
  enrouteMinutes: number;
  onUnmark: (n: NotamItem) => void;
}) {
  const sections: { key: string; label: string; items: NotamItem[] }[] = [
    ...ALL_GROUP_ORDER.map((g) => ({
      key: g,
      label: NOTAM_GROUP_LABELS[g],
      items: notams.filter((n) => !n.excluded && n.group === g),
    })),
    {
      key: "excluded",
      label: "CRANES / BIRDS / WILDLIFE (not in brief)",
      items: notams.filter((n) => n.excluded),
    },
  ];
  return (
    <div className="mt-3 space-y-3" data-all-notams>
      <p className="text-[11px] font-bold uppercase tracking-wide text-cyan-300">
        All NOTAMs ({notams.length})
      </p>
      {sections.map(({ key, label, items }) =>
        items.length ? (
          <div key={key}>
            {key === "dep_apch" ? (
              <GroupHeading g="dep_apch" count={items.length} />
            ) : (
              <h4 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-400/90">
                {label} <span className="text-slate-500">({items.length})</span>
              </h4>
            )}
            <ul className="space-y-2">
              {items.map((n) => {
                const hidden = learnOn && isNotamHidden(n, prefs);
                return (
                  <li key={n.id} className="rounded-lg bg-slate-950/80 px-2.5 py-2 ring-1 ring-slate-800">
                    {hidden && (
                      <div className="mb-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-slate-400">
                        Hidden by Learn
                        <button
                          type="button"
                          onClick={() => onUnmark(n)}
                          className="rounded-md bg-slate-900 px-2 py-0.5 text-slate-200 ring-1 ring-slate-700"
                        >
                          Unmark
                        </button>
                      </div>
                    )}
                    <NotamDisplay
                      notam={n}
                      departureUtc={departureUtc}
                      enrouteMinutes={enrouteMinutes}
                      highlightNonStandard={learnOn}
                    />
                  </li>
                );
              })}
            </ul>
          </div>
        ) : null
      )}
    </div>
  );
}

function NotamCards({
  airports,
  departureUtc,
  enrouteMinutes,
  onOpenAtis,
  onJump,
  flash,
  firs,
}: {
  airports: AirportBriefing[];
  departureUtc: string;
  enrouteMinutes: number;
  firs?: BriefingResponse["firs"];
} & CardNav) {
  const winEndMin = enrouteMinutes + 60;
  const [prefs, setPrefs] = useState<LearnPrefs>(emptyLearnPrefs);
  useEffect(() => {
    setPrefs(loadLearnPrefs());
  }, []);

  function commit(next: LearnPrefs) {
    setPrefs(next);
    saveLearnPrefs(next);
  }

  const learnOn = prefs.learnOn;
  const [showAll, setShowAll] = useState<Record<string, boolean>>({});

  return (
    <div className="space-y-4">
      <FirNotams firs={firs} departureUtc={departureUtc} enrouteMinutes={enrouteMinutes} />
      <div className="flex justify-end">
        <LearnToggle on={learnOn} onToggle={() => commit({ ...prefs, learnOn: !learnOn })} />
      </div>
      <p className="text-xs text-slate-400">
        B)–C) period overlapping DEP → ARR+60 min (+{winEndMin} min) is bold; outside it is muted grey.
        Closures / ILS U/S in bold red; NOT AUTH and LDA/TODA/ASDA orange; RSC 6 green, 5 blue, 3–4
        yellow, 1–2 red.
      </p>
      {learnOn && (
        <p className="text-[11px] leading-snug text-slate-500">
          N/A hides a NOTAM and later ones with the same location or type. Up and down only reorder
          inside each heading. Unusual words are red.
        </p>
      )}
      {airports.map((b, idx) => {
        const hidden: NotamItem[] = [];
        const groups = NOTAM_GROUP_ORDER.map((g) => {
          const list = b.notamsByGroup[g] || [];
          // Departure / Approach is never hidden or reordered by Learn.
          const applied = applyLearnToGroup(list, prefs, learnOn && g !== "dep_apch");
          hidden.push(...applied.hidden);
          return { g, visible: applied.visible, sourceCount: list.length };
        });
        const anySource = groups.some((g) => g.sourceCount > 0);
        const icao = b.airport.icao;
        const open = !!showAll[icao];
        const all = allNotamsOf(b);
        return (
          <Fragment key={b.airport.icao}>
          <SectionLabel airports={airports} index={idx} />
          <article
            key={b.airport.icao}
            id={cardId("notams", b.airport.icao)}
            className={cardClass(flash, b.airport.icao)}
          >
            <AirportHeader
              b={b}
              atis={atisFor(b)}
              onOpenAtis={atisFor(b) ? () => onOpenAtis(atisFor(b)!) : undefined}
              jump={{ tab: "notams", onJump }}
            />
            {!open ? (
            <div className="mt-3 space-y-3">
              {groups.map(({ g, visible }) => {
                if (!visible.length) return null;
                return (
                  <div key={g}>
                    <GroupHeading g={g} count={visible.length} />
                    <ul className="space-y-2">
                      {visible.map((n) => {
                        const odd = learnOn && nonStandardTokens(n.text, n.icao).length > 0;
                        return (
                          <li
                            key={n.id}
                            className={`rounded-lg bg-slate-950/80 px-2.5 py-2 ring-1 ${
                              odd ? "ring-red-700/80" : "ring-slate-800"
                            }`}
                          >
                            <NotamDisplay
                              notam={n}
                              departureUtc={departureUtc}
                              enrouteMinutes={enrouteMinutes}
                              highlightNonStandard={learnOn}
                            />
                            {learnOn && n.group !== "dep_apch" && (
                              <VoteButtons
                                mark={directMark(prefs, n)}
                                onVote={(vote) => commit(voteNotam(prefs, n, vote))}
                              />
                            )}
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })}
              {learnOn && hidden.length > 0 && (
                <details className="rounded-lg bg-slate-950/50 px-2.5 py-2 ring-1 ring-slate-800">
                  <summary className="cursor-pointer text-[11px] font-bold uppercase tracking-wide text-slate-400">
                    Hidden ({hidden.length})
                  </summary>
                  <ul className="mt-2 space-y-2">
                    {hidden.map((n) => (
                      <li
                        key={n.id}
                        className="rounded-lg bg-slate-950/80 px-2.5 py-2 ring-1 ring-slate-800"
                      >
                        <div className="mb-1 text-[10px] font-bold uppercase tracking-wide text-amber-400/80">
                          {NOTAM_GROUP_LABELS[n.group]}
                        </div>
                        <NotamDisplay
                          notam={n}
                          departureUtc={departureUtc}
                          enrouteMinutes={enrouteMinutes}
                          highlightNonStandard
                        />
                        <button
                          type="button"
                          onClick={() => commit(unmarkNotam(prefs, n))}
                          className="mt-1.5 rounded-md bg-slate-900 px-2 py-0.5 font-bold text-slate-200 ring-1 ring-slate-700"
                        >
                          Unmark
                        </button>
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {!anySource && (
                <p className="text-sm text-slate-500">
                  No grouped NOTAMs (RUNWAYS / TAXIWAYS / APPROACH / FUEL / LIGHTING). Crane, birds, and
                  wildlife are excluded.
                </p>
              )}
            </div>
            ) : (
              <AllNotams
                notams={all}
                prefs={prefs}
                learnOn={learnOn}
                departureUtc={departureUtc}
                enrouteMinutes={enrouteMinutes}
                onUnmark={(n) => commit(unmarkNotam(prefs, n))}
              />
            )}
            {all.length > 0 && (
              <button
                type="button"
                aria-expanded={open}
                onClick={() => {
                  setShowAll((cur) => ({ ...cur, [icao]: !open }));
                  if (open) {
                    requestAnimationFrame(() =>
                      document.getElementById(cardId("notams", icao))?.scrollIntoView({ block: "start" })
                    );
                  }
                }}
                className={`mt-3 w-full rounded-lg py-2 text-xs font-bold ring-1 ${
                  open
                    ? "bg-slate-800 text-slate-200 ring-slate-600"
                    : "bg-slate-950/60 text-cyan-300 ring-cyan-800/70"
                }`}
              >
                {open ? `Collapse ▲ (back to ${icao} brief)` : `Show all NOTAMs (${all.length}) ▼`}
              </button>
            )}
          </article>
        </Fragment>
        );
      })}
    </div>
  );
}

const TAB_ORDER: TabKey[] = ["metars", "tafs", "notams"];

export function BriefingResults({ data }: { data: BriefingResponse }) {
  const [tab, setTab] = useState<TabKey>("metars");
  const [atisLink, setAtisLink] = useState<AtisLink | null>(null);
  const [touchStart, setTouchStart] = useState<{ x: number; y: number } | null>(null);
  const [jumpTo, setJumpTo] = useState<{ tab: TabKey; icao: string; n: number } | null>(null);
  const [flash, setFlash] = useState<string | null>(null);

  // Per-airport METAR/TAF/NOTAM row: switch tab, then scroll to and flash that airport.
  function onJump(k: TabKey, icao: string) {
    setTab(k);
    setJumpTo({ tab: k, icao, n: Date.now() });
  }
  useEffect(() => {
    if (!jumpTo || jumpTo.tab !== tab) return;
    const raf = requestAnimationFrame(() => {
      document.getElementById(cardId(jumpTo.tab, jumpTo.icao))?.scrollIntoView({ block: "start" });
      setFlash(jumpTo.icao);
    });
    const t = window.setTimeout(() => setFlash(null), 1600);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(t);
    };
  }, [jumpTo, tab]);

  // Swipe left/right on the briefing to move between METARs, TAFs and NOTAMs.
  function onTouchEnd(e: TouchEvent) {
    if (!touchStart) return;
    const t = e.changedTouches[0];
    const dx = t.clientX - touchStart.x;
    const dy = t.clientY - touchStart.y;
    setTouchStart(null);
    if (Math.abs(dx) < 70 || Math.abs(dx) < Math.abs(dy) * 1.8) return;
    const i = TAB_ORDER.indexOf(tab);
    const next = TAB_ORDER[i + (dx < 0 ? 1 : -1)];
    if (next) {
      setTab(next);
      window.scrollTo({ top: 0 });
    }
  }

  return (
    <div className="space-y-4">
      <Tabs active={tab} onChange={setTab} />

      <div
        role="tabpanel"
        onTouchStart={(e) => {
          const t = e.touches[0];
          const el = e.target as HTMLElement;
          // Ignore swipes that start inside horizontally scrolling content.
          if (el.closest("[data-hscroll], pre, table")) return setTouchStart(null);
          setTouchStart({ x: t.clientX, y: t.clientY });
        }}
        onTouchEnd={onTouchEnd}
      >
        {tab === "metars" && (
          <MetarCards airports={data.airports} onOpenAtis={setAtisLink} onJump={onJump} flash={flash} />
        )}
        {tab === "tafs" && (
          <TafCards
            airports={data.airports}
            departureUtc={data.departureUtc}
            enrouteMinutes={data.enrouteMinutes}
            onOpenAtis={setAtisLink}
            onJump={onJump}
            flash={flash}
          />
        )}
        {tab === "notams" && (
          <NotamCards
            airports={data.airports}
            departureUtc={data.departureUtc}
            enrouteMinutes={data.enrouteMinutes}
            onOpenAtis={setAtisLink}
            onJump={onJump}
            flash={flash}
            firs={data.firs}
          />
        )}
      </div>

      {data.warnings.length > 0 && (
        <div className="rounded-lg border border-amber-700/50 bg-amber-950/40 px-3 py-2 text-xs text-amber-200">
          {data.warnings.map((w, i) => (
            <p key={i}>⚠ {w}</p>
          ))}
        </div>
      )}

      <p className="text-[10px] leading-relaxed text-slate-600">{data.coverageNote}</p>
      <p className="text-[10px] text-slate-600">
        NOTAM source: {data.notamSource} · Generated {formatUtc(data.generatedAt)}
      </p>

      <AtisSheet link={atisLink} onClose={() => setAtisLink(null)} />
    </div>
  );
}
