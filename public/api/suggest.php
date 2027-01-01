<?php
// Ruffs AI - Ana sayfadaki sohbet onerilerini AI ile uretir.
// API anahtari SADECE api/config.php dosyasindan okunur.
// Kontrol icin: tarayicida api/suggest.php?debug=1 adresini acin.

define('RUFFS_INTERNAL', true);
$config = require __DIR__ . '/config.php';

header('Content-Type: application/json; charset=utf-8');
header('Cache-Control: no-store');

function failS($code, $message) {
    http_response_code($code);
    echo json_encode(['error' => ['message' => $message]], JSON_UNESCAPED_UNICODE);
    exit;
}

$isDebug = (($_SERVER['REQUEST_METHOD'] ?? 'GET') === 'GET') && isset($_GET['debug']);
if (($_SERVER['REQUEST_METHOD'] ?? 'GET') !== 'POST' && !$isDebug) {
    failS(405, 'Desteklenmeyen metot.');
}

$body = [];
if (!$isDebug) {
    $raw = file_get_contents('php://input');
    $body = json_decode($raw, true);
    if (!is_array($body)) {
        $body = [];
    }
}

$exclude = [];
if (isset($body['exclude']) && is_array($body['exclude'])) {
    foreach ($body['exclude'] as $x) {
        if (is_string($x) && trim($x) !== '') {
            $exclude[] = trim($x);
        }
    }
}
$exclude = array_slice($exclude, 0, 8);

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
    failS(500, 'Sunucuda API anahtari tanimli degil.');
}

$prompt = 'Kullaniciya ana sayfada gosterilecek 4 farkli Turkce sohbet onerisi yaz (ilginc soru veya eglenceli gorev; bilim, teknoloji, eglence, gunluk hayat, yaratici yazma gibi cesitli konular). '
    . 'Her oneri tek satirda, en fazla 60 karakter. Numara, tirnak, aciklama kullanma. Sadece 4 satir yaz.';
if (count($exclude) > 0) {
    $prompt .= ' Su onerileri tekrar etme: ' . implode(' | ', $exclude) . '.';
}

function requestSuggestions($baseUrl, $apiKey, $model, $prompt, $useReasoning) {
    $data = [
        'model'       => $model,
        'messages'    => [
            ['role' => 'system', 'content' => "Sen Ruffs AI'sin. Kisa ve net cevap verirsin."],
            ['role' => 'user', 'content' => $prompt],
        ],
        'stream'      => true,
        'temperature' => 0.9,
        'max_tokens'  => 1500,
    ];
    if ($useReasoning) {
        $data['reasoning_effort'] = 'low';
    }

    $buf = '';
    $errBuf = '';
    $status = 0;
    $lines = [];

    $ch = curl_init($baseUrl . '/chat/completions');
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => json_encode($data, JSON_UNESCAPED_UNICODE),
        CURLOPT_HTTPHEADER     => [
            'Content-Type: application/json',
            'Accept: text/event-stream',
            'Authorization: Bearer ' . $apiKey,
        ],
        CURLOPT_TIMEOUT        => 45,
        CURLOPT_CONNECTTIMEOUT => 10,
        CURLOPT_HEADERFUNCTION => function ($ch, $line) use (&$status) {
            if (preg_match('#^HTTP/\S+\s+(\d{3})#', $line, $m)) {
                $status = (int) $m[1];
            }
            return strlen($line);
        },
        CURLOPT_WRITEFUNCTION  => function ($ch, $chunk) use (&$status, &$buf, &$errBuf, &$lines) {
            if ($status !== 200) {
                $errBuf .= $chunk;
                return strlen($chunk);
            }
            $buf .= $chunk;
            while (($pos = strpos($buf, "\n")) !== false) {
                $line = trim(substr($buf, 0, $pos));
                $buf = substr($buf, $pos + 1);
                if ($line === '' || strpos($line, 'data:') !== 0) {
                    continue;
                }
                $payload = trim(substr($line, 5));
                if ($payload === '[DONE]') {
                    continue;
                }
                $j = json_decode($payload, true);
                if (is_array($j) && isset($j['choices'][0]['delta']['content'])) {
                    $lines[] = (string) $j['choices'][0]['delta']['content'];
                }
            }
            // 4 satir dolduysa erken bitir.
            $text = implode('', $lines);
            if (substr_count($text, "\n") >= 5) {
                return 0;
            }
            return strlen($chunk);
        },
    ]);
    curl_exec($ch);
    $curlErr = curl_error($ch);
    curl_close($ch);

    return ['status' => $status, 'content' => implode('', $lines), 'error' => $errBuf !== '' ? $errBuf : $curlErr];
}

$result = requestSuggestions($baseUrl, $apiKey, $model, $prompt, true);
if ($result['status'] === 400) {
    // Bazi servisler reasoning_effort alanini kabul etmez; o alan olmadan tekrar dene.
    $result = requestSuggestions($baseUrl, $apiKey, $model, $prompt, false);
}

if ($result['status'] !== 200) {
    $detail = '';
    $j = json_decode($result['error'], true);
    if (is_array($j) && isset($j['error']['message'])) {
        $detail = (string) $j['error']['message'];
    } elseif ($result['error'] !== '') {
        $detail = substr($result['error'], 0, 200);
    }
    failS(502, 'API hatasi (' . $result['status'] . ')' . ($detail !== '' ? ': ' . $detail : ''));
}

$content = trim($result['content']);
$list = [];
foreach (preg_split('/\r?\n/', $content) as $line) {
    $t = trim(preg_replace('/\s+/u', ' ', $line));
    $t = preg_replace('/^(?:[-*•]|\d+[.)])\s*/u', '', $t);
    $t = trim($t, " \t\n\r\"'“”‘’");
    if ($t === '' || strlen($t) > 200) {
        continue;
    }
    if (preg_match('/^(?:oneriler|oneriler:|suggestions:?|iste oneriler:?)$/iu', $t)) {
        continue;
    }
    if (preg_match('/^o?neri\s*\d+$/iu', $t)) {
        continue;
    }
    $list[] = $t;
}
$list = array_slice($list, 0, 4);

if (count($list) < 3) {
    failS(502, 'Oneri uretilemedi. Ham yanit: ' . substr($content, 0, 200));
}

echo json_encode(['suggestions' => $list], JSON_UNESCAPED_UNICODE);
