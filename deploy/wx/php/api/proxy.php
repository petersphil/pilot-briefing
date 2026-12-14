<?php
// Same-origin GET proxy for the wx.empressaero.com static build (PHP 7.4+).
// GET /api/proxy.php?u=<url-encoded https URL>. Only whitelisted hosts/paths; not an open proxy.
// POST /api/proxy.php (body u=<Google secret iCal URL>): roster mode, see roster_mode() below.
// SkyLink (RapidAPI) key lives server-side in ../../wx-config.php (0600), never in JS.

header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function fail($code, $msg) {
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode(array('error' => $msg));
    exit;
}

// ---------------------------------------------------------------------------------------------
// Roster mode (POST only): fetch a Google Calendar *secret iCal* address for the in-browser
// roster feature. Privacy rules:
//  - the URL arrives in the POST body (field "u"), never in the query string, so web-server
//    access logs only see "POST /api/proxy.php";
//  - nothing is cached, written to disk or logged (no file cache, error logging off, generic
//    error messages that never echo the URL);
//  - only https://calendar.google.com/calendar/ical/<id>/private-<hex>/basic.ics is allowed;
//  - same-origin requests only (Origin must match this host, plus a custom header that forces
//    a CORS preflight we never answer), 5 MB size cap, 20 s timeout, light per-IP rate limit.
// ---------------------------------------------------------------------------------------------
function roster_fail($code, $msg) {
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode(array('error' => $msg));
    exit;
}

function roster_mode() {
    @ini_set('log_errors', '0');
    @ini_set('display_errors', '0');
    header('Cache-Control: no-store, no-cache, must-revalidate, private, max-age=0');
    header('Pragma: no-cache');
    header('Expires: 0');
    header('Referrer-Policy: no-referrer');
    header('X-Robots-Tag: noindex, nofollow');
    header('Vary: Origin');

    // Same-origin only.
    $host = isset($_SERVER['HTTP_HOST']) ? strtolower($_SERVER['HTTP_HOST']) : '';
    $origin = isset($_SERVER['HTTP_ORIGIN']) ? strtolower($_SERVER['HTTP_ORIGIN']) : '';
    if ($host === '' || $origin !== 'https://' . $host) roster_fail(403, 'same-origin requests only');
    $sfs = isset($_SERVER['HTTP_SEC_FETCH_SITE']) ? strtolower($_SERVER['HTTP_SEC_FETCH_SITE']) : '';
    if ($sfs !== '' && $sfs !== 'same-origin') roster_fail(403, 'same-origin requests only');
    if (!isset($_SERVER['HTTP_X_ROSTER_REQUEST']) || $_SERVER['HTTP_X_ROSTER_REQUEST'] !== '1') roster_fail(403, 'missing roster header');

    // Light rate limit: 20 requests / 10 min per client (hashed IP + counter only; no roster data).
    $rlDir = dirname(dirname(__DIR__)) . '/wx-cache';
    if (!is_dir($rlDir)) @mkdir($rlDir, 0700, true);
    $ip = isset($_SERVER['REMOTE_ADDR']) ? $_SERVER['REMOTE_ADDR'] : '';
    $rl = $rlDir . '/rl-' . sha1('roster|' . $ip) . '.cnt';
    $win = (int)floor(time() / 600);
    $cnt = 0;
    $rv = @file_get_contents($rl);
    if ($rv !== false) {
        $parts = explode(':', trim($rv));
        if (count($parts) === 2 && (int)$parts[0] === $win) $cnt = (int)$parts[1];
    }
    if ($cnt >= 20) roster_fail(429, 'too many roster requests, try again in a few minutes');
    @file_put_contents($rl, $win . ':' . ($cnt + 1));

    $len = isset($_SERVER['CONTENT_LENGTH']) ? (int)$_SERVER['CONTENT_LENGTH'] : 0;
    if ($len <= 0 || $len > 4000) roster_fail(400, 'bad request');
    $u = isset($_POST['u']) ? trim((string)$_POST['u']) : '';
    if ($u === '' || strlen($u) > 600) roster_fail(400, 'missing roster address');
    $re = '#^https://calendar\.google\.com/calendar/ical/[A-Za-z0-9._%@+-]{3,200}/private-[0-9a-fA-F]{16,64}/basic\.ics$#';
    if (!preg_match($re, $u)) roster_fail(403, 'only Google Calendar secret iCal addresses (calendar.google.com/calendar/ical/.../private-.../basic.ics) are allowed');

    $max = 5 * 1024 * 1024;
    $buf = '';
    $tooBig = false;
    $ch = curl_init($u);
    curl_setopt_array($ch, array(
        CURLOPT_RETURNTRANSFER => false,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_MAXREDIRS => 3,
        CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_REDIR_PROTOCOLS => CURLPROTO_HTTPS,
        CURLOPT_CONNECTTIMEOUT => 5,
        CURLOPT_TIMEOUT => 20,
        CURLOPT_ENCODING => '',
        CURLOPT_SSL_VERIFYPEER => true,
        CURLOPT_HTTPHEADER => array('Accept: text/calendar', 'User-Agent: PilotBriefing/1.0 (+https://wx.empressaero.com)'),
        CURLOPT_WRITEFUNCTION => function ($c, $chunk) use (&$buf, &$tooBig, $max) {
            if (strlen($buf) + strlen($chunk) > $max) { $tooBig = true; return 0; }
            $buf .= $chunk;
            return strlen($chunk);
        },
    ));
    $ok = curl_exec($ch);
    $status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
    $eff = (string)curl_getinfo($ch, CURLINFO_EFFECTIVE_URL);
    curl_close($ch);
    if ($tooBig) roster_fail(413, 'calendar is larger than 5 MB');
    if ($ok === false || $status === 0) roster_fail(502, 'could not reach Google Calendar');
    $effHost = strtolower((string)parse_url($eff, PHP_URL_HOST));
    if (!preg_match('/(^|\.)(google\.com|googleusercontent\.com)$/', $effHost)) roster_fail(502, 'unexpected redirect');
    if ($status === 404 || $status === 401 || $status === 403) roster_fail(404, 'Google Calendar did not accept this address (reset or wrong link?)');
    if ($status !== 200) roster_fail(502, 'Google Calendar answered HTTP ' . $status);
    if (strpos(ltrim(substr($buf, 0, 200), "\xEF\xBB\xBF \r\n\t"), 'BEGIN:VCALENDAR') !== 0) roster_fail(502, 'not an iCalendar file');
    http_response_code(200);
    header('Content-Type: text/calendar; charset=utf-8');
    echo $buf;
    exit;
}

