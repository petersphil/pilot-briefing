<?php
// GET /api/health.php — proxy health (no secrets).
header('Content-Type: application/json');
header('Cache-Control: no-store');
$cfgFile = dirname(dirname(__DIR__)) . '/wx-config.php';
$cfg = is_file($cfgFile) ? (include $cfgFile) : array();
echo json_encode(array(
    'ok' => true,
    'mode' => 'static+php-proxy',
    'php' => PHP_VERSION,
    'curl' => function_exists('curl_init'),
    'skylinkServerKey' => is_array($cfg) && !empty($cfg['RAPIDAPI_KEY']),
    'time' => gmdate('c'),
));
