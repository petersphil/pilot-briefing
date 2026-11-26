import { NextResponse } from "next/server";
import { fetchNotams } from "@/lib/notams";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** GET /api/notams?icao=KJFK,TJSJ — FAA SWIM for non-Canadian, Nav Canada for Canadian, SkyLink fallback. */
export async function GET(req: Request) {
  const q = new URL(req.url).searchParams.get("icao") || "";
  const icaos = q
    .split(/[\s,]+/)
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[A-Z0-9]{3,5}$/.test(c))
    .slice(0, 40);
  if (!icaos.length) return NextResponse.json({ error: "icao required" }, { status: 400 });
  const { items, source, warnings } = await fetchNotams(icaos);
  return NextResponse.json({ source, warnings, items: Object.fromEntries(items) });
}
