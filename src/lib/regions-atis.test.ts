import test from "node:test";
import assert from "node:assert/strict";
import { REGIONS, REGION_KEYS, airportsForSelection } from "./regions";
import { resolveList } from "./airports";
import { atisLinkForAirport } from "./atis";

test("every region airport resolves with a real country and coordinates", () => {
  for (const r of REGIONS) {
    const { airports, errors } = resolveList(r.airports);
    assert.deepEqual(errors, [], r.key);
    assert.equal(airports.length, r.airports.length, r.key);
    for (const a of airports) {
      assert.ok(a.lat !== 0 || a.lon !== 0, a.icao + " has coordinates");
      assert.ok(a.name && a.name !== a.icao, a.icao + " has a name");
    }
  }
  const mex = resolveList(REGIONS.find((r) => r.key === "mex")!.airports).airports;
  assert.deepEqual(
    REGIONS.find((r) => r.key === "mex")!.airports,
    ["MMMX", "MMUN", "MMGL", "MMMY", "MMPR", "MMSD", "MMTJ", "MMMD", "MMLO", "MMCZ",
     "MDPC", "MDLR", "MDSD", "MDPP", "MDST", "MKJP", "MKJS", "MWCR"]
  );
  assert.equal(REGIONS.find((r) => r.key === "mex")!.short, "MEX+CARIB");
  for (const c of ["MMSD", "MMLO", "MMMD", "MMCZ"]) assert.ok(mex.some((a) => a.icao === c), c);
  assert.ok(mex.every((a) => ["MX", "DO", "JM", "KY"].includes(a.country)));
  assert.ok(REGION_KEYS.includes("nwus") && REGION_KEYS.includes("seus"));
});

test("region selection de-duplicates shared hubs", () => {
  const list = airportsForSelection(["nwus", "neus"], []);
  assert.equal(new Set(list).size, list.length);
});

test("AeroView: only Canadian airports Aeroview covers; none for MX or Caribbean", () => {
  assert.equal(atisLinkForAirport({ icao: "CYEG", country: "CA" })?.label, "AeroView");
  assert.equal(atisLinkForAirport({ icao: "CYXC", country: "CA" }), null);
  assert.equal(atisLinkForAirport({ icao: "CYOJ", country: "CA" }), null);
  assert.equal(atisLinkForAirport({ icao: "MMMX", country: "MX" }), null);
  assert.equal(atisLinkForAirport({ icao: "MDPC", country: "DO" }), null);
  assert.equal(atisLinkForAirport({ icao: "MKJS", country: "JM" }), null);
  assert.equal(atisLinkForAirport({ icao: "KSEA", country: "US" })?.label, "ATIS");
});
