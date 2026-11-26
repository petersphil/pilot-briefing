<?php
// Same-origin GET proxy for the wx.empressaero.com static build (PHP 7.4+).
// GET /api/proxy.php?u=<url-encoded https URL>. Only whitelisted hosts/paths; not an open proxy.
// SkyLink (RapidAPI) key lives server-side in ../../wx-config.php (0600), never in JS.

header('X-Content-Type-Options: nosniff');
header('Cache-Control: no-store');

function fail($code, $msg) {
    http_response_code($code);
    header('Content-Type: application/json');
    echo json_encode(array('error' => $msg));
    exit;
}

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
