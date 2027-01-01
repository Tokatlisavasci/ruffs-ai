import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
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

  let upstream;
  try {
    upstream = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey}`,
        Accept: 'text/event-stream',
      },
      body: JSON.stringify({ model, messages, stream: true }),
      signal: controller.signal,
    });
  } catch (e) {
    if (controller.signal.aborted) return;
    return sendJson(res, 502, {
      error: { message: `API sunucusuna bağlanılamadı: ${e.message}` },
    });
  }

  if (!upstream.ok || !upstream.body) {
    let text = '';
    try {
      text = await upstream.text();
    } catch {}
    let message = `API hatası (${upstream.status})`;
    try {
      const j = JSON.parse(text);
      message = j?.error?.message || j?.message || j?.detail || message;
    } catch {
      if (text) message = `${message}: ${text.slice(0, 300)}`;
    }
    return sendJson(res, upstream.status || 502, { error: { message } });
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  res.flushHeaders?.();

  try {
    Readable.fromWeb(upstream.body)
      .on('error', () => {
        try {
          res.end();
        } catch {}
      })
      .pipe(res);
  } catch {
    res.end();
  }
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
