"use client";

import { useState } from "react";
import {
  activeEntry,
  addAirport,
  applyDelta,
  deltaSize,
  removeAirport,
  restoreAirport,
  restoreDefaults,
  setApplyToPair,
  setDelta,
  type CustomStore,
  type Delta,
  type LegCustomRef,
  type ListName,
} from "@/lib/roster-custom";
import { lookupIcao } from "@/lib/airports";

/**
 * Edit the alternates and en-route airports of the roster leg being briefed. Changes are saved in
 * this browser only (localStorage) and the parent re-runs the briefing with the new airport set.
 */
export function LegAirportsEditor({
  customRef,
  store,
  onStoreChange,
  busy,
}: {
  customRef: LegCustomRef;
  store: CustomStore;
  onStoreChange: (s: CustomStore) => void;
  busy: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [inputs, setInputs] = useState<Record<ListName, string>>({ alternates: "", enroute: "" });
  const [errors, setErrors] = useState<Record<ListName, string | null>>({ alternates: null, enroute: null });

  const { legKey, pairKey, departure, destination } = customRef;
  const entry = activeEntry(store, legKey, pairKey);
  const applyToPair = entry.scope !== "leg";
  const auto = { alternates: customRef.autoAlternates, enroute: customRef.autoEnroute };
  const eff = applyDelta(auto, entry.delta, [departure, destination]);
  const custom = deltaSize(entry.delta);
  const pairLabel = `${departure} → ${destination}`;
  const scope = applyToPair ? "pair" : "leg";

  function commit(d: Delta) {
    onStoreChange(setDelta(store, scope, legKey, pairKey, d));
  }

  function add(list: ListName) {
    const r = addAirport(entry.delta, list, inputs[list], { autoAlternates: auto.alternates, autoEnroute: auto.enroute, departure, destination });
    if (!r.ok) {
      setErrors((e) => ({ ...e, [list]: r.error }));
      return;
    }
    setErrors((e) => ({ ...e, [list]: null }));
    setInputs((i) => ({ ...i, [list]: "" }));
    commit(r.delta);
  }

  function lists(list: ListName, title: string) {
    const shown = eff[list];
    const hidden = auto[list].filter((c) => entry.delta[list].remove.includes(c));
    return (
      <div className="mt-3" data-testid={`edit-${list}`}>
        <p className="text-[11px] font-bold uppercase tracking-wide text-slate-400">{title}</p>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {shown.length === 0 && <span className="text-xs text-slate-500">None</span>}
          {shown.map((c) => (
            <span
              key={c}
              data-testid="airport-chip"
              title={lookupIcao(c)?.name || c}
              className={`inline-flex items-center gap-1 rounded-lg py-1 pl-2.5 pr-1 text-xs font-semibold ring-1 ${
                auto[list].includes(c) ? "bg-slate-800 text-slate-100 ring-slate-600" : "bg-cyan-950/60 text-cyan-100 ring-cyan-700"
              }`}
            >
              {c}
              {!auto[list].includes(c) && <span className="text-[9px] font-bold text-cyan-400">ADDED</span>}
              <button
                type="button"
                disabled={busy}
                aria-label={`Remove ${c}`}
                data-testid={`remove-${c}`}
                onClick={() => commit(removeAirport(entry.delta, list, c, auto[list]))}
                className="flex h-6 w-6 items-center justify-center rounded-md text-sm text-slate-300 hover:bg-slate-700 disabled:opacity-40"
              >
                ×
              </button>
            </span>
          ))}
        </div>
        {hidden.length > 0 && (
          <p className="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-slate-500">
            Hidden:
            {hidden.map((c) => (
              <button
                key={c}
                type="button"
                disabled={busy}
                onClick={() => commit(restoreAirport(entry.delta, list, c))}
                className="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-amber-300 ring-1 ring-amber-900"
                aria-label={`Restore ${c}`}
              >
                {c} ↺
              </button>
            ))}
          </p>
        )}
        <form
          className="mt-2 flex gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            add(list);
          }}
        >
          <input
            value={inputs[list]}
            onChange={(e) => {
              setInputs((i) => ({ ...i, [list]: e.target.value.toUpperCase() }));
              setErrors((x) => ({ ...x, [list]: null }));
            }}
            placeholder="ICAO or IATA (e.g. CYYC)"
            aria-label={`Add ${title.toLowerCase()} airport`}
            data-testid={`add-input-${list}`}
            maxLength={4}
            autoCapitalize="characters"
            autoCorrect="off"
            spellCheck={false}
            className="min-w-0 flex-1 rounded-lg bg-slate-950 px-3 py-2 text-base text-white ring-1 ring-slate-700 placeholder:text-slate-600 focus:ring-cyan-500 sm:text-sm"
          />
          <button
            type="submit"
            disabled={busy || !inputs[list].trim()}
            data-testid={`add-btn-${list}`}
            className="shrink-0 rounded-lg bg-cyan-600 px-4 py-2 text-sm font-bold text-white disabled:opacity-40"
          >
            Add
          </button>
        </form>
        {errors[list] && (
          <p role="alert" data-testid={`add-error-${list}`} className="mt-1 text-xs text-red-300">
            {errors[list]}
          </p>
        )}
      </div>
    );
  }

  return (
    <section className="mb-3 rounded-xl bg-slate-900/70 ring-1 ring-slate-800" data-testid="leg-airports-editor">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        data-testid="edit-airports-toggle"
        className="flex w-full items-center justify-between gap-2 px-3 py-2.5 text-left"
      >
        <span className="min-w-0 text-xs">
          <span className="font-bold text-cyan-300">✎ Alternates &amp; en-route</span>
          <span className="ml-1.5 text-slate-500">
            {custom > 0 ? `customised (${applyToPair ? `all ${pairLabel}` : "this leg"})` : "auto-picked"}
          </span>
        </span>
        <span className="text-slate-400" aria-hidden>
          {open ? "▴" : "▾"}
        </span>
      </button>
      {open && (
        <div className="border-t border-slate-800 px-3 pb-3 pt-1">
          {lists("alternates", "Alternates")}
          {lists("enroute", "En-route")}
          <label className="mt-4 flex items-start gap-2 text-xs text-slate-200">
            <input
              type="checkbox"
              checked={applyToPair}
              disabled={busy}
              data-testid="apply-pair-toggle"
              onChange={(e) => onStoreChange(setApplyToPair(store, e.target.checked, legKey, pairKey))}
              className="mt-0.5 h-5 w-5 shrink-0 accent-cyan-500"
            />
            <span>
              Apply to all legs {pairLabel}
              <span className="block text-[11px] text-slate-500">
                {applyToPair ? "Every current and future leg with this pair uses these airports." : "Only this leg (flight, date and pair) uses these airports."}
              </span>
            </span>
          </label>
          <div className="mt-3 flex items-center justify-between gap-2">
            <button
              type="button"
              disabled={busy || custom === 0}
              data-testid="restore-defaults"
              onClick={() => {
                setErrors({ alternates: null, enroute: null });
                onStoreChange(restoreDefaults(store, scope, legKey, pairKey));
              }}
              className="rounded-lg px-3 py-2 text-xs font-semibold text-amber-300 ring-1 ring-amber-900 disabled:opacity-40"
            >
              Restore defaults
            </button>
            <p className="text-right text-[10px] text-slate-600">Saved on this device only.</p>
          </div>
        </div>
      )}
    </section>
  );
}
