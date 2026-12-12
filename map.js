'use strict';
// fx Company Map — private ops blueprint behind a password gate.
// Registry data comes from MAP_REGISTRY_JSON env (never committed to a public repo).
// Password from MAP_PASSWORD env; fail-closed when unset.
// Visual: original blueprint layout — center hub, department panels, real
// registry status/metrics. No animation while reading; small mascot bottom-right.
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

const CSS = `
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:ui-sans-system,system-ui,-apple-system,"Segoe UI",sans-serif;background:#f4f1ea;color:#1c1a17;
 background-image:radial-gradient(#d8d2c4 1px,transparent 1px);background-size:22px 22px;min-height:100vh;padding:28px 18px 70px}
.wrap{max-width:1240px;margin:0 auto}
.eyebrow{text-align:center;letter-spacing:.34em;font-size:10px;color:#8a8172;text-transform:uppercase}
h1{font-family:Georgia,"Times New Roman",serif;font-weight:500;text-align:center;font-size:clamp(30px,5vw,52px);letter-spacing:.14em;margin:6px 0 4px}
.sub{text-align:center;color:#6f675a;font-size:12.5px;letter-spacing:.08em;margin-bottom:22px}
.sub b{color:#1c1a17}
.board{display:grid;grid-template-columns:1fr 1.55fr 1fr;gap:16px;align-items:stretch}
.col{display:flex;flex-direction:column;gap:16px}
.panel{background:rgba(255,255,255,.86);border:1px solid #e2dccc;border-radius:14px;padding:16px 18px;
 box-shadow:0 10px 28px rgba(60,50,30,.07)}
.panel h2{font-size:11px;letter-spacing:.26em;text-transform:uppercase;display:flex;align-items:center;gap:8px;margin-bottom:4px}
.panel h2 .n{margin-left:auto;color:#9a917f;letter-spacing:0;font-size:11px}
.dot{width:9px;height:9px;border-radius:3px;display:inline-block}
.rule{height:2px;border-radius:2px;margin:8px 0 12px;opacity:.85}
.job{padding:9px 0;border-bottom:1px dashed #e6e0d0}
.job:last-child{border-bottom:none}
.job .t{font-weight:650;font-size:14px;display:flex;align-items:baseline;gap:8px}
.st{margin-left:auto;font-size:10px;letter-spacing:.14em;text-transform:uppercase;padding:2px 8px;border-radius:99px;white-space:nowrap}
.st.live{background:#e3f2e4;color:#1e6b34}.st.planned{background:#f3e8cf;color:#8a6414}.st.stale{background:#f6ded6;color:#9c3a1e}
.meta{color:#7a7263;font-size:11.5px;margin-top:2px}
.guard{margin-top:6px;display:flex;flex-wrap:wrap;gap:5px}
.guard span{font-size:10.5px;background:#f4f1ea;border:1px solid #e2dccc;border-radius:99px;padding:2px 8px;color:#5c5546}
.bar{height:5px;background:#eee8da;border-radius:99px;margin-top:8px;overflow:hidden}
.bar i{display:block;height:100%;border-radius:99px}
.hub{background:rgba(255,255,255,.72);border:1px solid #e2dccc;border-radius:18px;box-shadow:0 14px 36px rgba(60,50,30,.09);
 display:flex;flex-direction:column;align-items:center;justify-content:center;padding:22px 16px;text-align:center}
.hub svg{width:100%;max-width:640px;height:auto}
.hub .node{transform-box:fill-box;transform-origin:center;animation:hubDrift 5s ease-in-out infinite alternate}
.hub .dept{transform-box:fill-box;transform-origin:center;animation:hubPulse 4s ease-in-out infinite}
.hub .ring{transform-box:fill-box;transform-origin:center;animation:hubRing 4s ease-in-out infinite}
.hub:hover .node,.hub:hover .dept,.hub:hover .ring{animation-play-state:paused}
@keyframes hubDrift{from{transform:translate(0,0) scale(1)}to{transform:translate(var(--dx,3px),var(--dy,-3px)) scale(1.18)}}
@keyframes hubPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.22)}}
@keyframes hubRing{0%,100%{transform:scale(1);opacity:.35}50%{transform:scale(1.18);opacity:.6}}
@media(prefers-reduced-motion:reduce){.hub .node,.hub .dept,.hub .ring{animation:none}}
.hub .cap{font-family:Georgia,serif;letter-spacing:.22em;font-size:13px;margin-top:10px}
.hub .cap2{color:#7a7263;font-size:11.5px;margin-top:4px;max-width:340px;line-height:1.55}
.stats{display:grid;grid-template-columns:repeat(4,1fr);gap:16px;margin-top:16px}
.stat{background:rgba(255,255,255,.86);border:1px solid #e2dccc;border-radius:14px;padding:16px 18px;box-shadow:0 10px 28px rgba(60,50,30,.07)}
.stat .v{font-family:Georgia,serif;font-size:34px;line-height:1}
.stat .k{font-size:10.5px;letter-spacing:.22em;text-transform:uppercase;color:#8a8172;margin-top:6px}
.foot{margin-top:20px;text-align:center;color:#9a917f;font-size:11px;letter-spacing:.1em}
.mascot{position:fixed;right:16px;bottom:14px;background:#1c1a17;color:#9fe8d8;font-family:ui-monospace,monospace;
 font-size:13px;padding:7px 11px;border-radius:10px;box-shadow:0 8px 20px rgba(0,0,0,.22)}
.login{max-width:380px;margin:14vh auto 0;text-align:center}
.login .panel{padding:30px 28px}
.login input{width:100%;padding:12px 14px;font-size:15px;border:1px solid #d8d2c4;border-radius:10px;background:#fff;margin:14px 0 10px}
.login button{width:100%;padding:12px;font-size:14px;letter-spacing:.12em;text-transform:uppercase;background:#1c1a17;color:#f4f1ea;border:none;border-radius:10px;cursor:pointer}
@media(max-width:900px){.board{grid-template-columns:1fr}.stats{grid-template-columns:repeat(2,1fr)}.hub{order:-1}}
`;

