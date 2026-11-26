"use client";

import { useEffect, useState } from "react";

/** dd hh:mm */
export function ddhhmmUtc(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** EET as h:mm (ARR - DEP). */
export function eetText(ms: number): string {
  const mins = Math.max(0, Math.round(ms / 60_000));
  return `${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, "0")}`;
}

export function arrivalFromSchedule(
  departureUtc: string | null | undefined,
  enrouteMinutes: number | null | undefined
): Date | null {
  if (!departureUtc) return null;
  const dep = new Date(departureUtc);
  if (!Number.isFinite(dep.getTime())) return null;
  return new Date(dep.getTime() + Math.max(0, enrouteMinutes ?? 0) * 60_000);
}

/**
 * Always-on top strip.
 * Line 1 (centered): current dd hh:mm UTC.
 * Line 2: DEP dd hh:mm ---EET h:mm---> ARR dd hh:mm.
 */
export function UtcClockStrip({
  departureUtc,
  enrouteMinutes,
}: {
  departureUtc?: string | null;
  enrouteMinutes?: number | null;
}) {
  // null until mounted: the static export is prerendered at build time, so rendering the
  // build-time clock would cause a hydration mismatch.
  const [now, setNow] = useState<Date | null>(null);

  useEffect(() => {
    const tick = () => setNow(new Date());
    tick();
    const id = window.setInterval(tick, 15_000);
    return () => window.clearInterval(id);
  }, []);

  const dep = departureUtc ? new Date(departureUtc) : null;
  const depOk = dep && Number.isFinite(dep.getTime());
  const arr = arrivalFromSchedule(departureUtc, enrouteMinutes);
  const eet = depOk && arr ? eetText(arr.getTime() - dep!.getTime()) : null;

  return (
    <div
      className="fixed inset-x-0 top-0 z-50 border-b border-cyan-500/30 px-3 pb-1.5 shadow-lg shadow-black/50"
      style={{
        backgroundColor: "rgba(0, 0, 0, 0.92)",
        backdropFilter: "blur(6px)",
        WebkitBackdropFilter: "blur(6px)",
        paddingTop: "max(0.3rem, env(safe-area-inset-top))",
      }}
      aria-label="UTC times"
    >
      <div className="mx-auto max-w-lg font-mono tabular-nums">
        <div className="flex items-baseline justify-center gap-1.5 text-[26px] font-extrabold leading-tight tracking-tight text-white">
          {now ? ddhhmmUtc(now) : "-- --:--"}
          <span className="text-sm font-bold text-cyan-300">UTC</span>
        </div>
        <div className="flex items-center gap-1.5 text-[16px] font-bold leading-snug text-slate-100">
          <div className="flex shrink-0 items-baseline gap-1">
            <span className="text-[10px] font-bold tracking-wider text-emerald-400">DEP</span>
            {depOk ? ddhhmmUtc(dep!) : "—"}
          </div>
          {/* ---EET h:mm---> connector */}
          <div
            className="flex min-w-0 flex-1 items-center text-cyan-300"
            aria-label={eet ? `en-route time ${eet}` : undefined}
          >
            <span className="h-0 min-w-[6px] flex-1 border-t-2 border-dashed border-cyan-400/70" />
            <span className="shrink-0 whitespace-nowrap px-1 text-[11px] font-bold tracking-wide">
              EET {eet ?? "—"}
            </span>
            <span className="h-0 min-w-[6px] flex-1 border-t-2 border-dashed border-cyan-400/70" />
            <span className="-ml-0.5 shrink-0 text-[11px] leading-none" aria-hidden>
              ▶
            </span>
          </div>
          <div className="flex shrink-0 items-baseline gap-1">
            <span className="text-[10px] font-bold tracking-wider text-amber-400">ARR</span>
            {arr ? ddhhmmUtc(arr) : "—"}
          </div>
        </div>
      </div>
    </div>
  );
}
