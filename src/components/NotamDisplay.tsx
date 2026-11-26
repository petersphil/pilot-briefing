"use client";

import { Fragment, type CSSProperties } from "react";
import {
  notamOverlapsFlightWindow,
  notamPeriod,
  notamTimeShort,
  rscColor,
  tokenizeNotamForDisplay,
  type NotamDisplayToken,
} from "@/lib/notam-display";
import { splitLearnTokens } from "@/lib/notam-learn";
import type { NotamItem } from "@/lib/types";

function tokenStyle(t: NotamDisplayToken, overlaps: boolean): CSSProperties {
  const style: CSSProperties = {};
  if (t.kind === "hazard") {
    style.fontWeight = 700;
    style.color = "#ef4444";
    return style;
  }
  if (t.kind === "caution") {
    style.fontWeight = 700;
    style.color = "#f97316"; // orange: NOT AUTH, LDA/TODA/ASDA
    return style;
  }
  if (t.kind === "proc") {
    // Departure / approach procedure, minima, climb gradient
    style.fontWeight = 700;
    style.color = "#f0abfc";
    style.backgroundColor = "rgba(168, 85, 247, 0.22)";
    style.borderRadius = 3;
    return style;
  }
  if (t.kind === "rsc" && t.rscLevel != null) {
    const c = rscColor(t.rscLevel);
    if (c) {
      style.color = c;
      style.fontWeight = 700;
      return style;
    }
  }
  if (t.bold || overlaps) {
    style.fontWeight = 700;
    style.color = "#e2e8f0";
  } else {
    // Outside [DEP, ARR+60]: muted grey, still readable
    style.fontWeight = 400;
    style.color = "#7c8798";
  }
  return style;
}

export function NotamDisplay({
  notam,
  departureUtc,
  enrouteMinutes,
  highlightNonStandard = false,
}: {
  notam: NotamItem;
  departureUtc: string;
  enrouteMinutes: number;
  /** Learn mode: paint tokens outside the fixed aviation list red. */
  highlightNonStandard?: boolean;
}) {
  const dep = new Date(departureUtc);
  const overlaps = notamOverlapsFlightWindow(notam, dep, enrouteMinutes);
  const tokens = tokenizeNotamForDisplay(notam.text, overlaps);

  const period = overlaps ? null : notamPeriod(notam);
  const hasTable = /GROUND\s+SPEED|CLIMB\s+RATE/i.test(notam.text);

  return (
    <div className={overlaps ? "" : "opacity-60"} data-notam-window={overlaps ? "in" : "out"}>
    {period && (
      <p className="mb-0.5 font-mono text-[10px] text-slate-500">
        Outside DEP→ARR+60 ·{" "}
        {period.start != null ? notamTimeShort(period.start) : "—"} →{" "}
        {period.perm ? "PERM" : period.end != null ? `${notamTimeShort(period.end)}${period.est ? " EST" : ""}` : "—"}
      </p>
    )}
    {/* Climb-rate tables (GROUND SPEED / FT/NM columns) keep their alignment: no wrap, scroll sideways. */}
    <pre
      className={`font-mono text-[11px] leading-snug ${
        hasTable ? "overflow-x-auto whitespace-pre pb-1" : "whitespace-pre-wrap break-words"
      }`}
      data-hscroll={hasTable ? "" : undefined}
    >
      {tokens.map((t, i) => {
        if (!highlightNonStandard || t.kind !== "text") {
          return (
            <span key={i} style={tokenStyle(t, overlaps)}>
              {t.text}
            </span>
          );
        }
        const parts = splitLearnTokens(t.text, notam.icao);
        return (
          <Fragment key={i}>
            {parts.map((part, j) => (
              <span
                key={j}
                style={
                  part.nonStandard
                    ? { ...tokenStyle(t, overlaps), color: "#ef4444", fontWeight: 700 }
                    : tokenStyle(t, overlaps)
                }
                title={part.nonStandard ? "Non-standard term" : undefined}
              >
                {part.text}
              </span>
            ))}
          </Fragment>
        );
      })}
    </pre>
    </div>
  );
}