function page(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>fx Company Map</title><style>${CSS}</style></head><body>${body}<div class="mascot" aria-hidden="true">[o_o]</div></body></html>`);
}

const DEPT_COLORS = { Content: '#c2502e', Products: '#2e6bc2', Operations: '#1e8a5a', Platform: '#7a4fc2' };
const color = d => DEPT_COLORS[d] || '#8a8172';

// Center hub: radial node graph, one spoke per department, one node per job.
function hubSvg(depts) {
  const cx = 320, cy = 260, R = 195;
  let s = `<svg viewBox="0 0 640 520" role="img" aria-label="Department hub">`;
  depts.forEach((d, i) => {
    const a = (i / Math.max(depts.length, 1)) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R * 0.78;
    const jobs = REG.filter(r => r.dept === d);
    s += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${color(d)}" stroke-width="1.4" opacity=".55"/>`;
    jobs.forEach((r, j) => {
      const t = jobs.length === 1 ? 0.62 : 0.38 + (j / (jobs.length - 1)) * 0.5;
      const nx = cx + (x - cx) * t + Math.sin(j * 2.4 + i) * 13;
      const ny = cy + (y - cy) * t + Math.cos(j * 2.1 + i) * 11;
      const dx = ((x - cx) / R * 6).toFixed(1), dy = ((y - cy) / R * 6).toFixed(1);
      s += `<circle class="node" style="--dx:${dx}px;--dy:${dy}px;animation-delay:${(j * 0.45 + i * 0.8).toFixed(2)}s" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="${r.status === 'live' ? 5.6 : 4.2}" fill="${r.status === 'live' ? color(d) : '#fff'}" stroke="${color(d)}" stroke-width="1.6"><title>${esc(r.title)} — ${esc(r.status)}</title></circle>`;
    });
    s += `<circle class="dept" style="animation-delay:${(i * 0.9).toFixed(2)}s" cx="${x}" cy="${y}" r="9" fill="${color(d)}"/>`;
    const lx = cx + Math.cos(a) * (R + 42), ly = cy + Math.sin(a) * (R + 38) * 0.78;
    s += `<text x="${lx}" y="${ly}" text-anchor="middle" font-size="13" letter-spacing="3" fill="#3a352c" font-family="Georgia,serif">${esc(d.toUpperCase())}</text>`;
  });
  s += `<circle cx="${cx}" cy="${cy}" r="22" fill="#1c1a17"/><circle class="ring" cx="${cx}" cy="${cy}" r="34" fill="none" stroke="#1c1a17" stroke-width="1.2" opacity=".35"/>`;
  s += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="13" fill="#9fe8d8" font-family="ui-monospace,monospace">fx</text></svg>`;
  return s;
}

function deptPanel(d) {
  const jobs = REG.filter(r => r.dept === d);
  const live = jobs.filter(r => r.status === 'live').length;
  const pct = jobs.length ? Math.round((live / jobs.length) * 100) : 0;
  let h = `<section class="panel"><h2><span class="dot" style="background:${color(d)}"></span>${esc(d)}<span class="n">${live}/${jobs.length} live</span></h2>`;
  h += `<div class="rule" style="background:${color(d)}"></div>`;
  for (const r of jobs) {
    h += `<div class="job"><div class="t">${esc(r.title)}<span class="st ${esc(r.status)}">${esc(r.status)}</span></div>`;
    h += `<div class="meta">${esc(r.kind)} · ${esc(r.cadence)}</div>`;
    if ((r.guardrails || []).length) h += `<div class="guard">${r.guardrails.map(g => `<span>${esc(g)}</span>`).join('')}</div>`;
    h += `</div>`;
  }
  h += `<div class="bar"><i style="width:${pct}%;background:${color(d)}"></i></div></section>`;
  return h;
}

function renderMap() {
  const depts = [...new Set(REG.map(r => r.dept))];
  const live = REG.filter(r => r.status === 'live').length;
  const planned = REG.filter(r => r.status === 'planned').length;
  const left = depts.filter((_, i) => i % 2 === 0);
  const right = depts.filter((_, i) => i % 2 === 1);
  let h = `<div class="wrap"><div class="eyebrow">fx-studio · operations blueprint · private</div>`;
  h += `<h1>THE COMPANY MAP</h1>`;
  h += `<p class="sub"><b>${depts.length}</b> departments &nbsp;·&nbsp; <b>${REG.length}</b> jobs &nbsp;·&nbsp; <b>${live}</b> live &nbsp;·&nbsp; every job written down</p>`;
  h += `<div class="board"><div class="col">${left.map(deptPanel).join('')}</div>`;
  h += `<div class="hub">${hubSvg(depts)}<div class="cap">ONE OPERATOR, MANY JOBS</div>`;
  h += `<p class="cap2">Each node is a real job with written guardrails. Live means running now; planned means not yet — the map never claims otherwise.</p></div>`;
  h += `<div class="col">${right.map(deptPanel).join('')}</div></div>`;
  h += `<div class="stats">`;
  h += `<div class="stat"><div class="v">${REG.length}</div><div class="k">Jobs mapped</div></div>`;
  h += `<div class="stat"><div class="v">${live}</div><div class="k">Live now</div></div>`;
  h += `<div class="stat"><div class="v">${planned}</div><div class="k">Planned</div></div>`;
  h += `<div class="stat"><div class="v">${depts.length}</div><div class="k">Departments</div></div></div>`;
  if (!REG.length) h += `<p class="foot">Registry empty — set MAP_REGISTRY_JSON env.</p>`;
  h += `<p class="foot">PRIVATE OPS MAP · AUTH REQUIRED · STATUS FROM REGISTRY, NOT MARKETING</p></div>`;
  return h;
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
    if (rateLimited(ip)) return page(res, 429, '<div class="login"><div class="panel"><h1 style="font-size:26px">Too many attempts</h1><p class="sub">Wait a minute.</p></div></div>');
    let b = ''; req.on('data', d => { b += d; if (b.length > 4096) req.destroy(); });
    req.on('end', () => {
      const p = new URLSearchParams(b).get('password') || '';
      if (PASS && p.length === PASS.length && crypto.timingSafeEqual(Buffer.from(p), Buffer.from(PASS))) {
        res.writeHead(302, { Location: base + '/', 'Set-Cookie': `mapauth=${token()}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`, 'Cache-Control': 'no-store' });
        res.end();
      } else page(res, 401, `<div class="login"><div class="panel"><h1 style="font-size:26px">Wrong password</h1><p class="sub"><a href="${base}/">Back</a></p></div></div>`);
    });
    return;
  }
  if (!PASS) return page(res, 503, '<div class="login"><div class="panel"><h1 style="font-size:26px">Auth not configured</h1><p class="sub">Set MAP_PASSWORD env.</p></div></div>');
  if (!authed(req)) {
    return page(res, 200, `<div class="login"><div class="eyebrow">fx-studio · private</div><h1 style="font-size:34px">THE COMPANY MAP</h1><div class="panel"><form method="POST" action="${base}/login"><input type="password" name="password" placeholder="Password" autocomplete="current-password"><button>Enter</button></form></div></div>`);
  }
  return page(res, 200, renderMap());
}

module.exports = { handleMap };
