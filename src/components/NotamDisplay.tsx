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

  return (
    <div className={overlaps ? "" : "opacity-60"} data-notam-window={overlaps ? "in" : "out"}>
    {period && (
      <p className="mb-0.5 font-mono text-[10px] text-slate-500">
        Outside DEP→ARR+60 ·{" "}
        {period.start != null ? notamTimeShort(period.start) : "—"} →{" "}
        {period.perm ? "PERM" : period.end != null ? `${notamTimeShort(period.end)}${period.est ? " EST" : ""}` : "—"}
      </p>
    )}
    <pre className="whitespace-pre-wrap break-words font-mono text-[11px] leading-snug">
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
