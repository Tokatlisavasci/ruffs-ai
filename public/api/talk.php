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

// ---------- Web aramasi araci (DuckDuckGo Lite, ucretsiz) ----------
$WEB_TOOL_NOTE = 'Internet araclarin var: web_search (internette arama), weather (bir sehir icin anlik hava durumu ve 3 gunluk tahmin), read_page (bir web sayfasinin metnini okuma). Guncel veya senin bilmedigin bilgi gerektiginde (haber, hava durumu, fiyat, mac sonucu, guncel olaylar, yeni cikan seyler) araclari cagir. Hava durumu sorusunda weather aracini kullan. Arama sonucu yeterli degilse read_page ile sonuc sayfasini oku. Genel bilgi sorularinda arac cagirma. Sonuclari kullanarak kisa ve net cevap ver; kaynaklardaki bilgi yoksa uydurma. Kullaniciya arac kullandigini uzun uzun anlatma.';
$WEB_TOOLS = [
    [
        'type' => 'function',
        'function' => [
            'name' => 'web_search',
            'description' => 'Internette guncel bilgi arar: haberler, hava durumu, fiyatlar, mac sonuclari, yeni cikan seyler ve diger guncel konular.',
            'parameters' => [
                'type' => 'object',
                'properties' => ['query' => ['type' => 'string', 'description' => 'Arama sorgusu']],
                'required' => ['query'],
            ],
        ],
    ],
    [
        'type' => 'function',
        'function' => [
            'name' => 'weather',
            'description' => 'Bir sehir icin anlik hava durumunu (sicaklik, hissedilen, nem, ruzgar, durum) ve 3 gunluk tahmini verir.',
            'parameters' => [
                'type' => 'object',
                'properties' => ['city' => ['type' => 'string', 'description' => 'Sehir adi, ornek: Istanbul']],
                'required' => ['city'],
            ],
        ],
    ],
    [
        'type' => 'function',
        'function' => [
            'name' => 'read_page',
            'description' => 'Bir web sayfasinin metnini okur. Arama sonucundaki bir adresin ayrintisini okumak icin kullan.',
            'parameters' => [
                'type' => 'object',
                'properties' => ['url' => ['type' => 'string', 'description' => 'Okunacak tam adres (http veya https ile)']],
                'required' => ['url'],
            ],
        ],
    ],
];

function ruffs_decode_entities($s) {
    return html_entity_decode((string) $s, ENT_QUOTES | ENT_HTML5, 'UTF-8');
}

function ruffs_strip_tags($s) {
    $t = preg_replace('/<[^>]*>/', ' ', (string) $s);
    return trim(preg_replace('/\s+/u', ' ', ruffs_decode_entities($t)));
}

function ruffs_web_search($query) {
    $q = trim(substr((string) $query, 0, 300));
    if ($q === '') {
        return ['error' => 'Bos arama sorgusu.'];
    }
    $url = 'https://lite.duckduckgo.com/lite/?q=' . rawurlencode($q) . '&kl=tr-tr';
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_TIMEOUT        => 12,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_HTTPHEADER     => [
            'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
            'Accept-Language: tr-TR,tr;q=0.9,en;q=0.8',
        ],
    ]);
    $html = curl_exec($ch);
    $err = curl_error($ch);
    curl_close($ch);
    if ($html === false) {
        return ['query' => $q, 'error' => 'Arama yapilamadi: ' . $err];
    }
    preg_match_all('/<a[^>]+href="([^"]+)"[^>]*class=[\'\"]result-link[\'\"][^>]*>([\s\S]*?)<\/a>/', $html, $links, PREG_SET_ORDER);
    preg_match_all('/class=[\'\"]result-snippet[\'\"][^>]*>([\s\S]*?)<\/td>/', $html, $snips);
    $snippets = array_map('ruffs_strip_tags', $snips[1]);
    $results = [];
    for ($i = 0; $i < count($links) && count($results) < 5; $i++) {
        $href = ruffs_decode_entities($links[$i][1]);
        if (preg_match('/[?&]uddg=([^&]+)/', $href, $m)) {
            $href = rawurldecode($m[1]);
        }
        if (strpos($href, '//') === 0) {
            $href = 'https:' . $href;
        }
        $title = ruffs_strip_tags($links[$i][2]);
        if ($title === '' || !preg_match('#^https?://#i', $href)) {
            continue;
        }
        $results[] = [
            'title'   => $title,
            'url'     => $href,
            'snippet' => $snippets[$i] ?? '',
        ];
    }
    if (count($results) === 0) {
        return ['query' => $q, 'error' => 'Sonuc bulunamadi.'];
    }
    return ['query' => $q, 'results' => $results];
}

