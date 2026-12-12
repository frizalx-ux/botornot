'use strict';
// fx Company Map — Kibana-style private ops console behind a password gate.
// Registry: MAP_REGISTRY_JSON env (never committed to a public repo).
// Auth: MAP_PASSWORD env, fail-closed. Control queue: MAP_CONTROL_SECRET env,
// fail-closed; requests HMAC-signed, audit-logged in memory, executed by the
// Muse poller cron (signed-request queue, option 1). No secret = no controls.
const crypto = require('crypto');

const PASS = process.env.MAP_PASSWORD || '';
const SECRET = process.env.MAP_CONTROL_SECRET || '';
let REG = [];
try { REG = JSON.parse(process.env.MAP_REGISTRY_JSON || '[]'); } catch { REG = []; }
if (!Array.isArray(REG)) REG = [];

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = () => crypto.createHmac('sha256', PASS).update('fx-map').digest('hex');
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function authed(req) {
  if (!PASS) return false;
  const m = (req.headers.cookie || '').match(/mapauth=([a-f0-9]+)/);
  return !!m && safeEq(m[1], token());
}
function secretOk(req) {
  if (!SECRET) return false;
  return safeEq(String(req.headers['x-map-secret'] || ''), SECRET);
}
const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter(t => now - t < 60000);
  a.push(now); attempts.set(ip, a);
  return a.length > 10;
}

