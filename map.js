'use strict';
// fx Company Map — private ops registry behind a password gate.
// Registry data comes from MAP_REGISTRY_JSON env (never committed to a public repo).
// Password from MAP_PASSWORD env; fail-closed when unset.
const crypto = require('crypto');

const PASS = process.env.MAP_PASSWORD || '';
let REG = [];
try { REG = JSON.parse(process.env.MAP_REGISTRY_JSON || '[]'); } catch { REG = []; }
if (!Array.isArray(REG)) REG = [];

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = () => crypto.createHmac('sha256', PASS).update('fx-map').digest('hex');

function authed(req) {
  if (!PASS) return false;
  const m = (req.headers.cookie || '').match(/mapauth=([a-f0-9]+)/);
  if (!m) return false;
  const exp = token();
  return m[1].length === exp.length && crypto.timingSafeEqual(Buffer.from(m[1]), Buffer.from(exp));
}

// simple per-IP login rate limit: 10 attempts / minute
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter(t => now - t < 60000);
  a.push(now); attempts.set(ip, a);
  return a.length > 10;
}

function page(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' });
  res.end(`<!doctype html><meta name="viewport" content="width=device-width,initial-scale=1"><title>fx Company Map</title><body style="font-family:system-ui;background:#0b0e14;color:#e6e6e6;margin:2rem">${body}</body>`);
}

// base: '' when served on map.* host, '/map' as path fallback on bot host.
function handleMap(req, res, base) {
  const url = req.url.split('?')[0];
  const route = base && url.startsWith(base) ? (url.slice(base.length) || '/') : url;
  if (route === '/health') {
    res.writeHead(200, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
    return res.end(JSON.stringify({ ok: true, authConfigured: !!PASS }));
  }
  if (req.method === 'POST' && route === '/login') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (rateLimited(ip)) return page(res, 429, '<h1>Too many attempts</h1><p>Wait a minute.</p>');
    let b = ''; req.on('data', d => { b += d; if (b.length > 4096) req.destroy(); });
    req.on('end', () => {
      const p = new URLSearchParams(b).get('password') || '';
      if (PASS && p.length === PASS.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(PASS))) {
        res.writeHead(302, { Location: base + '/', 'Set-Cookie': `mapauth=${token()}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`, 'Cache-Control': 'no-store' });
        res.end();
      } else page(res, 401, `<h1>Wrong password</h1><p><a style="color:#8ab4f8" href="${base}/">Back</a></p>`);
    });
    return;
  }
  if (!PASS) return page(res, 503, '<h1>Auth not configured</h1><p>Set MAP_PASSWORD env.</p>');
  if (!authed(req)) {
    return page(res, 200, `<h1>fx Company Map</h1><form method="POST" action="${base}/login"><input type="password" name="password" placeholder="Password" autocomplete="current-password" style="padding:.6rem;font-size:1rem"><button style="padding:.6rem 1rem;font-size:1rem">Enter</button></form>`);
  }
  const depts = [...new Set(REG.map(r => r.dept))];
  let h = `<h1>fx Company Map</h1><p>${REG.length} jobs · private</p>`;
  for (const d of depts) {
    h += `<h2>${esc(d)}</h2><ul>`;
    for (const r of REG.filter(x => x.dept === d)) {
      h += `<li><b>${esc(r.title)}</b> [${esc(r.status)}] ${esc(r.cadence)} — ${esc((r.guardrails || []).join('; '))}</li>`;
    }
    h += '</ul>';
  }
  if (!REG.length) h += '<p>Registry empty — set MAP_REGISTRY_JSON env.</p>';
  return page(res, 200, h);
}

module.exports = { handleMap };
