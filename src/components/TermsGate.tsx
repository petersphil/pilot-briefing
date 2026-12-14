"use client";

import { useState } from "react";
import { TERMS_SECTIONS, TERMS_TITLE } from "@/lib/terms";

/** Full-screen terms dialog. mode "gate": must tick and agree; mode "view": read-only with Close. */
export function TermsDialog({
  mode,
  onAccept,
  onClose,
}: {
  mode: "gate" | "view";
  onAccept?: () => void;
  onClose?: () => void;
}) {
  const [checked, setChecked] = useState(false);
  return (
    <div
      className="fixed inset-0 z-[100] flex items-end justify-center bg-black/80 p-3 sm:items-center"
      role="dialog"
      aria-modal="true"
      aria-labelledby="terms-title"
      data-testid="terms-dialog"
    >
      <div className="flex max-h-[92dvh] w-full max-w-lg flex-col rounded-2xl bg-slate-900 ring-1 ring-slate-700">
        <h2 id="terms-title" className="border-b border-slate-800 px-4 py-3 text-base font-bold text-white">
          {TERMS_TITLE}
        </h2>
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 text-sm leading-relaxed text-slate-300">
          {TERMS_SECTIONS.map((s) => (
            <section key={s.heading}>
              <h3 className="text-xs font-bold uppercase tracking-wider text-cyan-300">{s.heading}</h3>
              <p>
                {s.heading === "Contact" ? <a className="text-cyan-300 underline" href={`mailto:${s.body}`}>{s.body}</a> : s.body}
              </p>
            </section>
          ))}
        </div>
        <div className="space-y-3 border-t border-slate-800 px-4 py-3">
          {mode === "gate" ? (
            <>
              <label className="flex items-start gap-2 text-sm text-slate-100">
                <input
                  type="checkbox"
                  checked={checked}
                  onChange={(e) => setChecked(e.target.checked)}
                  className="mt-0.5 h-5 w-5 accent-cyan-500"
                  data-testid="terms-agree"
                />
                I have read and agree to these terms.
              </label>
              <button
                type="button"
                disabled={!checked}
                onClick={onAccept}
                className="w-full rounded-xl bg-gradient-to-r from-cyan-500 to-teal-400 px-4 py-3 text-sm font-bold uppercase tracking-wide text-slate-950 disabled:opacity-40"
              >
                Continue
              </button>
            </>
          ) : (
            <button type="button" onClick={onClose} className="w-full rounded-xl px-4 py-3 text-sm font-semibold text-cyan-300 ring-1 ring-cyan-800">
              Close
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