// ---- control queue (in-memory; restart clears pending, audit notes it) ----
const queue = [];   // {id,ts,action,cronId,params,status,result,sig}
const audit = [];   // {ts,event,detail}
const logAudit = (event, detail) => { audit.unshift({ ts: new Date().toISOString(), event, detail }); if (audit.length > 100) audit.pop(); };
const cronAllow = () => new Set(REG.filter(r => r.cronId).map(r => r.cronId));
const sign = r => crypto.createHmac('sha256', SECRET).update([r.id, r.ts, r.action, r.cronId, JSON.stringify(r.params || {})].join('|')).digest('hex');

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F5F7FA;color:#1A1C21;font-size:13px}
.top{background:#1A1C21;color:#fff;display:flex;align-items:center;gap:14px;padding:0 18px;height:48px;position:sticky;top:0;z-index:5}
.top .logo{background:#0077CC;color:#fff;font-weight:700;border-radius:6px;padding:4px 9px;font-size:13px}
.top h1{font-size:15px;font-weight:600}.top .sp{flex:1}.top .env{color:#A6B0C3;font-size:12px}
.wrap{max-width:1360px;margin:0 auto;padding:18px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:12px}
.panel{background:#fff;border:1px solid #D3DAE6;border-radius:6px;box-shadow:0 1px 2px rgba(0,0,0,.04)}
.kpi{padding:14px 16px}.kpi .v{font-size:30px;font-weight:700;line-height:1.1}.kpi .k{color:#69707D;font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin-top:2px}
.grid{display:grid;grid-template-columns:1.5fr 1fr;gap:12px;margin-bottom:12px}
.panel .ph{display:flex;align-items:center;gap:8px;padding:11px 16px;border-bottom:1px solid #E6EAF0;font-weight:600;font-size:13px}
.panel .ph .n{margin-left:auto;color:#69707D;font-weight:400;font-size:12px}
.panel .pb{padding:12px 16px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{text-align:left;color:#69707D;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.05em;padding:7px 10px;border-bottom:1px solid #D3DAE6;background:#FAFBFD}
td{padding:8px 10px;border-bottom:1px solid #EDF0F5;vertical-align:middle}
tr:hover td{background:#F5F7FA}
a{color:#0077CC;text-decoration:none;font-weight:600}a:hover{text-decoration:underline}
.badge{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11px;font-weight:600}
.b-live{background:#E6F4EA;color:#137333}.b-planned{background:#FEF3C7;color:#92400E}.b-stale{background:#FCE8E6;color:#A50E0E}
.b-pending{background:#E8F0FE;color:#1A56DB}.b-done{background:#E6F4EA;color:#137333}.b-failed{background:#FCE8E6;color:#A50E0E}
.mut{color:#69707D}.chip{display:inline-block;background:#EEF2F7;border:1px solid #D3DAE6;border-radius:4px;padding:0 6px;font-size:11px;color:#343741;margin:1px 2px 1px 0}
.bar{height:8px;background:#EDF0F5;border-radius:99px;overflow:hidden;min-width:90px}.bar i{display:block;height:100%}
.btn{font:inherit;font-size:12px;font-weight:600;border:1px solid #B9C4D6;background:#fff;color:#1A1C21;border-radius:5px;padding:4px 10px;cursor:pointer}
.btn:hover{background:#F0F4FA}.btn.primary{background:#0077CC;border-color:#0077CC;color:#fff}.btn.danger{color:#A50E0E;border-color:#E8B4B0}
.btn:disabled{opacity:.45;cursor:not-allowed}
input[type=time]{font:inherit;font-size:12px;border:1px solid #B9C4D6;border-radius:5px;padding:3px 6px}
.hub{display:flex;flex-direction:column;align-items:center}.hub svg{width:100%;max-width:560px;height:auto}
.hub .node{transform-box:fill-box;transform-origin:center;animation:hubDrift 5s ease-in-out infinite alternate}
.hub .dept{transform-box:fill-box;transform-origin:center;animation:hubPulse 4s ease-in-out infinite}
.hub .ring{transform-box:fill-box;transform-origin:center;animation:hubRing 4s ease-in-out infinite}
.hub:hover .node,.hub:hover .dept,.hub:hover .ring{animation-play-state:paused}
@keyframes hubDrift{from{transform:translate(0,0) scale(1)}to{transform:translate(var(--dx,3px),var(--dy,-3px)) scale(1.18)}}
@keyframes hubPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.22)}}
@keyframes hubRing{0%,100%{transform:scale(1);opacity:.35}50%{transform:scale(1.18);opacity:.6}}
@media(prefers-reduced-motion:reduce){.hub .node,.hub .dept,.hub .ring{animation:none}}
#toast{position:fixed;right:18px;bottom:18px;background:#1A1C21;color:#fff;padding:11px 16px;border-radius:6px;display:none;max-width:420px;box-shadow:0 8px 24px rgba(0,0,0,.25);z-index:9}
.mascot{position:fixed;left:16px;bottom:14px;background:#1A1C21;color:#9fe8d8;font-family:ui-monospace,monospace;font-size:12px;padding:6px 10px;border-radius:6px}
.login{max-width:360px;margin:16vh auto 0}.login .pb{padding:22px}
.login input{width:100%;padding:10px 12px;font:inherit;border:1px solid #B9C4D6;border-radius:5px;margin:10px 0}
.login button{width:100%;padding:10px}
.foot{color:#69707D;font-size:11.5px;text-align:center;padding:14px}

body.dark{background:#101216;color:#E6EAF0}
body.dark .panel{background:#171A21;border-color:#2A2F3A;box-shadow:none}
body.dark .panel .ph{border-color:#2A2F3A}body.dark th{background:#1D212B;border-color:#2A2F3A;color:#98A2B3}
body.dark td{border-color:#232833}body.dark tr:hover td{background:#1B1F28}
body.dark .mut,body.dark .kpi .k,body.dark .panel .ph .n,body.dark .foot{color:#98A2B3}
body.dark .chip{background:#232833;border-color:#343B4A;color:#C7CEDA}
body.dark .bar{background:#232833}body.dark .btn{background:#1D212B;border-color:#343B4A;color:#E6EAF0}
body.dark .btn.primary{background:#0077CC;color:#fff}body.dark input[type=time]{background:#1D212B;border-color:#343B4A;color:#E6EAF0}
body.dark a{color:#4DA3E8}
#themeBtn{cursor:pointer}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}.grid{grid-template-columns:1fr}}
`;

function page(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>fx Company Map</title><script>try{if(localStorage.getItem('map-theme')==='dark')document.documentElement.classList.add('dark-pre')}catch(e){}</script><style>html.dark-pre body{background:#101216}</style><style>${CSS}</style></head><body>${body}<div class="mascot" aria-hidden="true">[o_o]</div><div id="toast"></div></body></html>`);
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };

const DEPT_COLORS = { Content: '#C2502E', Products: '#0077CC', Operations: '#1E8A5A', Platform: '#7A4FC2' };
const color = d => DEPT_COLORS[d] || '#69707D';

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
    s += `<text x="${lx}" y="${ly}" text-anchor="middle" font-size="13" font-weight="600" letter-spacing="2" fill="#343741" font-family="Inter,sans-serif">${esc(d.toUpperCase())}</text>`;
  });
  s += `<circle cx="${cx}" cy="${cy}" r="22" fill="#1A1C21"/><circle class="ring" cx="${cx}" cy="${cy}" r="34" fill="none" stroke="#1A1C21" stroke-width="1.2" opacity=".35"/>`;
  s += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="13" fill="#9fe8d8" font-family="ui-monospace,monospace">fx</text></svg>`;
  return s;
}

function renderMap(base) {
  const depts = [...new Set(REG.map(r => r.dept))];
  const live = REG.filter(r => r.status === 'live').length;
  const planned = REG.filter(r => r.status === 'planned').length;
  const products = REG.filter(r => r.dept === 'Products');
  const crons = REG.filter(r => r.cronId);
  const pending = queue.filter(q => q.status === 'pending').length;
  let h = `<div class="top"><span class="logo">fx</span><h1>Company Map</h1><span class="env">Operations console · private</span><span class="sp"></span><span class="env">${SECRET ? 'controls armed' : 'controls locked — MAP_CONTROL_SECRET unset'}</span><button class="btn" id="themeBtn" onclick="toggleTheme()">Dark</button></div><div class="wrap">`;
  h += `<div class="kpis">
    <div class="panel kpi"><div class="v">${REG.length}</div><div class="k">Jobs mapped</div></div>
    <div class="panel kpi"><div class="v" style="color:#137333">${live}</div><div class="k">Live now</div></div>
    <div class="panel kpi"><div class="v" style="color:#92400E">${planned}</div><div class="k">Planned</div></div>
    <div class="panel kpi"><div class="v">${depts.length}</div><div class="k">Departments</div></div>
    <div class="panel kpi"><div class="v" style="color:#1A56DB">${pending}</div><div class="k">Control requests pending</div></div></div>`;
  // dept bars + hub
  h += `<div class="grid"><div class="panel"><div class="ph">Departments<span class="n">live ratio</span></div><div class="pb"><table><tr><th>Department</th><th>Live</th><th style="width:38%">Ratio</th></tr>`;
  for (const d of depts) {
    const jobs = REG.filter(r => r.dept === d), l = jobs.filter(r => r.status === 'live').length;
    const pct = jobs.length ? Math.round(l / jobs.length * 100) : 0;
    h += `<tr><td><span class="chip" style="border-color:${color(d)};color:${color(d)}">${esc(d)}</span></td><td>${l}/${jobs.length}</td><td><div class="bar"><i style="width:${pct}%;background:${color(d)}"></i></div></td></tr>`;
  }
  h += `</table></div></div><div class="panel"><div class="ph">Topology<span class="n">one operator, many jobs</span></div><div class="pb hub">${hubSvg(depts)}</div></div></div>`;
  // products clickable
  h += `<div class="panel" style="margin-bottom:12px"><div class="ph">Products<span class="n">click to open live</span></div><table><tr><th>Product</th><th>Status</th><th>Cadence</th><th>Guardrails</th><th>Link</th></tr>`;
  for (const r of products) {
    const name = r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)} ↗</a>` : esc(r.title);
    h += `<tr><td>${name}</td><td><span class="badge b-${esc(r.status)}">${esc(r.status)}</span></td><td class="mut">${esc(r.cadence)}</td><td>${(r.guardrails || []).map(g => `<span class="chip">${esc(g)}</span>`).join('')}</td><td class="mut">${r.url ? esc(r.url.replace('https://', '')) : '—'}</td></tr>`;
  }
  h += `</table></div>`;
  // operations controls
  h += `<div class="panel" style="margin-bottom:12px"><div class="ph">Operations — cron controls<span class="n">signed queue → Muse poller executes → WhatsApp report</span></div><table><tr><th>Job</th><th>Cron ID</th><th>Schedule</th><th>Status</th><th>Controls</th><th>Reschedule (daily)</th></tr>`;
  for (const r of crons) {
    const dis = SECRET ? '' : ' disabled';
    h += `<tr><td><b>${esc(r.title)}</b><div class="mut">${esc(r.dept)}</div></td><td class="mut">${esc(r.cronId)}</td><td>${esc(r.cadence)}</td><td><span class="badge b-${esc(r.status)}">${esc(r.status)}</span></td>
    <td><button class="btn primary" ${dis} onclick="ctl('enable','${esc(r.cronId)}')">Start</button>
    <button class="btn danger" ${dis} onclick="ctl('disable','${esc(r.cronId)}')">Stop</button>
    <button class="btn" ${dis} onclick="ctl('run','${esc(r.cronId)}')">Run now</button></td>
    <td><input type="time" id="t-${esc(r.cronId)}"> <button class="btn" ${dis} onclick="resched('${esc(r.cronId)}')">Apply</button></td></tr>`;
  }
  h += `</table>${SECRET ? '' : '<div class="pb mut">Controls locked: set <b>MAP_CONTROL_SECRET</b> in Altare env and the same value in Secure Vault (custom.map-control). Until then requests are refused — fail-closed.</div>'}</div>`;
  // queue + audit
  h += `<div class="grid"><div class="panel"><div class="ph">Control queue<span class="n">${queue.length} requests</span></div><table><tr><th>Time</th><th>Action</th><th>Cron</th><th>Status</th><th>Result</th></tr>`;
  for (const q of queue.slice(0, 12)) h += `<tr><td class="mut">${esc(q.ts.slice(5, 16).replace('T', ' '))}</td><td>${esc(q.action)}${q.params && q.params.time ? ' ' + esc(q.params.time) : ''}</td><td class="mut">${esc(q.cronId)}</td><td><span class="badge b-${esc(q.status)}">${esc(q.status)}</span></td><td class="mut">${esc(q.result || '')}</td></tr>`;
  if (!queue.length) h += `<tr><td colspan="5" class="mut">No control requests yet.</td></tr>`;
  h += `</table></div><div class="panel"><div class="ph">Audit log</div><table><tr><th>Time</th><th>Event</th><th>Detail</th></tr>`;
  for (const a of audit.slice(0, 12)) h += `<tr><td class="mut">${esc(a.ts.slice(5, 16).replace('T', ' '))}</td><td>${esc(a.event)}</td><td class="mut">${esc(a.detail)}</td></tr>`;
  if (!audit.length) h += `<tr><td colspan="3" class="mut">No audit events this boot.</td></tr>`;
  h += `</table></div></div>`;
  h += `<p class="foot">Private ops console · auth required · status from registry, never marketing · queue is in-memory (restart clears pending)</p></div>`;
  h += `<script>
  const BASE=${JSON.stringify(base)};
  function applyTheme(t){document.body.classList.toggle('dark',t==='dark');const b=document.getElementById('themeBtn');if(b)b.textContent=t==='dark'?'Light':'Dark'}
  function toggleTheme(){const t=document.body.classList.contains('dark')?'light':'dark';try{localStorage.setItem('map-theme',t)}catch(e){}applyTheme(t)}
  try{applyTheme(localStorage.getItem('map-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))}catch(e){}
  function toast(m){const t=document.getElementById('toast');t.textContent=m;t.style.display='block';setTimeout(()=>t.style.display='none',6000)}
  async function ctl(action,cronId,params){
    if(!confirm(action.toUpperCase()+' '+cronId+' ? Request goes to signed queue; Muse poller executes and reports on WhatsApp.'))return;
    const r=await fetch(BASE+'/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,cronId,params:params||{}})});
    const j=await r.json().catch(()=>({}));
    toast(r.ok?('Queued '+action+' '+cronId+' ('+j.id+') — poller will execute.'):('Refused: '+(j.error||r.status)));
    if(r.ok)setTimeout(()=>location.reload(),1200);
  }
  function resched(cronId){const v=document.getElementById('t-'+cronId).value;if(!v){toast('Pick a time first');return}ctl('reschedule',cronId,{time:v})}
  </script>`;
  return h;
}

function readBody(req, cb) {
  let b = ''; req.on('data', d => { b += d; if (b.length > 8192) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(b || '{}')); } catch { cb(null); } });
}

function handleMap(req, res, base) {
  const url = req.url.split('?')[0];
  const route = base && url.startsWith(base) ? (url.slice(base.length) || '/') : url;
  if (route === '/health') return json(res, 200, { ok: true, authConfigured: !!PASS, controlConfigured: !!SECRET, pending: queue.filter(q => q.status === 'pending').length });
  if (req.method === 'POST' && route === '/login') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (rateLimited(ip)) return page(res, 429, '<div class="login panel"><div class="pb"><b>Too many attempts</b><p class="mut">Wait a minute.</p></div></div>');
    let b = ''; req.on('data', d => { b += d; if (b.length > 4096) req.destroy(); });
    req.on('end', () => {
      const p = new URLSearchParams(b).get('password') || '';
      if (PASS && safeEq(p, PASS)) {
        logAudit('login', ip);
        res.writeHead(302, { Location: base + '/', 'Set-Cookie': `mapauth=${token()}; HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400`, 'Cache-Control': 'no-store' });
        res.end();
      } else { logAudit('login-failed', ip); page(res, 401, `<div class="login panel"><div class="pb"><b>Wrong password</b><p><a href="${base}/">Back</a></p></div></div>`); }
    });
    return;
  }
  // poller endpoints (secret header, no session)
  if (route === '/control/queue' && req.method === 'GET') {
    if (!secretOk(req)) return json(res, 401, { error: 'bad secret' });
    return json(res, 200, { pending: queue.filter(q => q.status === 'pending') });
  }
  if (route === '/control/ack' && req.method === 'POST') {
    if (!secretOk(req)) return json(res, 401, { error: 'bad secret' });
    return readBody(req, j => {
      const q = j && queue.find(x => x.id === j.id);
      if (!q) return json(res, 404, { error: 'unknown id' });
      q.status = j.status === 'failed' ? 'failed' : 'done';
      q.result = String(j.result || '').slice(0, 300);
      logAudit('ack', `${q.action} ${q.cronId} -> ${q.status}`);
      json(res, 200, { ok: true });
    });
  }
  if (!PASS) return page(res, 503, '<div class="login panel"><div class="pb"><b>Auth not configured</b><p class="mut">Set MAP_PASSWORD env.</p></div></div>');
  if (!authed(req)) {
    return page(res, 200, `<div class="login panel"><div class="pb"><div style="font-weight:700;font-size:17px">fx Company Map</div><p class="mut">Private operations console</p><form method="POST" action="${base}/login"><input type="password" name="password" placeholder="Password" autocomplete="current-password"><button class="btn primary">Enter</button></form></div></div>`);
  }
  if (req.method === 'POST' && route === '/control') {
    if (!SECRET) return json(res, 503, { error: 'MAP_CONTROL_SECRET unset — controls locked' });
    return readBody(req, j => {
      if (!j || !['enable', 'disable', 'run', 'reschedule'].includes(j.action)) return json(res, 400, { error: 'bad action' });
      if (!cronAllow().has(j.cronId)) return json(res, 400, { error: 'cron not in registry allowlist' });
      const params = {};
      if (j.action === 'reschedule') {
        if (!/^([01]\d|2[0-3]):[0-5]\d$/.test((j.params || {}).time || '')) return json(res, 400, { error: 'bad time HH:MM' });
        params.time = j.params.time;
      }
      const r = { id: crypto.randomBytes(6).toString('hex'), ts: new Date().toISOString(), action: j.action, cronId: j.cronId, params, status: 'pending', result: '' };
      r.sig = sign(r);
      queue.unshift(r); if (queue.length > 100) queue.pop();
      logAudit('control-queued', `${r.action} ${r.cronId}${params.time ? ' ' + params.time : ''}`);
      json(res, 202, { ok: true, id: r.id });
    });
  }
  return page(res, 200, renderMap(base));
}

module.exports = { handleMap };