if ($_SERVER['REQUEST_METHOD'] === 'POST') roster_mode();

if ($_SERVER['REQUEST_METHOD'] !== 'GET') fail(405, 'GET only');
$u = isset($_GET['u']) ? (string)$_GET['u'] : '';
if ($u === '' || strlen($u) > 2000) fail(400, 'missing or bad u');
$p = parse_url($u);
if (!$p || !isset($p['scheme'], $p['host']) || strtolower($p['scheme']) !== 'https' || isset($p['user']) || isset($p['port'])) {
    fail(400, 'https URL required');
}
$host = strtolower($p['host']);
$path = isset($p['path']) ? $p['path'] : '/';
if (strpos($path, '..') !== false) fail(400, 'bad path');

// host => array(path regex, cache TTL seconds, extra headers)
$UA = 'PilotBriefing/1.0 (+https://wx.empressaero.com; github.com/petersphil/pilot-briefing)';
$RULES = array(
    'tgftp.nws.noaa.gov'        => array('#^/data/(observations/metar|forecasts/taf)/stations/[A-Z0-9]{3,4}\.TXT$#', 90, array('User-Agent: ' . $UA, 'Accept: text/plain')),
    'metar.vatsim.net'          => array('#^/[A-Z0-9]{3,4}$#', 90, array('User-Agent: ' . $UA)),
    'aviationweather.gov'       => array('#^/api/data/(metar|taf)$#', 90, array('User-Agent: ' . $UA, 'Accept: application/json')),
    'plan.navcanada.ca'         => array('#^/weather/api/alpha/?$#', 120, array('User-Agent: Mozilla/5.0', 'Referer: https://plan.navcanada.ca/wxrecall/', 'Accept: application/json')),
    'skylink-api.p.rapidapi.com'=> array('#^/v3/notams/[A-Z0-9]{3,4}$#', 300, array('Accept: application/json', 'x-rapidapi-host: skylink-api.p.rapidapi.com')),
    'empressaero.com'           => array('#^/faa-notams/notams\.php$#', 60, array('Accept: application/json')),
);
if (!isset($RULES[$host])) fail(403, 'host not allowed');
list($re, $ttl, $headers) = $RULES[$host];
if (!preg_match($re, $path)) fail(403, 'path not allowed');
// FIR-wide CFPS NOTAM lists (site=CZxx) are big and change slowly: cache 5 min.
if ($host === 'plan.navcanada.ca' && isset($p['query']) && preg_match('/(^|&)site=CZ[A-Z]{2}(&|$)/', $p['query'])) $ttl = 300;

