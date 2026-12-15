import test from "node:test";
import assert from "node:assert/strict";
import { lookupIcao, resolveLeg } from "./airports";
import { distanceNm } from "./roster-brief";
import { isRouteLeg, sortByRoute } from "./route-order";

const order = (dep: string, dest: string, alts: string[], enr: string[]) => {
  const { airports } = resolveLeg(dep, dest, alts, enr);
  return sortByRoute(airports).map((a) => a.icao);
};

test("east-to-west leg: dep, en-route east→west, dest, alternates", () => {
  // Input deliberately scrambled; CYQR/CYWG/CYYC are en-route, CYXX/CYYJ alternates.
  const r = order("CYYZ", "CYVR", ["CYXX", "CYYJ"], ["CYYC", "CYWG", "CYQR"]);
  assert.deepEqual(r.slice(0, 5), ["CYYZ", "CYWG", "CYQR", "CYYC", "CYVR"]);
  assert.deepEqual(r.slice(5).sort(), ["CYXX", "CYYJ"]);
});

test("west-to-east leg: en-route west→east", () => {
  const r = order("CYVR", "CYYZ", ["CYOW"], ["CYWG", "CYYC", "CYQR"]);
  assert.deepEqual(r, ["CYVR", "CYYC", "CYQR", "CYWG", "CYYZ", "CYOW"]);
});

test("user-added en-route airports are placed by along-track distance, like auto ones", () => {
  // CYXE (Saskatoon) lies between CYWG and CYYC on an east→west track.
  const r = order("CYYZ", "CYVR", [], ["CYYC", "CYXE", "CYWG"]);
  assert.equal(r[0], "CYYZ");
  assert.equal(r[r.length - 1], "CYVR");
  assert.ok(r.indexOf("CYWG") < r.indexOf("CYXE"));
  assert.ok(r.indexOf("CYXE") < r.indexOf("CYYC"));
});

test("an alternate that lies before the destination along the route still goes last", () => {
  // CYYC is far east of CYVR (before it on a YYZ→YVR track) but is an alternate here.
  const r = order("CYYZ", "CYVR", ["CYYC", "CYYJ"], ["CYWG", "CYQR"]);
  assert.deepEqual(r, ["CYYZ", "CYWG", "CYQR", "CYVR", "CYYJ", "CYYC"]); // nearest to CYVR first
  // with an alternate beyond the destination too
  const r2 = order("CYYZ", "CYVR", ["CYYC"], ["CYWG"]);
  assert.deepEqual(r2, ["CYYZ", "CYWG", "CYVR", "CYYC"]);
});

test("alternates sort by distance from the destination, nearest first", () => {
  const r = order("CYYZ", "CYVR", ["CYYC", "CYXX", "CYYJ"], []);
  const vr = lookupIcao("CYVR")!;
  const alts = r.slice(2);
  assert.deepEqual(r.slice(0, 2), ["CYYZ", "CYVR"]);
  assert.equal(alts.length, 3);
  const d = alts.map((c) => distanceNm(vr, lookupIcao(c)!));
  assert.deepEqual(d, [...d].sort((a, b) => a - b));
  assert.equal(alts[2], "CYYC"); // farthest last
});

test("region lists (no departure/destination) are not route legs", () => {
  assert.equal(isRouteLeg([{ role: "region" }, { role: "region" }]), false);
  assert.equal(isRouteLeg([{ role: "departure" }, { role: "destination" }, { role: "alternate" }]), true);
});
