# FAA SWIM NOTAM listener (cPanel)

Always-on consumer of Phil's SCDS **AIM FNS / NOTAM Distribution** subscription
(Solace, `tcps://ems1.swim.faa.gov:55443`, VPN `AIM_FNS`). Keeps a store of active
NOTAMs keyed by ICAO, which the app reads for non-Canadian airports
(Nav Canada CFPS stays the source for Canada; SkyLink/RapidAPI is the fallback).

Deployed on BoomHost cPanel account `empress` (cp57):

| Path | What |
|---|---|
| `~/faa-notam/listener.js`, `fns-parse.js` | listener + AIXM 5.1/FNS parser (Node 12, `alt-nodejs12`) |
| `~/faa-notam/package/` | `solclientjs` 10.18.3 (npm tarball) |
| `~/faa-notam/.env` (0600) | `FAA_SCDS_PASSWORD=…` (SCDS *connection* password from the subscription page) |
| `~/faa-notam/watchdog.sh` | cron `*/5`: restarts the listener if it is not running |
| `~/faa-notam/store/` | `notams-v2.json`, `by-icao/<ICAO>.json`, `status.json` |
| `~/public_html/faa-notams/notams.php` | `GET ?icao=KJFK,TJSJ` → JSON (CORS open) |

App: `src/lib/faa-notams.ts` (default URL `https://empressaero.com/faa-notams/notams.php`,
override with `FAA_NOTAM_URL` / `NEXT_PUBLIC_FAA_NOTAM_URL`, `off` disables);
`GET /api/notams?icao=…` on the Next server.

Initial load: the JMS stream only carries changes. A full baseline comes from FNS Initial
Load (FIL, SFTP `initial_load_aixm.xml.gz`), which needs separate FIL credentials from the FAA.
Until then the store fills up as NOTAMs are issued/changed, and the app falls back to SkyLink
for airports with nothing in the store.
