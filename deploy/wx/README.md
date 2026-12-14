# wx.empressaero.com (static build + PHP proxies on cPanel)

BoomHost cp57 only has Node 12, so Next.js can't run there. The site is the **static export**
of the app (same client-mode path as the Android APK: `buildBriefing` runs in the browser), plus
small PHP files on the same origin for the upstream calls browsers can't make (CORS, Referer/UA).

| Server path (account `empress`) | What |
|---|---|
| `~/wx.empressaero.com/` (docroot) | `out/` from `scripts/build-web.sh` + `deploy/wx/php/*` |
| `~/wx.empressaero.com/api/proxy.php?u=<url>` | whitelisted GET proxy, 60–300 s file cache, 5 s connect / 12 s total timeout |
| `~/wx.empressaero.com/api/health.php` | PHP/curl/key status (no secrets) |
| `~/wx-config.php` (0600, outside docroot) | `return array('RAPIDAPI_KEY' => '…');` SkyLink key, server-side only |
| `~/wx-cache/` (0700) | proxy cache |
| `~/wx-backups/wx-*.tgz` | docroot backup before each deploy (5 newest kept) |
| `~/wx-deploy/run.sh`, `last.log` | server-side unpack script + last deploy log |

Proxy whitelist (`api/proxy.php`), https only, exact path patterns:
- `tgftp.nws.noaa.gov` METAR/TAF station files
- `metar.vatsim.net/<ICAO>`
- `aviationweather.gov/api/data/{metar,taf}`
- `plan.navcanada.ca/weather/api/alpha/` (CFPS TAF + Canadian NOTAMs)
- `skylink-api.p.rapidapi.com/v3/notams/<ICAO>` (key injected from `~/wx-config.php`; a key the user
  saved in Settings is forwarded instead)
- `empressaero.com/faa-notams/notams.php` (FAA SWIM store, see `deploy/faa-notam`)

App side: `NEXT_PUBLIC_PROXY_BASE=/api` (set by `scripts/build-web.sh`) makes `nativeAwareFetch`
send third-party GETs to `/api/proxy.php?u=…`. The APK and the Node server build leave it unset.

## Redeploy

```bash
bash scripts/build-web.sh          # -> out/
python3 deploy/wx/deploy.py        # needs WHM_API_TOKEN (reseller local28)
```

`deploy.py` uses the WHM API on `https://whm.empressaero.com` (port 2087 is not reachable from the
box): uploads `run.sh` and a base64 tarball with `Fileman::save_file_content`, adds a temporary
every-minute cron line that runs `run.sh` (backup → rsync into docroot → perms), waits for
`last.log` to say OK, then removes the cron line. Rollback: extract a `~/wx-backups/*.tgz` the same way.

## SkyLink key

Edit `~/wx-config.php` in cPanel File Manager: `return array('RAPIDAPI_KEY' => 'your-key');`
`/api/health.php` shows `"skylinkServerKey": true` once set.

## When Node 18/20 is available

Run the normal `output: 'standalone'` build as a cPanel Node app (Setup Node.js App, docroot wx):
`/api/briefing` builds the briefing server-side in one request (fewer round trips from phones, one
shared cache), `RAPIDAPI_KEY` moves to the app env, and `proxy.php` can be retired.

## Roster mode (proxy.php POST)

The Roster panel loads a Google Calendar *secret iCal address* through `api/proxy.php` using
**POST** (body `u=…`), never GET, so the address never appears in access logs. Roster mode allows
only `https://calendar.google.com/calendar/ical/<id>/private-<hex>/basic.ics`; same-origin only
(`Origin` must equal this host, plus `X-Roster-Request: 1`); 5 MB cap; 20 s timeout; 20 requests
per 10 min per IP (hashed-IP counter file only); no file cache, no logging, `Cache-Control: no-store`.
Roster content is never written to disk. Parsing, crew data and the address live only in the
user's browser (localStorage key `pilot-briefing.roster.v1`).
