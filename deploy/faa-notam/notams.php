<?php
// GET ?icao=KJFK[,TJSJ...]  -> FAA NMS-API active NOTAMs from the sync store (formerly the SWIM FNS listener).
header('Content-Type: application/json');
header('Access-Control-Allow-Origin: *');
header('Cache-Control: no-store');
$base = '/home/empress/faa-notam/store';
$status = @json_decode(@file_get_contents("$base/status.json"), true);
$out = array('source' => 'faa-swim-fns', 'status' => array(
  'connected' => $status ? !empty($status['connected']) : false,
  'lastMsgAt' => $status['lastMsgAt'] ?? null, 'active' => $status['active'] ?? 0,
  'updatedAt' => $status['updatedAt'] ?? null, 'startedAt' => $status['startedAt'] ?? null,
  'baseline' => !empty($status['baseline']) ? $status['baseline'] : (file_exists("$base/baseline.txt") ? trim(file_get_contents("$base/baseline.txt")) : null),
), 'items' => new stdClass());
$q = strtoupper($_GET['icao'] ?? '');
foreach (array_slice(array_filter(explode(',', $q)), 0, 40) as $icao) {
  if (!preg_match('/^[A-Z0-9]{3,5}$/', $icao)) continue;
  $f = "$base/by-icao/$icao.json";
  $j = is_file($f) ? json_decode(file_get_contents($f), true) : null;
  $out['items']->$icao = $j ? $j['notams'] : array();
}
echo json_encode($out);
