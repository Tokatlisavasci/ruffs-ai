import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');

function loadEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
loadEnv();

const PORT = Number(process.env.PORT) || 3000;
const HOST = '127.0.0.1';

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
};

function sendJson(res, status, obj) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}

function readBody(req, limit = 25 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) {
        reject(Object.assign(new Error('İstek çok büyük.'), { status: 413 }));
        req.destroy();
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      try {
        resolve(Buffer.concat(chunks).toString('utf8'));
      } catch (e) {
        reject(e);
      }
    });
    req.on('error', reject);
  });
}

function cleanBaseUrl(raw) {
  let u = String(raw || '').trim();
  if (!u) u = 'https://api.openai.com/v1';
  if (!/^https?:\/\//i.test(u)) u = 'https://' + u;
  return u.replace(/\/+$/, '');
}

// API anahtarı, adres ve model SADECE sunucudan okunur (process.env / .env).
// İstemciden gelen hiçbir anahtar ya da adres kabul edilmez.
// Sağlayıcıdan bağımsız OpenAI uyumlu herhangi bir API kullanılabilir.
// Önce API_* değişkenleri, sonra OPENAI_* değişkenleri okunur.
function envFirst(...names) {
  for (const n of names) {
    const v = String(process.env[n] || '').trim();
    if (v) return v;
  }
  return '';
}

function serverApiConfig() {
  return {
    baseUrl: cleanBaseUrl(envFirst('API_BASE_URL', 'OPENAI_BASE_URL', 'OPENAI_API_BASE')),
    apiKey: envFirst('API_KEY', 'OPENAI_API_KEY'),
    model: envFirst('API_MODEL', 'OPENAI_MODEL') || 'gpt-4o-mini',
  };
}

// ---------- Web aramasi araci (DuckDuckGo Lite, ucretsiz) ----------
const SEARCH_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
const WEB_TOOLS = [
  {
    type: 'function',
    function: {
      name: 'web_search',
      description: 'Internette guncel bilgi arar: haberler, hava durumu, fiyatlar, mac sonuclari, yeni cikan seyler ve diger guncel konular.',
      parameters: {
        type: 'object',
        properties: { query: { type: 'string', description: 'Arama sorgusu' } },
        required: ['query'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'weather',
      description: 'Bir sehir icin anlik hava durumunu (sicaklik, hissedilen, nem, ruzgar, durum) ve 3 gunluk tahmini verir.',
      parameters: {
        type: 'object',
        properties: { city: { type: 'string', description: 'Sehir adi, ornek: Istanbul' } },
        required: ['city'],
      },
    },
  },
  {
    type: 'function',
    function: {
      name: 'read_page',
      description: 'Bir web sayfasinin metnini okur. Arama sonucundaki bir adresin ayrintisini okumak icin kullan.',
      parameters: {
        type: 'object',
        properties: { url: { type: 'string', description: 'Okunacak tam adres (http veya https ile)' } },
        required: ['url'],
      },
    },
  },
];
const WEB_INSTRUCTION =
  'Internet araclarin var: web_search (internette arama), weather (bir sehir icin anlik hava durumu ve 3 gunluk tahmin), read_page (bir web sayfasinin metnini okuma). Guncel veya senin bilmedigin bilgi gerektiginde (haber, hava durumu, fiyat, mac sonucu, guncel olaylar, yeni cikan seyler) araclari cagir. Hava durumu sorusunda weather aracini kullan. Arama sonucu yeterli degilse read_page ile sonuc sayfasini oku. Genel bilgi sorularinda arac cagirma. Sonuclari kullanarak kisa ve net cevap ver; kaynaklardaki bilgi yoksa uydurma. Kullaniciya arac kullandigini uzun uzun anlatma.';

function withToolInstruction(messages) {
  const out = messages.map((m) => ({ ...m }));
  const i = out.findIndex((m) => m.role === 'system' && typeof m.content === 'string');
  if (i >= 0) out[i] = { ...out[i], content: out[i].content + ' ' + WEB_INSTRUCTION };
  else out.unshift({ role: 'system', content: WEB_INSTRUCTION });
  return out;
}

function decodeEntities(s) {
  return String(s)
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#x27;|&#39;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(Number(n)));
}

function stripTags(s) {
  return decodeEntities(String(s || '').replace(/<[^>]*>/g, ' ')).replace(/\s+/g, ' ').trim();
}

async function webSearch(query, signal) {
  const q = String(query || '').trim().slice(0, 300);
  if (!q) return { error: 'Bos arama sorgusu.' };
  try {
    const url = 'https://lite.duckduckgo.com/lite/?q=' + encodeURIComponent(q) + '&kl=tr-tr';
    const r = await fetch(url, {
      headers: { 'User-Agent': SEARCH_UA, 'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8' },
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    const html = await r.text();
    const links = [...html.matchAll(/<a[^>]+href="([^"]+)"[^>]*class=['"]result-link['"][^>]*>([\s\S]*?)<\/a>/g)];
    const snippets = [...html.matchAll(/class=['"]result-snippet['"][^>]*>([\s\S]*?)<\/td>/g)].map((m) => stripTags(m[1]));
    const results = [];
    for (let i = 0; i < links.length && results.length < 5; i++) {
      let href = decodeEntities(links[i][1]);
      const m = href.match(/[?&]uddg=([^&]+)/);
      if (m) { try { href = decodeURIComponent(m[1]); } catch {} }
      if (href.startsWith('//')) href = 'https:' + href;
      const title = stripTags(links[i][2]);
      if (!title || !/^https?:/i.test(href)) continue;
      results.push({ title, url: href, snippet: snippets[i] || '' });
    }
    if (!results.length) return { query: q, error: 'Sonuc bulunamadi.' };
    return { query: q, results };
  } catch (e) {
    return { query: q, error: 'Arama yapilamadi: ' + e.message };
  }
}

const WEATHER_CODES = {
  0: 'Acik', 1: 'Az bulutlu', 2: 'Parcali bulutlu', 3: 'Kapali', 45: 'Sisli', 48: 'Sisli',
  51: 'Cisenti', 53: 'Cisenti', 55: 'Cisenti', 56: 'Dondurucu cisenti', 57: 'Dondurucu cisenti',
  61: 'Yagmurlu', 63: 'Yagmurlu', 65: 'Siddetli yagmurlu', 66: 'Dondurucu yagmur', 67: 'Dondurucu yagmur',
  71: 'Karli', 73: 'Karli', 75: 'Yogun karli', 77: 'Kar taneleri',
  80: 'Saganak', 81: 'Saganak', 82: 'Siddetli saganak', 85: 'Kar saganagi', 86: 'Kar saganagi',
  95: 'Gok gurultulu firtina', 96: 'Dolulu firtina', 99: 'Dolulu firtina',
};
const weatherDesc = (c) => WEATHER_CODES[c] || 'Bilinmiyor';

async function getWeather(city, signal) {
  const name = String(city || '').trim().slice(0, 80);
  if (!name) return { error: 'Sehir adi bos.' };
  try {
    const geoUrl =
      'https://geocoding-api.open-meteo.com/v1/search?name=' + encodeURIComponent(name) + '&count=1&language=tr&format=json';
    const gr = await fetch(geoUrl, {
      headers: { 'User-Agent': SEARCH_UA },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    const gj = await gr.json();
    const place = gj?.results?.[0];
    if (!place) return { error: 'Sehir bulunamadi: ' + name };
    const fUrl =
      'https://api.open-meteo.com/v1/forecast?latitude=' + place.latitude +
      '&longitude=' + place.longitude +
      '&current=temperature_2m,relative_humidity_2m,apparent_temperature,weather_code,wind_speed_10m' +
      '&daily=weather_code,temperature_2m_max,temperature_2m_min&forecast_days=3&timezone=auto';
    const fr = await fetch(fUrl, {
      headers: { 'User-Agent': SEARCH_UA },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
    });
    const fj = await fr.json();
    const cur = fj.current || {};
    const d = fj.daily || {};
    return {
      city: place.name,
      country: place.country || '',
      current: {
        time: cur.time,
        temperature: cur.temperature_2m + ' C',
        feels_like: cur.apparent_temperature + ' C',
        humidity: cur.relative_humidity_2m + '%',
        wind: cur.wind_speed_10m + ' km/sa',
        condition: weatherDesc(cur.weather_code),
      },
      daily: (d.time || []).map((t, i) => ({
        date: t,
        min: d.temperature_2m_min?.[i] + ' C',
        max: d.temperature_2m_max?.[i] + ' C',
        condition: weatherDesc(d.weather_code?.[i]),
      })),
    };
  } catch (e) {
    return { error: 'Hava durumu alinamadi: ' + e.message };
  }
}

async function readPage(url, signal) {
  let u = String(url || '').trim();
  if (!/^https?:\/\//i.test(u)) return { error: 'Gecersiz adres. Adres http veya https ile baslamali.' };
  try {
    const r = await fetch(u, {
      redirect: 'follow',
      headers: {
        'User-Agent': SEARCH_UA,
        'Accept-Language': 'tr-TR,tr;q=0.9,en;q=0.8',
        Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      },
      signal: AbortSignal.any([signal, AbortSignal.timeout(12000)]),
    });
    if (!r.ok) return { url: u, error: 'Sayfa acilamadi (' + r.status + ').' };
    const ct = r.headers.get('content-type') || '';
    if (ct && !/text\/|json|xml/i.test(ct)) return { url: u, error: 'Bu sayfa metin degil: ' + ct };
    let html = await r.text();
    html = html
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, ' ');
    const text = stripTags(html).slice(0, 6000);
    if (!text) return { url: u, error: 'Sayfada metin bulunamadi.' };
    return { url: u, text };
  } catch (e) {
    return { url: u, error: 'Sayfa okunamadi: ' + e.message };
  }
}

async function streamRound(res, { baseUrl, apiKey, model, messages, tools, controller, onStart }) {
  const payload = { model, messages, stream: true };
  if (tools) { payload.tools = WEB_TOOLS; payload.tool_choice = 'auto'; }

  let upstream;
  try {
    upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: 'text/event-stream',
      },
      body: JSON.stringify(payload),
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted) return { aborted: true };
    return { error: `API sunucusuna bağlanılamadı: ${e.message}`, status: 502 };
  }

  if (!upstream.ok || !upstream.body) {
    let text = '';
    try { text = await upstream.text(); } catch {}
    let message = `API hatası (${upstream.status})`;
    try {
      const j = JSON.parse(text);
      message = j?.error?.message || j?.message || j?.detail || message;
    } catch {
      if (text) message = `${message}: ${text.slice(0, 300)}`;
    }
    return { error: message, status: upstream.status || 502 };
  }

  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  const toolCalls = [];
  let content = '';

  const handleLine = (line) => {
    const t = line.trim();
    if (!t.startsWith('data:')) return;
    const data = t.slice(5).trim();
    if (!data || data === '[DONE]') return;
    let json;
    try { json = JSON.parse(data); } catch { return; }
    const delta = json.choices?.[0]?.delta;
    if (delta) {
      if (typeof delta.content === 'string') content += delta.content;
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const i = Number.isInteger(tc.index) ? tc.index : toolCalls.length;
          const cur = toolCalls[i] || (toolCalls[i] = { id: '', type: 'function', function: { name: '', arguments: '' } });
          if (tc.id) cur.id = tc.id;
          if (tc.function?.name) cur.function.name += tc.function.name;
          if (tc.function?.arguments) cur.function.arguments += tc.function.arguments;
        }
      }
    }
    onStart();
    res.write(t + '\n\n');
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl);
      buf = buf.slice(nl + 1);
      handleLine(line);
    }
  }
  if (buf) handleLine(buf);
  return { content, toolCalls: toolCalls.filter(Boolean) };
}

async function handleChat(req, res) {
  let body;
  try {
    body = JSON.parse(await readBody(req));
  } catch (e) {
    return sendJson(res, e.status || 400, { error: { message: 'Geçersiz istek gövdesi.' } });
  }

  const messages = Array.isArray(body.messages) ? body.messages : [];
  if (!messages.length) return sendJson(res, 400, { error: { message: 'Mesaj listesi boş.' } });

  const { baseUrl, apiKey, model } = serverApiConfig();

  if (!apiKey) {
    return sendJson(res, 500, {
      error: {
        message: 'Sunucuda API anahtarı tanımlı değil. Proje klasöründeki .env dosyasına API_KEY, API_BASE_URL ve API_MODEL yazın, sonra sunucuyu yeniden başlatın.',
      },
    });
  }

  const controller = new AbortController();
  res.on('close', () => {
    if (!res.writableEnded) controller.abort();
  });

  let headersSent = false;
  const onStart = () => {
    if (headersSent) return;
    headersSent = true;
    res.writeHead(200, {
      'Content-Type': 'text/event-stream; charset=utf-8',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'X-Accel-Buffering': 'no',
    });
    res.flushHeaders?.();
  };
  const sendStreamError = (message) => {
    if (!headersSent) {
      sendJson(res, 502, { error: { message } });
      return;
    }
    res.write('data: ' + JSON.stringify({ error: { message } }) + '\n\n');
    res.end('data: [DONE]\n\n');
  };

  const chatMessages = withToolInstruction(messages);
  const MAX_ROUNDS = 4; // ilk uc turda araclar acik, son tur cevap icin
  try {
    for (let round = 0; round < MAX_ROUNDS; round++) {
      const useTools = round < MAX_ROUNDS - 1;
      const r = await streamRound(res, { baseUrl, apiKey, model, messages: chatMessages, tools: useTools, controller, onStart });
      if (r.aborted || controller.signal.aborted) return;
      if (r.error) return sendStreamError(r.error);

      if (useTools && r.toolCalls?.length) {
        chatMessages.push({ role: 'assistant', content: r.content || '', tool_calls: r.toolCalls });
        for (const tc of r.toolCalls) {
          let args = {};
          try { args = JSON.parse(tc.function.arguments || '{}'); } catch {}
          let result;
          if (tc.function.name === 'web_search') {
            result = await webSearch(args.query, controller.signal);
          } else if (tc.function.name === 'weather') {
            result = await getWeather(args.city, controller.signal);
          } else if (tc.function.name === 'read_page') {
            result = await readPage(args.url, controller.signal);
          } else {
            result = { error: 'Bilinmeyen araç.' };
          }
          if (controller.signal.aborted) return;
          chatMessages.push({ role: 'tool', tool_call_id: tc.id, content: JSON.stringify(result) });
        }
        continue;
      }
      break;
    }
  } catch (e) {
    if (controller.signal.aborted) return;
    return sendStreamError(`Sunucu hatası: ${e.message}`);
  }

  onStart();
  res.write('data: [DONE]\n\n');
  res.end();
}

async function handleSuggest(req, res) {
  let body = {};
  try {
    body = JSON.parse((await readBody(req)) || '{}') || {};
  } catch {}

  const exclude = (Array.isArray(body.exclude) ? body.exclude : [])
    .filter((x) => typeof x === 'string' && x.trim())
    .map((x) => x.trim())
    .slice(0, 8);

  const { baseUrl, apiKey, model } = serverApiConfig();
  if (!apiKey) {
    return sendJson(res, 500, { error: { message: 'Sunucuda API anahtarı tanımlı değil.' } });
  }

  let prompt =
    'Kullaniciya ana sayfada gosterilecek 4 farkli Turkce sohbet onerisi yaz (ilginc soru veya eglenceli gorev; bilim, teknoloji, eglence, gunluk hayat, yaratici yazma gibi cesitli konular). ' +
    'Her oneri tek satirda, en fazla 60 karakter. Numara, tirnak, aciklama kullanma. Sadece 4 satir yaz.';
  if (exclude.length) prompt += ' Su onerileri tekrar etme: ' + exclude.join(' | ') + '.';

  let data;
  try {
    const upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: 'application/json',
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: "Sen Ruffs AI'sın. Kısa ve net cevap verirsin." },
          { role: 'user', content: prompt },
        ],
        stream: false,
        temperature: 0.9,
        reasoning_effort: 'low',
        max_tokens: 2000,
      }),
      signal: AbortSignal.timeout(60000),
    });
    if (!upstream.ok) return sendJson(res, upstream.status || 502, { error: { message: `API hatası (${upstream.status})` } });
    data = await upstream.json();
  } catch (e) {
    return sendJson(res, 502, { error: { message: 'API sunucusuna bağlanılamadı: ' + e.message } });
  }

  const msg = data?.choices?.[0]?.message || {};
  const content = String(msg.content || '').trim();
  const list = [];
  for (const rawLine of content.split(/\r?\n/)) {
    let t = rawLine.replace(/\s+/g, ' ').trim();
    t = t.replace(/^(?:[-*•]|\d+[.)])\s*/, '').replace(/^["'“”‘’\s]+|["'“”‘’\s]+$/g, '');
    if (!t || t.length > 100) continue;
    if (/^(?:oneriler|oneriler:|suggestions:?|iste oneriler:?)$/i.test(t)) continue;
    if (/^o?neri\s*\d+$/i.test(t)) continue;
    list.push(t);
  }
  const out = list.slice(0, 4);
  if (out.length < 3) return sendJson(res, 502, { error: { message: 'Öneri üretilemedi.' } });
  return sendJson(res, 200, { suggestions: out });
}

