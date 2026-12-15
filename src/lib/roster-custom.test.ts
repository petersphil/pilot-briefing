import test from "node:test";
import assert from "node:assert/strict";
import { legAirports } from "./roster-brief";
import {
  emptyDelta, emptyStore, applyDelta, customizedLegAirports, addAirport, removeAirport, restoreAirport,
  setDelta, setApplyToPair, restoreDefaults, activeEntry, pairKeyOf, legKeyOf, pruneStore, parseStore,
  resolveKnownAirport, isDeltaEmpty, MAX_PER_LIST, type Delta,
} from "./roster-custom";

// Synthetic legs only.
const mk = (flightNo: string, day: string) => ({
  depIata: "YYZ", arrIata: "CUN", depIcao: "CYYZ", arrIcao: "MMUN",
  depUtc: `2027-01-${day}T14:40:00Z`, flightNo,
});
const L1 = mk("F8 100", "14");
const L2 = mk("F8 100", "21");
const auto = legAirports(L1);
const ctx = () => ({ autoAlternates: auto.alternates, autoEnroute: auto.enroute, departure: auto.departure, destination: auto.destination });

test("auto picks exist for the test pair", () => {
  assert.deepEqual(auto.alternates, ["MMMD", "MMCZ"]);
  assert.ok(auto.enroute.length > 0);
});

test("keys: pair is DEP>ARR (ICAO), leg adds flight and UTC date", () => {
  assert.equal(pairKeyOf(L1), "CYYZ>MMUN");
  assert.equal(legKeyOf(L1), "F8 100|2027-01-14|CYYZ>MMUN");
  assert.notEqual(legKeyOf(L1), legKeyOf(L2));
});

test("no customisation: result equals auto", () => {
  const r = customizedLegAirports(auto, emptyStore(), legKeyOf(L1), pairKeyOf(L1));
  assert.deepEqual(r, auto);
});

test("resolve: ICAO and IATA accepted, unknown rejected", () => {
  assert.equal(resolveKnownAirport("cyyc")?.icao, "CYYC");
  assert.equal(resolveKnownAirport("YYC")?.icao, "CYYC");
  assert.equal(resolveKnownAirport("ZZZZ"), null);
  assert.equal(resolveKnownAirport("Q"), null);
  assert.equal(resolveKnownAirport("CY YC"), null);
});

test("add: validated, de-duplicated, dep/dest refused", () => {
  const ok = addAirport(emptyDelta(), "alternates", " yyc ", ctx());
  assert.ok(ok.ok && ok.icao === "CYYC");
  if (!ok.ok) return;
  assert.deepEqual(ok.delta.alternates.add, ["CYYC"]);
  const bad = addAirport(emptyDelta(), "alternates", "ZZZZ", ctx());
  assert.ok(!bad.ok && /not in the airport database/.test(bad.error));
  assert.ok(!addAirport(ok.delta, "alternates", "CYYC", ctx()).ok); // duplicate
  assert.ok(!addAirport(emptyDelta(), "enroute", "CYYZ", ctx()).ok); // departure
  assert.ok(!addAirport(emptyDelta(), "alternates", "CUN", ctx()).ok); // destination via IATA
  assert.ok(!addAirport(emptyDelta(), "alternates", "", ctx()).ok);
  // an auto alternate is already there
  assert.ok(!addAirport(emptyDelta(), "alternates", "MMMD", ctx()).ok);
  // an alternate cannot be added to en-route as well
  assert.ok(!addAirport(ok.delta, "enroute", "CYYC", ctx()).ok);
});

test("add never mutates its input", () => {
  const d = emptyDelta();
  addAirport(d, "enroute", "CYYC", ctx());
  assert.ok(isDeltaEmpty(d));
});

