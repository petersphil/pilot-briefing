"use client";

import { useState } from "react";
import { NotamDisplay } from "./NotamDisplay";
import { FIR_GROUP_LABELS, FIR_GROUP_ORDER, FIR_NEARBY_NM } from "@/lib/fir-notams";
import { notamOverlapsFlightWindow } from "@/lib/notam-display";
import type { FirBriefing, FirNotamItem } from "@/lib/types";

function Grouped({
  items,
  departureUtc,
  enrouteMinutes,
}: {
  items: FirNotamItem[];
  departureUtc: string;
  enrouteMinutes: number;
}) {
  return (
    <div className="space-y-3">
      {FIR_GROUP_ORDER.map((g) => {
        const list = items.filter((n) => n.firGroup === g);
        if (!list.length) return null;
        return (
          <div key={g}>
            <h5 className="mb-1 text-[11px] font-bold uppercase tracking-wide text-amber-400/90">
              {FIR_GROUP_LABELS[g]} <span className="text-slate-500">({list.length})</span>
            </h5>
            <ul className="space-y-2">
              {list.map((n) => (
                <li key={n.id} className="rounded-lg bg-slate-950/80 px-2.5 py-2 ring-1 ring-slate-800">
                  <NotamDisplay notam={n} departureUtc={departureUtc} enrouteMinutes={enrouteMinutes} />
                </li>
              ))}
            </ul>
          </div>
        );
      })}
    </div>
  );
}

function FirBlock({
  f,
  departureUtc,
  enrouteMinutes,
}: {
  f: FirBriefing;
  departureUtc: string;
  enrouteMinutes: number;
}) {
  const [open, setOpen] = useState(f.containsAirports.length > 0);
  const [all, setAll] = useState(false);
  const nearby = f.items.filter((n) => n.nearby);
  const dep = new Date(departureUtc);
  const inWin = nearby.filter((n) => notamOverlapsFlightWindow(n, dep, enrouteMinutes)).length;
  const shown = all ? f.items : nearby;
  return (
    <div id={`fir-${f.fir}`} className="scroll-mt-28 rounded-lg bg-slate-900/80 ring-1 ring-slate-800">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
      >
        <span className="min-w-0">
          <span className="font-mono text-sm font-bold text-white">{f.fir}</span>{" "}
          <span className="text-xs text-slate-400">{f.name}</span>
          {f.containsAirports.length > 0 && (
            <span className="block truncate text-[10px] text-cyan-300/80">
              {f.containsAirports.join(", ")}
            </span>
          )}
        </span>
        <span className="flex shrink-0 items-center gap-1.5">
          <span
            className={`rounded-full px-2 py-0.5 text-[11px] font-bold ${
              inWin ? "bg-amber-500/20 text-amber-300 ring-1 ring-amber-600/60" : "bg-slate-800 text-slate-400"
            }`}
            title="Near briefed airports / area-wide (total FIR-level)"
          >
            {f.error ? "!" : `${nearby.length}/${f.items.length}`}
          </span>
          <span className="text-xs text-slate-500">{open ? "▲" : "▼"}</span>
        </span>
      </button>
      {open && (
        <div className="space-y-3 border-t border-slate-800 px-3 pb-3 pt-2">
          {f.error ? (
            <p className="text-xs text-amber-300">Couldn&apos;t load {f.fir}: {f.error}</p>
          ) : shown.length ? (
            <Grouped items={shown} departureUtc={departureUtc} enrouteMinutes={enrouteMinutes} />
          ) : (
            <p className="text-xs text-slate-500">
              No FIR-level NOTAMs within {FIR_NEARBY_NM} NM of briefed airports or area-wide.
            </p>
          )}
          {!f.error && f.items.length > nearby.length && (
            <button
              type="button"
              aria-expanded={all}
              onClick={() => {
                setAll(!all);
                if (all)
                  requestAnimationFrame(() =>
                    document.getElementById(`fir-${f.fir}`)?.scrollIntoView({ block: "start" })
                  );
              }}
              className={`w-full rounded-lg py-2 text-xs font-bold ring-1 ${
                all ? "bg-slate-800 text-slate-200 ring-slate-600" : "bg-slate-950/60 text-cyan-300 ring-cyan-800/70"
              }`}
            >
              {all ? `Collapse ▲ (${f.fir} nearby only)` : `Show all ${f.fir} (${f.items.length}) ▼`}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

/** Collapsed "FIR NOTAMs" section at the top of the NOTAMs tab. */
export function FirNotams({
  firs,
  departureUtc,
  enrouteMinutes,
}: {
  firs?: FirBriefing[];
  departureUtc: string;
  enrouteMinutes: number;
}) {
  const [open, setOpen] = useState(false);
  if (!firs?.length) return null;
  const nearbyTotal = firs.reduce((s, f) => s + f.items.filter((n) => n.nearby).length, 0);
  return (
    <section className="rounded-xl bg-slate-900/90 ring-1 ring-cyan-900/70" data-fir-section>
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
        className="flex w-full items-center justify-between px-3 py-3 text-left"
      >
        <span>
          <span className="text-sm font-bold text-white">FIR NOTAMs</span>
          <span className="block text-[11px] text-slate-400">
            {firs.length} Canadian FIRs · {nearbyTotal} near briefed airports or area-wide
          </span>
        </span>
        <span className="text-sm text-cyan-300">{open ? "▲" : "▼"}</span>
      </button>
      {open && (
        <div className="space-y-2 px-2 pb-2">
          <p className="px-1 text-[10px] leading-snug text-slate-500">
            FIR-level NOTAMs only (A) = FIR). Default: within {FIR_NEARBY_NM} NM of a briefed airport,
            or area-wide. Chip = shown / total. Muted = outside DEP→ARR+60.
          </p>
          {firs.map((f) => (
            <FirBlock key={f.fir} f={f} departureUtc={departureUtc} enrouteMinutes={enrouteMinutes} />
          ))}
        </div>
      )}
    </section>
  );
}