function ruffs_http_get($url, $timeout = 12) {
    $ch = curl_init($url);
    curl_setopt_array($ch, [
        CURLOPT_RETURNTRANSFER => true,
        CURLOPT_FOLLOWLOCATION => true,
        CURLOPT_TIMEOUT        => $timeout,
        CURLOPT_CONNECTTIMEOUT => 8,
        CURLOPT_HTTPHEADER     => [
            'User-Agent: Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
            'Accept-Language: tr-TR,tr;q=0.9,en;q=0.8',
        ],
    ]);
    $body = curl_exec($ch);
    $err = curl_error($ch);
    curl_close($ch);
    if ($body === false) {
        return [null, $err];
    }
    return [$body, ''];
}

function ruffs_weather_desc($code) {
    $map = [
        0 => 'Acik', 1 => 'Az bulutlu', 2 => 'Parcali bulutlu', 3 => 'Kapali', 45 => 'Sisli', 48 => 'Sisli',
        51 => 'Cisenti', 53 => 'Cisenti', 55 => 'Cisenti', 56 => 'Dondurucu cisenti', 57 => 'Dondurucu cisenti',
        61 => 'Yagmurlu', 63 => 'Yagmurlu', 65 => 'Siddetli yagmurlu', 66 => 'Dondurucu yagmur', 67 => 'Dondurucu yagmur',
        71 => 'Karli', 73 => 'Karli', 75 => 'Yogun karli', 77 => 'Kar taneleri',
        80 => 'Saganak', 81 => 'Saganak', 82 => 'Siddetli saganak', 85 => 'Kar saganagi', 86 => 'Kar saganagi',
        95 => 'Gok gurultulu firtina', 96 => 'Dolulu firtina', 99 => 'Dolulu firtina',
    ];
    return $map[(int) $code] ?? 'Bilinmiyor';
}

function ruffs_weather($city) {
    $name = trim(substr((string) $city, 0, 80));
    if ($name === '') {
        return ['error' => 'Sehir adi bos.'];
    }
    [$body, $err] = ruffs_http_get('https://geocoding-api.open-meteo.com/v1/search?name=' . rawurlencode($name) . '&count=1&language=tr&format=json', 10);
    if ($body === null) {
        return ['error' => 'Hava durumu alinamadi: ' . $err];
    }
    $geo = json_decode($body, true);
    $place = $geo['results'][0] ?? null;
    if (!$place) {
        return ['error' => 'Sehir bulunamadi: ' . $name];
    }
    $furl = 'https://api.open-meteo.com/v1/forecast?latitude=' . $place['latitude']
        . '&longitude=' . $place['longitude']
        . '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m'
        . '&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=3&timezone=auto';
    [$fbody, $ferr] = ruffs_http_get($furl, 10);
    if ($fbody === null) {
        return ['error' => 'Hava durumu alinamadi: ' . $ferr];
    }
    $fj = json_decode($fbody, true);
    $cur = is_array($fj['current'] ?? null) ? $fj['current'] : [];
    $d = is_array($fj['daily'] ?? null) ? $fj['daily'] : [];
    $daily = [];
    $times = $d['time'] ?? [];
    foreach ($times as $i => $t) {
        $daily[] = [
            'date'      => $t,
            'min'       => ($d['temperature_2m_min'][$i] ?? '') . ' C',
            'max'       => ($d['temperature_2m_max'][$i] ?? '') . ' C',
            'condition' => ruffs_weather_desc($d['weather_code'][$i] ?? -1),
        ];
    }
    return [
        'city'    => $place['name'] ?? $name,
        'country' => $place['country'] ?? '',
        'current' => [
            'time'        => $cur['time'] ?? '',
            'temperature' => ($cur['temperature_2m'] ?? '') . ' C',
            'feels_like'  => ($cur['apparent_temperature'] ?? '') . ' C',
            'humidity'    => ($cur['relative_humidity_2m'] ?? '') . '%',
            'wind'        => ($cur['wind_speed_10m'] ?? '') . ' km/sa',
            'condition'   => ruffs_weather_desc($cur['weather_code'] ?? -1),
        ],
        'daily'   => $daily,
    ];
}

function ruffs_read_page($url) {
    $u = trim((string) $url);
    if (!preg_match('#^https?://#i', $u)) {
        return ['error' => 'Gecersiz adres. Adres http veya https ile baslamali.'];
    }
    [$body, $err] = ruffs_http_get($u, 12);
    if ($body === null) {
        return ['url' => $u, 'error' => 'Sayfa okunamadi: ' . $err];
    }
    $html = preg_replace('#<script[\s\S]*?</script>#i', ' ', $body);
    $html = preg_replace('#<style[\s\S]*?</style>#i', ' ', $html);
    $html = preg_replace('#<noscript[\s\S]*?</noscript>#i', ' ', $html);
    $text = ruffs_strip_tags($html);
    if (function_exists('mb_substr')) {
        $text = mb_substr($text, 0, 6000, 'UTF-8');
    } else {
        $text = substr($text, 0, 6000);
    }
    if ($text === '') {
        return ['url' => $u, 'error' => 'Sayfada metin bulunamadi.'];
    }
    return ['url' => $u, 'text' => $text];
}