test("remove: auto airport is hidden, added airport is dropped; restore brings it back", () => {
  const first = auto.alternates[0];
  let d = removeAirport(emptyDelta(), "alternates", first, auto.alternates);
  assert.deepEqual(d.alternates.remove, [first]);
  assert.deepEqual(applyDelta(auto, d).alternates, auto.alternates.slice(1));
  d = restoreAirport(d, "alternates", first);
  assert.deepEqual(applyDelta(auto, d).alternates, auto.alternates);
  const r = addAirport(emptyDelta(), "alternates", "CYYC", ctx());
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual(applyDelta(auto, r.delta).alternates, [...auto.alternates, "CYYC"]);
  const back = removeAirport(r.delta, "alternates", "CYYC", auto.alternates);
  assert.ok(isDeltaEmpty(back));
  // re-adding a hidden auto airport un-hides it instead of listing it twice
  const hid = removeAirport(emptyDelta(), "enroute", auto.enroute[0], auto.enroute);
  const again = addAirport(hid, "enroute", auto.enroute[0], ctx());
  assert.ok(again.ok && isDeltaEmpty(again.delta));
});

test("an alternate that is also an auto en-route airport shows only as an alternate", () => {
  const e0 = auto.enroute[0];
  const r = addAirport(emptyDelta(), "alternates", e0, ctx());
  assert.ok(r.ok);
  if (!r.ok) return;
  const m = applyDelta(auto, r.delta);
  assert.ok(m.alternates.includes(e0));
  assert.ok(!m.enroute.includes(e0));
});

test("per-list cap", () => {
  let d: Delta = emptyDelta();
  const codes = ["CYYC", "CYEG", "CYVR", "CYWG", "CYUL", "CYOW", "CYHZ", "CYQR", "CYXE", "CYQB", "CYYJ", "CYKF", "CYXX"];
  let refused = 0;
  for (const c of codes) {
    const r = addAirport(d, "enroute", c, { ...ctx(), autoEnroute: [] });
    if (r.ok) d = r.delta; else refused++;
  }
  assert.ok(d.enroute.add.length <= MAX_PER_LIST);
  assert.ok(refused >= 1);
});

test("city-pair entry applies to every leg with the pair, current and future", () => {
  const a = addAirport(emptyDelta(), "alternates", "CYYC", ctx());
  assert.ok(a.ok);
  if (!a.ok) return;
  const store = setDelta(emptyStore(), "pair", legKeyOf(L1), pairKeyOf(L1), a.delta);
  for (const l of [L1, L2, mk("F8 999", "30")]) {
    const r = customizedLegAirports(legAirports(l), store, legKeyOf(l), pairKeyOf(l));
    assert.ok(r.alternates.includes("CYYC"), l.flightNo + l.depUtc);
  }
  // a different pair is untouched
  const other = { ...L1, depIcao: "CYVR", depIata: "YVR" };
  const ro = customizedLegAirports(legAirports(other), store, legKeyOf(other), pairKeyOf(other));
  assert.ok(!ro.alternates.includes("CYYC"));
});

test("leg override replaces the city-pair entry for that leg only", () => {
  const a = addAirport(emptyDelta(), "alternates", "CYYC", ctx());
  assert.ok(a.ok);
  if (!a.ok) return;
  let store = setDelta(emptyStore(), "pair", legKeyOf(L1), pairKeyOf(L1), a.delta);
  // toggle off on L1: copy of the pair entry, then edit just that leg
  store = setApplyToPair(store, false, legKeyOf(L1), pairKeyOf(L1));
  assert.equal(activeEntry(store, legKeyOf(L1), pairKeyOf(L1)).scope, "leg");
  assert.deepEqual(activeEntry(store, legKeyOf(L1), pairKeyOf(L1)).delta.alternates.add, ["CYYC"]);
  const e = removeAirport(activeEntry(store, legKeyOf(L1), pairKeyOf(L1)).delta, "alternates", "CYYC", auto.alternates);
  store = setDelta(store, "leg", legKeyOf(L1), pairKeyOf(L1), e);
  const r1 = customizedLegAirports(auto, store, legKeyOf(L1), pairKeyOf(L1));
  const r2 = customizedLegAirports(legAirports(L2), store, legKeyOf(L2), pairKeyOf(L2));
  assert.ok(!r1.alternates.includes("CYYC")); // leg override wins
  assert.ok(r2.alternates.includes("CYYC")); // other leg still uses the pair entry
  // toggle back on: the leg entry is dropped, the pair entry applies again
  store = setApplyToPair(store, true, legKeyOf(L1), pairKeyOf(L1));
  assert.ok(customizedLegAirports(auto, store, legKeyOf(L1), pairKeyOf(L1)).alternates.includes("CYYC"));
});

