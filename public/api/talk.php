<?php
// Ruffs AI - OpenAI uyumlu API'ye istek atan ve yaniti anlik (streaming) aktaran PHP betigi.
// API anahtari SADECE bu sunucudaki api/config.php dosyasindan okunur.
// Tarayicidan gelen hicbir anahtar, adres veya model kabul edilmez.

define('RUFFS_INTERNAL', true);
$config = require __DIR__ . '/config.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function fail($code, $message) {
    http_response_code($code);
    echo json_encode(['error' => ['message' => $message]], JSON_UNESCAPED_UNICODE);
    exit;
}

if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST') {
    fail(405, 'Desteklenmeyen metot.');
}

$raw = file_get_contents('php://input');
$body = json_decode($raw, true);
if (!is_array($body)) {
    fail(400, 'Gecersiz istek govdesi.');
}

$messages = (isset($body['messages']) && is_array($body['messages'])) ? $body['messages'] : [];
if (count($messages) === 0) {
    fail(400, 'Mesaj listesi bos.');
}

$apiKey  = trim((string) ($config['api_key'] ?? ''));
$baseUrl = trim((string) ($config['api_base_url'] ?? 'https://api.openai.com/v1'));
if ($baseUrl === '') {
    $baseUrl = 'https://api.openai.com/v1';
}
if (!preg_match('#^https?://#i', $baseUrl)) {
    $baseUrl = 'https://' . $baseUrl;
}
$baseUrl = rtrim($baseUrl, '/');
$model = trim((string) ($config['api_model'] ?? 'gpt-4o-mini'));
if ($model === '') {
    $model = 'gpt-4o-mini';
}

if ($apiKey === '') {
    fail(500, 'Sunucuda API anahtari tanimli degil. api/config.php dosyasina API anahtarini yazin.');
}

$payload = json_encode([
    'model'    => $model,
    'messages' => $messages,
    'stream'   => true,
], JSON_UNESCAPED_UNICODE);

$status = 0;
$headersSent = false;
$errBuf = '';

$ch = curl_init($baseUrl . '/chat/completions');
curl_setopt_array($ch, [
    CURLOPT_POST           => true,
    CURLOPT_POSTFIELDS     => $payload,
    CURLOPT_HTTPHEADER     => [
        'Content-Type: application/json',
        'Accept: text/event-stream',
        'Authorization: Bearer ' . $apiKey,
    ],
    CURLOPT_TIMEOUT        => 300,
    CURLOPT_CONNECTTIMEOUT => 15,
    CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$status) {
        if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
            $status = (int) $m[1];
        }
        return strlen($line);
    },
    CURLOPT_WRITEFUNCTION  => function ($ch, $chunk) use (&$status, &$headersSent, &$errBuf) {
        if ($status !== 200) {
            $errBuf .= $chunk;
            return strlen($chunk);
        }
        if (!$headersSent) {
            $headersSent = true;
            while (ob_get_level() > 0) {
                @ob_end_flush();
            }
            header('Content-Type: text/event-stream; charset=utf-8');
            header('Cache-Control: no-cache, no-transform');
            header('X-Accel-Buffering: no');
        }
        echo $chunk;
        @flush();
        if (function_exists('connection_aborted') && connection_aborted()) {
            return 0; // istemci durdurdu, baglantiyi kes
        }
        return strlen($chunk);
    },
]);

curl_exec($ch);
$curlErr = curl_error($ch);
$curlNo  = curl_errno($ch);
curl_close($ch);

if (!$headersSent) {
    $message = 'API hatasi (' . $status . ')';
    if ($curlNo !== 0 && $status === 0) {
        $message = 'API sunucusuna baglanilamadi: ' . $curlErr;
    } else {
        $j = json_decode($errBuf, true);
        if (is_array($j)) {
            if (isset($j['error']['message'])) {
                $message = (string) $j['error']['message'];
            } elseif (isset($j['message'])) {
                $message = (string) $j['message'];
            } elseif (isset($j['detail'])) {
                $message = (string) $j['detail'];
            }
        } elseif ($errBuf !== '') {
            $message .= ': ' . substr($errBuf, 0, 300);
        }
    }
    $code = ($status >= 400) ? $status : 502;
    fail($code, $message);
}
