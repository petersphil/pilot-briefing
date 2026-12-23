import { test } from "node:test";
import assert from "node:assert/strict";
import { faaStoreHealthWarning, type FaaNotamResponse } from "./faa-notams";

const now = Date.parse("2026-12-23T05:00:00Z");
const resp = (status: Partial<FaaNotamResponse["status"]> & { updatedAt?: string | null }): FaaNotamResponse => ({
  source: "faa-swim-fns",
  status: { connected: true, lastMsgAt: null, active: 1, updatedAt: null, ...status } as FaaNotamResponse["status"],
  items: {},
});

test("fresh store gives no warning", () => {
  assert.equal(faaStoreHealthWarning(resp({ lastMsgAt: "2026-12-23T04:59:00Z", updatedAt: "2026-12-23T04:59:30Z" }), now), null);
});

test("quiet feed with recent store writes is not stale", () => {
  assert.equal(faaStoreHealthWarning(resp({ lastMsgAt: "2026-12-23T04:00:00Z", updatedAt: "2026-12-23T04:58:00Z" }), now), null);
});

test("store not updated for over 30 min is stale", () => {
  const w = faaStoreHealthWarning(resp({ lastMsgAt: "2026-12-23T04:00:00Z", updatedAt: "2026-12-23T04:10:00Z" }), now);
  assert.match(String(w), /stale.*50 min/);
});

test("disconnected feed warns", () => {
  const w = faaStoreHealthWarning(resp({ connected: false, updatedAt: "2026-12-23T04:59:00Z" }), now);
  assert.match(String(w), /disconnected/);
});

test("missing status gives no warning", () => {
  assert.equal(faaStoreHealthWarning(null, now), null);
});