test("toggle off with nothing customised: this leg only, defaults; later pair edits don't reach it", () => {
  let store = setApplyToPair(emptyStore(), false, legKeyOf(L1), pairKeyOf(L1));
  assert.equal(activeEntry(store, legKeyOf(L1), pairKeyOf(L1)).scope, "leg");
  const a = addAirport(emptyDelta(), "enroute", "CYYC", ctx());
  assert.ok(a.ok);
  if (!a.ok) return;
  store = setDelta(store, "pair", legKeyOf(L2), pairKeyOf(L2), a.delta);
  assert.ok(!customizedLegAirports(auto, store, legKeyOf(L1), pairKeyOf(L1)).enroute.includes("CYYC"));
  assert.ok(customizedLegAirports(legAirports(L2), store, legKeyOf(L2), pairKeyOf(L2)).enroute.includes("CYYC"));
});

test("restore defaults: pair scope removes the entry; leg scope keeps an empty leg entry that overrides the pair", () => {
  const a = addAirport(emptyDelta(), "alternates", "CYYC", ctx());
  assert.ok(a.ok);
  if (!a.ok) return;
  let store = setDelta(emptyStore(), "pair", legKeyOf(L1), pairKeyOf(L1), a.delta);
  const pairRestored = restoreDefaults(store, "pair", legKeyOf(L1), pairKeyOf(L1));
  assert.deepEqual(pairRestored.pairs, {});
  assert.deepEqual(customizedLegAirports(auto, pairRestored, legKeyOf(L1), pairKeyOf(L1)), auto);
  store = setApplyToPair(store, false, legKeyOf(L1), pairKeyOf(L1));
  store = restoreDefaults(store, "leg", legKeyOf(L1), pairKeyOf(L1));
  assert.deepEqual(customizedLegAirports(auto, store, legKeyOf(L1), pairKeyOf(L1)), auto);
  assert.ok(store.pairs["CYYZ>MMUN"]); // pair entry untouched
});

test("store functions do not mutate the previous store", () => {
  const s0 = emptyStore();
  const s1 = setApplyToPair(s0, false, "k", "p");
  assert.deepEqual(s0.legs, {});
  assert.ok(s1.legs["k"]);
});

test("parse: garbage and bad codes are ignored", () => {
  assert.deepEqual(parseStore(null), emptyStore());
  assert.deepEqual(parseStore("{nope"), emptyStore());
  const s = parseStore(JSON.stringify({ pairs: { "A>B": { alternates: { add: ["CYYC", "<script>", 5], remove: [] } } }, legs: {} }));
  assert.deepEqual(s.pairs["A>B"].alternates.add, ["CYYC"]);
  assert.deepEqual(s.pairs["A>B"].enroute, { add: [], remove: [] });
});

test("prune: old leg-only entries go, city-pair entries stay", () => {
  const d = removeAirport(emptyDelta(), "alternates", "MMMD", ["MMMD"]);
  const store = { v: 1 as const, pairs: { "CYYZ>MMUN": d }, legs: { "F8 1|2027-01-01|X>Y": d, "F8 2|2027-01-14|X>Y": d } };
  const p = pruneStore(store, Date.parse("2027-01-14T12:00:00Z"));
  assert.deepEqual(Object.keys(p.legs), ["F8 2|2027-01-14|X>Y"]);
  assert.deepEqual(Object.keys(p.pairs), ["CYYZ>MMUN"]);
});