function serveStatic(req, res) {
  let urlPath = decodeURIComponent((req.url || '/').split('?')[0]);
  if (urlPath === '/') urlPath = '/index.html';
  const filePath = path.normalize(path.join(PUBLIC_DIR, urlPath));
  if (!filePath.startsWith(PUBLIC_DIR)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }
  fs.stat(filePath, (err, stat) => {
    if (err || !stat.isFile()) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bulunamadı');
    }
    const ext = path.extname(filePath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': ext === '.html' ? 'no-cache' : 'public, max-age=300',
    });
    fs.createReadStream(filePath).pipe(res);
  });
}

const server = http.createServer(async (req, res) => {
  const url = (req.url || '/').split('?')[0];

  if (req.method === 'GET' && (url === '/api/config' || url === '/api/config.php')) {
    const { apiKey, model } = serverApiConfig();
    return sendJson(res, 200, { hasServerKey: Boolean(apiKey), model, googleClientId: process.env.GOOGLE_CLIENT_ID || '' });
  }

  if (req.method === 'POST' && (url === '/api/chat' || url === '/api/talk.php')) {
    return handleChat(req, res);
  }

  if (req.method === 'POST' && (url === '/api/suggest' || url === '/api/suggest.php')) {
    return handleSuggest(req, res);
  }

  if (req.method === 'GET' || req.method === 'HEAD') {
    // PHP dosyalari yalnizca PHP hostingte calisir (InfinityFree). Node sunucusunda kaynak kodunu vermeyiz.
    if (url.endsWith('.php')) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      return res.end('Bulunamadı');
    }
    return serveStatic(req, res);
  }

  sendJson(res, 405, { error: { message: 'Desteklenmeyen metot.' } });
});

server.listen(PORT, HOST, () => {
  const { apiKey, model } = serverApiConfig();
  console.log(`Ruffs AI hazır: http://${HOST}:${PORT}`);
  console.log(apiKey ? `Sunucu API anahtarı tanımlı. Model: ${model}` : 'UYARI: API anahtarı tanımlı değil. .env dosyasına API_KEY ekleyin.');
});