$isSkyLink = ($host === 'skylink-api.p.rapidapi.com');
$cacheKeyExtra = '';
if ($isSkyLink) {
    $clientKey = isset($_SERVER['HTTP_X_RAPIDAPI_KEY']) ? trim($_SERVER['HTTP_X_RAPIDAPI_KEY']) : '';
    $key = '';
    if ($clientKey !== '' && $clientKey !== 'server' && preg_match('/^[A-Za-z0-9_-]{20,80}$/', $clientKey)) {
        $key = $clientKey;
        $cacheKeyExtra = 'client';
    } else {
        $cfgFile = dirname(dirname(__DIR__)) . '/wx-config.php';   // ~/wx-config.php (outside docroot)
        $cfg = is_file($cfgFile) ? (include $cfgFile) : array();
        $key = is_array($cfg) && !empty($cfg['RAPIDAPI_KEY']) ? $cfg['RAPIDAPI_KEY'] : '';
        $cacheKeyExtra = 'server';
    }
    if ($key === '') fail(503, 'SkyLink key not configured on server (~/wx-config.php RAPIDAPI_KEY)');
    $headers[] = 'x-rapidapi-key: ' . $key;
}

// File cache
$cacheDir = dirname(dirname(__DIR__)) . '/wx-cache';
if (!is_dir($cacheDir)) @mkdir($cacheDir, 0700, true);
$ck = $cacheDir . '/' . sha1($u . '|' . $cacheKeyExtra) . '.json';
if (is_file($ck) && (time() - filemtime($ck)) < $ttl) {
    $c = json_decode(@file_get_contents($ck), true);
    if (is_array($c)) {
        http_response_code($c['status']);
        header('Content-Type: ' . $c['type']);
        header('X-Proxy-Cache: HIT');
        echo $c['body'];
        exit;
    }
}

$ch = curl_init($u);
curl_setopt_array($ch, array(
    CURLOPT_RETURNTRANSFER => true,
    CURLOPT_FOLLOWLOCATION => false,
    CURLOPT_CONNECTTIMEOUT => 5,
    CURLOPT_TIMEOUT => 12,
    CURLOPT_HTTPHEADER => $headers,
    CURLOPT_ENCODING => '',
    CURLOPT_SSL_VERIFYPEER => true,
    CURLOPT_PROTOCOLS => CURLPROTO_HTTPS,
));
$body = curl_exec($ch);
$status = (int)curl_getinfo($ch, CURLINFO_RESPONSE_CODE);
$type = (string)curl_getinfo($ch, CURLINFO_CONTENT_TYPE);
$err = curl_error($ch);
curl_close($ch);
if ($body === false || $status === 0) fail(502, 'upstream error: ' . $err);
if ($type === '') $type = 'application/octet-stream';
if (strlen($body) > 3000000) fail(502, 'upstream response too large');

// Cache successful and "not found" answers (404 = no station file); not 5xx/429.
if ($status < 500 && $status !== 429) {
    @file_put_contents($ck . '.tmp', json_encode(array('status' => $status, 'type' => $type, 'body' => $body)));
    @rename($ck . '.tmp', $ck);
    if (mt_rand(1, 50) === 1) {   // occasional sweep of stale cache files
        foreach (glob($cacheDir . '/*.json') ?: array() as $f) {
            if (time() - @filemtime($f) > 3600) @unlink($f);
        }
    }
}
http_response_code($status);
header('Content-Type: ' . $type);
header('X-Proxy-Cache: MISS');
echo $body;