// Arac talimatini sistem mesajina ekle.
$noteAdded = false;
foreach ($messages as &$m) {
    if (isset($m['role'], $m['content']) && $m['role'] === 'system' && is_string($m['content'])) {
        $m['content'] .= ' ' . $WEB_TOOL_NOTE;
        $noteAdded = true;
        break;
    }
}
unset($m);
if (!$noteAdded) {
    array_unshift($messages, ['role' => 'system', 'content' => $WEB_TOOL_NOTE]);
}

$status = 0;
$headersSent = false;
$MAX_ROUNDS = 4; // ilk uc turda araclar acik, son tur cevap icin

for ($round = 0; $round < $MAX_ROUNDS; $round++) {
    $useTools = ($round < $MAX_ROUNDS - 1);
    $payload = [
        'model'    => $model,
        'messages' => $messages,
        'stream'   => true,
    ];
    if ($useTools) {
        $payload['tools'] = $WEB_TOOLS;
        $payload['tool_choice'] = 'auto';
    }
    $jsonPayload = json_encode($payload, JSON_UNESCAPED_UNICODE);

    $status = 0;
    $errBuf = '';
    $buf = '';
    $roundContent = '';
    $toolCalls = [];

    $ch = curl_init($baseUrl . '/chat/completions');
    curl_setopt_array($ch, [
        CURLOPT_POST           => true,
        CURLOPT_POSTFIELDS     => $jsonPayload,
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
        CURLOPT_WRITEFUNCTION  => function ($ch, $chunk) use (&$status, &$headersSent, &$errBuf, &$buf, &$roundContent, &$toolCalls) {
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
            $buf .= $chunk;
            while (($nl = strpos($buf, "\n")) !== false) {
                $line = substr($buf, 0, $nl);
                $buf = substr($buf, $nl + 1);
                $t = trim($line);
                if (strpos($t, 'data:') !== 0) {
                    continue;
                }
                $data = trim(substr($t, 5));
                if ($data === '' || $data === '[DONE]') {
                    continue;
                }
                $j = json_decode($data, true);
                if (is_array($j)) {
                    $delta = $j['choices'][0]['delta'] ?? null;
                    if (is_array($delta)) {
                        if (isset($delta['content']) && is_string($delta['content'])) {
                            $roundContent .= $delta['content'];
                        }
                        if (isset($delta['tool_calls']) && is_array($delta['tool_calls'])) {
                            foreach ($delta['tool_calls'] as $tc) {
                                $i = isset($tc['index']) ? (int) $tc['index'] : count($toolCalls);
                                if (!isset($toolCalls[$i])) {
                                    $toolCalls[$i] = ['id' => '', 'type' => 'function', 'function' => ['name' => '', 'arguments' => '']];
                                }
                                if (!empty($tc['id'])) {
                                    $toolCalls[$i]['id'] = $tc['id'];
                                }
                                if (!empty($tc['function']['name'])) {
                                    $toolCalls[$i]['function']['name'] .= $tc['function']['name'];
                                }
                                if (isset($tc['function']['arguments'])) {
                                    $toolCalls[$i]['function']['arguments'] .= $tc['function']['arguments'];
                                }
                            }
                        }
                    }
                }
                echo $t . "\n\n";
                @flush();
            }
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

    if ($status !== 200) {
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
        if (!$headersSent) {
            $code = ($status >= 400) ? $status : 502;
            fail($code, $message);
        }
        echo 'data: ' . json_encode(['error' => ['message' => $message]], JSON_UNESCAPED_UNICODE) . "\n\n";
        echo "data: [DONE]\n\n";
        @flush();
        exit;
    }

    if ($useTools && count($toolCalls) > 0) {
        $toolCalls = array_values($toolCalls);
        $messages[] = ['role' => 'assistant', 'content' => $roundContent, 'tool_calls' => $toolCalls];
        foreach ($toolCalls as $tc) {
            $args = json_decode($tc['function']['arguments'] ?? '', true);
            $query = (is_array($args) && isset($args['query'])) ? (string) $args['query'] : '';
            $city = (is_array($args) && isset($args['city'])) ? (string) $args['city'] : '';
            $pageUrl = (is_array($args) && isset($args['url'])) ? (string) $args['url'] : '';
            $toolName = $tc['function']['name'] ?? '';
            if ($toolName === 'web_search') {
                $result = ruffs_web_search($query);
            } elseif ($toolName === 'weather') {
                $result = ruffs_weather($city);
            } elseif ($toolName === 'read_page') {
                $result = ruffs_read_page($pageUrl);
            } else {
                $result = ['error' => 'Bilinmeyen arac.'];
            }
            $messages[] = [
                'role'         => 'tool',
                'tool_call_id' => $tc['id'],
                'content'      => json_encode($result, JSON_UNESCAPED_UNICODE),
            ];
        }
        continue;
    }
    break;
}

if (!$headersSent) {
    while (ob_get_level() > 0) {
        @ob_end_flush();
    }
    header('Content-Type: text/event-stream; charset=utf-8');
    header('Cache-Control: no-cache, no-transform');
    header('X-Accel-Buffering: no');
}
echo "data: [DONE]\n\n";
@flush();
