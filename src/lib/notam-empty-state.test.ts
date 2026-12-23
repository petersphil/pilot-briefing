import { test } from "node:test";
import assert from "node:assert/strict";
import { fetchNotams } from "./notams";
import { faaStoreAuthoritative, type FaaNotamResponse } from "./faa-notams";

const STORE = "https://example.test/faa-notams/notams.php";
const recent = () => new Date(Date.now() - 60_000).toISOString();

function store(opts: { baseline: string | null; connected?: boolean; updatedAt?: string; items?: Record<string, unknown[]> }): FaaNotamResponse {
  const t = opts.updatedAt ?? recent();
  return {
    source: "faa-swim-fns",
    status: { connected: opts.connected ?? true, lastMsgAt: t, active: 59000, updatedAt: t, baseline: opts.baseline },
    items: (opts.items ?? {}) as FaaNotamResponse["items"],
  };
}

/** Stub global fetch: FAA store URL gets the given response (or fails), SkyLink backup answers 503 (off). */
function stubFetch(faa: FaaNotamResponse | null) {
  const orig = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL) => {
    const url = String(input);
    if (url.startsWith(STORE)) {
      if (!faa) return new Response("down", { status: 500 });
      return new Response(JSON.stringify(faa), { status: 200, headers: { "Content-Type": "application/json" } });
    }
    return new Response("backup off", { status: 503 });
  }) as typeof fetch;
  return () => {
    globalThis.fetch = orig;
  };
}

async function warningsFor(faa: FaaNotamResponse | null, icaos: string[]) {
  const restore = stubFetch(faa);
  try {
    return (await fetchNotams(icaos, { faaNotamUrl: STORE, enableSampleNotams: false })).warnings;
  } finally {
    restore();
  }
}

const rec = (icao: string) => ({
  id: "A0001/26", icao, location: icao, raw: "A0001/26 NOTAMN\nE) RWY 09 CLSD", text: "RWY 09 CLSD",
  start: null, end: null, issued: null,
});

test("healthy FAA store with baseline: airport with 0 NOTAMs says No active NOTAMs", async () => {
  const w = await warningsFor(store({ baseline: "2026-12-23T13:03:04Z", items: { KJFK: [rec("KJFK")], MDPC: [] } }), ["KJFK", "KZZZ"]);
  assert.ok(w.some((x) => x === "No active NOTAMs for KZZZ."), JSON.stringify(w));
  assert.ok(!w.some((x) => /No NOTAM source/.test(x)), JSON.stringify(w));
});

test("healthy FAA store: Mexican airport with 0 NOTAMs is not called unavailable", async () => {
  const w = await warningsFor(store({ baseline: "2026-12-23T13:03:04Z", items: { MMUN: [] } }), ["MMUN"]);
  assert.ok(w.some((x) => x === "No active NOTAMs for MMUN."), JSON.stringify(w));
  assert.ok(!w.some((x) => /No NOTAM source|not available/.test(x)), JSON.stringify(w));
});

test("FAA store without a baseline keeps No NOTAM source", async () => {
  const w = await warningsFor(store({ baseline: null, items: { MDPC: [] } }), ["MDPC", "MMUN"]);
  assert.ok(w.some((x) => /No NOTAM source for MDPC: the FAA feed has none stored yet/.test(x)), JSON.stringify(w));
  assert.ok(w.some((x) => /No NOTAM source for MMUN: Mexican NOTAMs/.test(x)), JSON.stringify(w));
});

test("stale FAA store keeps No NOTAM source", async () => {
  const old = new Date(Date.now() - 3 * 3600_000).toISOString();
  const w = await warningsFor(store({ baseline: "2026-12-23T13:03:04Z", updatedAt: old, items: {} }), ["MDPC"]);
  assert.ok(w.some((x) => /No NOTAM source for MDPC/.test(x)), JSON.stringify(w));
  assert.ok(!w.some((x) => /No active NOTAMs/.test(x)), JSON.stringify(w));
});

test("disconnected FAA store keeps No NOTAM source", async () => {
  const w = await warningsFor(store({ baseline: "2026-12-23T13:03:04Z", connected: false, items: {} }), ["MDPC"]);
  assert.ok(w.some((x) => /No NOTAM source for MDPC/.test(x)), JSON.stringify(w));
});

test("FAA store request failure keeps No NOTAM source", async () => {
  const w = await warningsFor(null, ["MDPC"]);
  assert.ok(w.some((x) => /FAA NOTAM store unavailable/.test(x)), JSON.stringify(w));
  assert.ok(w.some((x) => /No NOTAM source for MDPC/.test(x)), JSON.stringify(w));
});

test("faaStoreAuthoritative needs baseline, connection and freshness", () => {
  const now = Date.now();
  assert.equal(faaStoreAuthoritative(store({ baseline: "2026-12-23T13:03:04Z" }), now), true);
  assert.equal(faaStoreAuthoritative(store({ baseline: null }), now), false);
  assert.equal(faaStoreAuthoritative(store({ baseline: "2026-12-23T13:03:04Z", connected: false }), now), false);
  assert.equal(faaStoreAuthoritative(null, now), false);
});
