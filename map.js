'use strict';
// fx Company Map — function-first private ops console.
// Every element is a real object: KPI click = drill-down list, topology dot =
// job (hover identity/status/last run, click detail drawer), product card =
// live health + link, operations row = Start/Stop/Run/Reschedule via signed
// queue. Registry: MAP_REGISTRY_JSON env; snapshot: MAP_DATA_JSON env
// (collect.py). Product health rechecked live server-side (60s cache).
// Auth MAP_PASSWORD fail-closed; controls MAP_CONTROL_SECRET fail-closed.
const crypto = require('crypto');
const PASS = process.env.MAP_PASSWORD || '';
const SECRET = process.env.MAP_CONTROL_SECRET || '';
let REG = [], DATA = {};
try { REG = JSON.parse(process.env.MAP_REGISTRY_JSON || '[]'); } catch { REG = []; }
try { DATA = JSON.parse(process.env.MAP_DATA_JSON || '{}'); } catch { DATA = {}; }
if (!Array.isArray(REG)) REG = [];
// Merge bundled defaults so a stale env registry can never blank links/crons.
const DEFAULTS = {
  kost: { url: 'https://kost.fx-studio.web.id' }, gdrive: { url: 'https://drive.fx-studio.web.id' },
  botornot: { url: 'https://bot.fx-studio.web.id' }, freellmapi: { url: 'https://llm.fx-studio.web.id' },
  askcrt: { url: 'https://fx-studio.web.id' },
  'ig-reel': { cronId: 'ig-daily-mascot-reel' }, 'ig-tips': { cronId: 'ig-weekly-tips-batch' },
  blog: { cronId: 'fx-studio-daily-blog-post' }, threads: { cronId: 'threads-daily-post-draft' },
  'threads-reply': { cronId: 'threads-auto-reply-1430' }, 'threads-reply-2030': { cronId: 'threads-auto-reply-2030' },
  'threads-first-hour': { cronId: 'threads-first-hour-check' }, 'memory-sync': { cronId: 'memory-sync-audit-2days' },
  'b-stock': { cronId: 'b-english-stock-production' },
};
for (const r of REG) Object.assign(r, { ...(DEFAULTS[r.id] || {}), ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && v != null)) });

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const token = () => crypto.createHmac('sha256', PASS).update('fx-map').digest('hex');
const safeEq = (a, b) => a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));
function authed(req) { if (!PASS) return false; const m = (req.headers.cookie || '').match(/mapauth=([a-f0-9]+)/); return !!m && safeEq(m[1], token()); }
function secretOk(req) { return !!SECRET && safeEq(String(req.headers['x-map-secret'] || ''), SECRET); }
const attempts = new Map();
function rateLimited(ip) { const now = Date.now(); const a = (attempts.get(ip) || []).filter(t => now - t < 60000); a.push(now); attempts.set(ip, a); return a.length > 10; }

const queue = [], audit = [];
const logAudit = (event, detail) => { audit.unshift({ ts: new Date().toISOString(), event, detail }); if (audit.length > 100) audit.pop(); };
const cronAllow = () => new Set(REG.filter(r => r.cronId).map(r => r.cronId));
const sign = r => crypto.createHmac('sha256', SECRET).update([r.id, r.ts, r.action, r.cronId, JSON.stringify(r.params || {})].join('|')).digest('hex');

// ---- live product health, 60s cache, honest code+ms ----
let healthCache = { at: 0, data: {} };
async function liveHealth() {
  if (Date.now() - healthCache.at < 60000) return healthCache.data;
  const out = {};
  await Promise.all(REG.filter(r => r.url).map(async r => {
    const u = r.url + (r.id === 'botornot' ? '/health' : '');
    const t = Date.now();
    try { const resp = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 fx-map' } }); out[r.id] = { code: resp.status, ms: Date.now() - t }; }
    catch { out[r.id] = { code: 0, ms: Date.now() - t }; }
  }));
  healthCache = { at: Date.now(), data: out };
  return out;
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&display=swap');
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:Inter,-apple-system,"Segoe UI",Roboto,sans-serif;background:#F5F7FA;color:#1A1C21;font-size:13px}
.top{background:#1A1C21;color:#fff;display:flex;align-items:center;gap:14px;padding:0 18px;height:48px;position:sticky;top:0;z-index:20}
.top .logo{background:#0077CC;color:#fff;font-weight:700;border-radius:6px;padding:4px 9px}
.top h1{font-size:15px;font-weight:600}.top .sp{flex:1}.top .env{color:#A6B0C3;font-size:12px}
.wrap{max-width:1400px;margin:0 auto;padding:18px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:12px}
.panel{background:#fff;border:1px solid #D3DAE6;border-radius:8px;box-shadow:0 1px 2px rgba(0,0,0,.04);margin-bottom:12px}
.kpi{padding:14px 16px;cursor:pointer;text-align:left;font:inherit;width:100%}
.kpi:hover{border-color:#0077CC}.kpi.sel{outline:2px solid #0077CC}
.kpi .v{font-size:30px;font-weight:800;line-height:1.1}.kpi .k{color:#69707D;font-size:11px;text-transform:uppercase;letter-spacing:.06em;margin-top:2px}
.kpi .s{color:#69707D;font-size:11.5px;margin-top:4px}
.grid{display:grid;grid-template-columns:1.4fr 1fr;gap:12px}.grid3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:12px}
.panel .ph{display:flex;align-items:center;gap:8px;padding:11px 16px;border-bottom:1px solid #E6EAF0;font-weight:600}
.panel .ph .n{margin-left:auto;color:#69707D;font-weight:400;font-size:12px}
.panel .pb{padding:12px 16px}
table{width:100%;border-collapse:collapse;font-size:12.5px}
th{text-align:left;color:#69707D;font-weight:600;font-size:11px;text-transform:uppercase;letter-spacing:.05em;padding:7px 10px;border-bottom:1px solid #D3DAE6;background:#FAFBFD}
td{padding:8px 10px;border-bottom:1px solid #EDF0F5;vertical-align:top}
tr.job{cursor:pointer}tr:hover td{background:#F5F7FA}
a{color:#0077CC;text-decoration:none;font-weight:600}a:hover{text-decoration:underline}
.badge{display:inline-block;padding:1px 8px;border-radius:99px;font-size:11px;font-weight:600;white-space:nowrap}
.b-live{background:#E6F4EA;color:#137333}.b-planned{background:#FEF3C7;color:#92400E}.b-stale{background:#FCE8E6;color:#A50E0E}
.b-pending{background:#E8F0FE;color:#1A56DB}.b-done{background:#E6F4EA;color:#137333}.b-failed{background:#FCE8E6;color:#A50E0E}
.mut{color:#69707D}.small{font-size:11.5px}
.chip{display:inline-block;background:#EEF2F7;border:1px solid #D3DAE6;border-radius:4px;padding:0 6px;font-size:11px;color:#343741;margin:1px 2px 1px 0}
.bar{height:8px;background:#EDF0F5;border-radius:99px;overflow:hidden;min-width:80px}.bar i{display:block;height:100%}
.btn{font:inherit;font-size:12px;font-weight:600;border:1px solid #B9C4D6;background:#fff;color:#1A1C21;border-radius:5px;padding:4px 10px;cursor:pointer}
.btn:hover{background:#F0F4FA}.btn.primary{background:#0077CC;border-color:#0077CC;color:#fff}.btn.danger{color:#A50E0E;border-color:#E8B4B0}
.btn:disabled{opacity:.45;cursor:not-allowed}
input[type=time]{font:inherit;font-size:12px;border:1px solid #B9C4D6;border-radius:5px;padding:3px 6px}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(240px,1fr));gap:12px;padding:12px 16px}
.card{border:1px solid #D3DAE6;border-radius:8px;padding:14px;cursor:pointer;background:#fff}
.card:hover{border-color:#0077CC;box-shadow:0 4px 14px rgba(0,0,0,.07)}
.card h3{font-size:14px;margin-bottom:4px}.card .url{color:#0077CC;font-weight:600;font-size:12px;word-break:break-all}
.dot{display:inline-block;width:9px;height:9px;border-radius:99px;margin-right:5px}
.hub{display:flex;flex-direction:column;align-items:center}.hub svg{width:100%;max-width:620px;height:auto}
.hub .node{cursor:pointer;transform-box:fill-box;transform-origin:center;animation:hubDrift 5s ease-in-out infinite alternate}
.hub .node:hover{stroke:#1A1C21;stroke-width:3}
.hub .dept{cursor:pointer;transform-box:fill-box;transform-origin:center;animation:hubPulse 4s ease-in-out infinite}
.hub .ring{transform-box:fill-box;transform-origin:center;animation:hubRing 4s ease-in-out infinite}
.hub:hover .node,.hub:hover .dept,.hub:hover .ring{animation-play-state:paused}
@keyframes hubDrift{from{transform:translate(0,0) scale(1)}to{transform:translate(var(--dx,3px),var(--dy,-3px)) scale(1.18)}}
@keyframes hubPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.22)}}
@keyframes hubRing{0%,100%{transform:scale(1);opacity:.35}50%{transform:scale(1.18);opacity:.6}}
@media(prefers-reduced-motion:reduce){.hub .node,.hub .dept,.hub .ring{animation:none}}
#tip{position:fixed;pointer-events:none;background:#1A1C21;color:#fff;border-radius:6px;padding:8px 11px;font-size:12px;display:none;z-index:40;max-width:300px;box-shadow:0 8px 24px rgba(0,0,0,.3)}
#drawer{position:fixed;top:0;right:-460px;width:440px;max-width:94vw;height:100vh;background:#fff;border-left:1px solid #D3DAE6;box-shadow:-12px 0 32px rgba(0,0,0,.15);z-index:30;transition:right .22s ease;overflow:auto;padding:20px}
#drawer.open{right:0}#drawer h2{font-size:19px;margin:6px 0}#drawer .sec{margin:16px 0}
#drawer .sec h4{font-size:11px;text-transform:uppercase;letter-spacing:.06em;color:#69707D;margin-bottom:6px}
.kv{display:grid;grid-template-columns:110px 1fr;gap:5px 10px;font-size:12.5px}.kv b{color:#69707D;font-weight:600}
#scrim{position:fixed;inset:0;background:rgba(10,12,16,.35);display:none;z-index:25}#scrim.open{display:block}
#toast{position:fixed;right:18px;bottom:18px;background:#1A1C21;color:#fff;padding:11px 16px;border-radius:6px;display:none;max-width:440px;box-shadow:0 8px 24px rgba(0,0,0,.25);z-index:50}
.mascot{position:fixed;left:16px;bottom:14px;background:#1A1C21;color:#9fe8d8;font-family:ui-monospace,monospace;font-size:12px;padding:6px 10px;border-radius:6px;z-index:10}
.login{max-width:360px;margin:16vh auto 0}.login .pb{padding:22px}
.login input{width:100%;padding:10px 12px;font:inherit;border:1px solid #B9C4D6;border-radius:5px;margin:10px 0}.login button{width:100%;padding:10px}
.foot{color:#69707D;font-size:11.5px;text-align:center;padding:14px}
.legend{display:flex;gap:14px;flex-wrap:wrap;font-size:11.5px;color:#69707D;padding:0 16px 12px}
body.dark{background:#101216;color:#E6EAF0}
body.dark .panel,body.dark .card,body.dark #drawer{background:#171A21;border-color:#2A2F3A;box-shadow:none;color:#E6EAF0}
body.dark .panel .ph{border-color:#2A2F3A}body.dark th{background:#1D212B;border-color:#2A2F3A;color:#98A2B3}
body.dark td{border-color:#232833}body.dark tr:hover td{background:#1B1F28}
body.dark .mut,body.dark .kpi .k,body.dark .kpi .s,body.dark .panel .ph .n,body.dark .foot,body.dark .legend,body.dark .kv b{color:#98A2B3}
body.dark .chip{background:#232833;border-color:#343B4A;color:#C7CEDA}
body.dark .bar{background:#232833}body.dark .btn{background:#1D212B;border-color:#343B4A;color:#E6EAF0}
body.dark .btn.primary{background:#0077CC;color:#fff}body.dark input[type=time]{background:#1D212B;border-color:#343B4A;color:#E6EAF0}
body.dark a,body.dark .card .url{color:#4DA3E8}
@media(max-width:980px){.kpis{grid-template-columns:repeat(2,1fr)}.grid,.grid3{grid-template-columns:1fr}}
`;

function page(res, code, body) {
  res.writeHead(code, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex, nofollow', 'X-Content-Type-Options': 'nosniff' });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>fx Company Map</title><script>try{if(localStorage.getItem('map-theme')==='dark')document.documentElement.classList.add('dark-pre')}catch(e){}</script><style>html.dark-pre body{background:#101216}</style><style>${CSS}</style></head><body>${body}<div class="mascot" aria-hidden="true">[o_o]</div><div id="tip"></div><div id="toast"></div></body></html>`);
}
const json = (res, code, obj) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }); res.end(JSON.stringify(obj)); };
const DEPT_COLORS = { Content: '#C2502E', Products: '#0077CC', Operations: '#1E8A5A', Platform: '#7A4FC2' };
const color = d => DEPT_COLORS[d] || '#69707D';
const stale = () => { const t = Date.parse(DATA.collectedAt || ''); return !t || Date.now() - t > 48 * 3600e3; };

function hubSvg(depts) {
  const cx = 320, cy = 260, R = 200;
  let s = `<svg viewBox="0 0 640 520" role="img" aria-label="Job topology — every dot is a job, click it">`;
  depts.forEach((d, i) => {
    const a = (i / Math.max(depts.length, 1)) * Math.PI * 2 - Math.PI / 2;
    const x = cx + Math.cos(a) * R, y = cy + Math.sin(a) * R * 0.78;
    const jobs = REG.filter(r => r.dept === d);
    s += `<line x1="${cx}" y1="${cy}" x2="${x}" y2="${y}" stroke="${color(d)}" stroke-width="1.4" opacity=".55"/>`;
    jobs.forEach((r, j) => {
      const t = jobs.length === 1 ? 0.62 : 0.36 + (j / (jobs.length - 1)) * 0.52;
      const nx = cx + (x - cx) * t + Math.sin(j * 2.4 + i) * 14;
      const ny = cy + (y - cy) * t + Math.cos(j * 2.1 + i) * 12;
      const dx = ((x - cx) / R * 6).toFixed(1), dy = ((y - cy) / R * 6).toFixed(1);
      s += `<circle class="node" data-job="${esc(r.id)}" style="--dx:${dx}px;--dy:${dy}px;animation-delay:${(j * 0.45 + i * 0.8).toFixed(2)}s" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="${r.status === 'live' ? 8 : 6}" fill="${r.status === 'live' ? color(d) : '#fff'}" stroke="${color(d)}" stroke-width="2"><title>${esc(r.title)} — ${esc(r.status)}${r.lastRun ? ' · last ' + esc(r.lastRun) : ''}</title></circle>`;
    });
    s += `<circle class="dept" data-dept="${esc(d)}" style="animation-delay:${(i * 0.9).toFixed(2)}s" cx="${x}" cy="${y}" r="11" fill="${color(d)}"><title>${esc(d)} — click to filter</title></circle>`;
    const lx = cx + Math.cos(a) * (R + 46), ly = cy + Math.sin(a) * (R + 40) * 0.78;
    s += `<text x="${lx}" y="${ly}" text-anchor="middle" font-size="13" font-weight="600" letter-spacing="2" fill="currentColor" font-family="Inter,sans-serif">${esc(d.toUpperCase())}</text>`;
  });
  s += `<circle cx="${cx}" cy="${cy}" r="23" fill="#1A1C21"/><circle class="ring" cx="${cx}" cy="${cy}" r="35" fill="none" stroke="#1A1C21" stroke-width="1.2" opacity=".35"/>`;
  s += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="13" fill="#9fe8d8" font-family="ui-monospace,monospace">fx</text></svg>`;
  return s;
}

function barChart() {
  const rows = DATA.postsByDay || [];
  if (!rows.length) return '<p class="mut">No post data collected yet — run collect.py.</p>';
  const max = Math.max(...rows.map(r => r.count), 1), W = 520, H = 170, bw = W / rows.length;
  let s = `<svg viewBox="0 0 ${W} ${H + 34}" style="width:100%;height:auto" role="img" aria-label="Published posts per day">`;
  rows.forEach((r, i) => {
    const h = (r.count / max) * H;
    s += `<rect class="barcol" data-day="${esc(r.date)}" x="${i * bw + 10}" y="${H - h}" width="${bw - 20}" height="${h}" rx="4" fill="#00BFB3" style="cursor:pointer"><title>${esc(r.date)}: ${r.count} published — click for jobs</title></rect>`;
    s += `<text x="${i * bw + bw / 2}" y="${H - h - 6}" text-anchor="middle" font-size="13" font-weight="700" fill="currentColor">${r.count}</text>`;
    s += `<text x="${i * bw + bw / 2}" y="${H + 20}" text-anchor="middle" font-size="11" fill="#69707D">${esc(r.date.slice(5))}</text>`;
  });
  return s + '</svg>';
}

function donut(depts) {
  const total = REG.length || 1; let acc = 0; const R = 74, C = 2 * Math.PI * R;
  let s = `<svg viewBox="0 0 200 200" style="width:190px;height:auto" role="img" aria-label="Jobs by department">`;
  for (const d of depts) {
    const n = REG.filter(r => r.dept === d).length, frac = n / total;
    s += `<circle class="donutseg" data-dept="${esc(d)}" cx="100" cy="100" r="${R}" fill="none" stroke="${color(d)}" stroke-width="30" stroke-dasharray="${(frac * C).toFixed(1)} ${C.toFixed(1)}" stroke-dashoffset="${(-acc * C).toFixed(1)}" transform="rotate(-90 100 100)" style="cursor:pointer"><title>${esc(d)}: ${n} jobs — click to filter</title></circle>`;
    acc += frac;
  }
  s += `<text x="100" y="96" text-anchor="middle" font-size="26" font-weight="800" fill="currentColor">${REG.length}</text><text x="100" y="116" text-anchor="middle" font-size="11" fill="#69707D">jobs mapped</text></svg>`;
  return s;
}

async function renderMap(base) {
  const health = await liveHealth();
  const depts = [...new Set(REG.map(r => r.dept))];
  const live = REG.filter(r => r.status === 'live'), planned = REG.filter(r => r.status === 'planned');
  const products = REG.filter(r => r.dept === 'Products'), crons = REG.filter(r => r.cronId);
  const pending = queue.filter(q => q.status === 'pending').length;
  const healthy = products.filter(r => r.url && health[r.id] && health[r.id].code === 200).length;
  const kpi = (f, v, k, s, c) => `<button class="panel kpi" data-filter="${f}"><div class="v" ${c ? `style="color:${c}"` : ''}>${v}</div><div class="k">${k}</div><div class="s">${s} — click to list</div></button>`;
  let h = `<div class="top"><span class="logo">fx</span><h1>Company Map</h1><span class="env">Operations console · private · data ${esc(DATA.collectedAt || 'unknown')}${stale() ? ' · STALE — rerun collect.py' : ''}</span><span class="sp"></span><span class="env">${SECRET ? 'controls armed' : 'controls locked'}</span><button class="btn" id="themeBtn" onclick="toggleTheme()">Dark</button></div><div class="wrap">`;
  h += `<div class="kpis">
    ${kpi('all', REG.length, 'Jobs mapped', depts.join(' · '))}
    ${kpi('live', live.length, 'Live now', healthy + '/' + products.filter(r => r.url).length + ' products HTTP 200', '#137333')}
    ${kpi('planned', planned.length, 'Planned', planned.map(r => r.title).join(', ') || 'none', '#92400E')}
    ${kpi('dept', depts.length, 'Departments', depts.map(d => d + ' ' + REG.filter(r => r.dept === d).length).join(' · '))}
    ${kpi('queue', pending, 'Control requests pending', queue.length + ' total this boot', '#1A56DB')}</div>`;
  // drill-down job list (KPI / dept / chart click target)
  h += `<div class="panel" id="jobsPanel"><div class="ph"><span id="jobsTitle">All jobs — click a row for detail, description, evidence, controls</span><span class="n"><button class="btn" onclick="setFilter('all')">Reset filter</button></span></div>
  <table><tr><th>Job</th><th>Dept</th><th>Status</th><th>Schedule</th><th>Last run → result</th><th>Next</th></tr>`;
  for (const r of REG) {
    h += `<tr class="job" data-job="${esc(r.id)}" data-status="${esc(r.status)}" data-dept="${esc(r.dept)}"><td><b>${esc(r.title)}</b><div class="mut small">${esc(r.desc || '')}</div></td>
    <td><span class="chip" style="border-color:${color(r.dept)};color:${color(r.dept)}">${esc(r.dept)}</span></td>
    <td><span class="badge b-${esc(r.status)}">${esc(r.status)}</span></td><td class="mut">${esc(r.schedule || r.cadence || '')}</td>
    <td>${r.lastRun ? esc(r.lastRun) + '<div class="mut small">' + esc(r.lastResult || '') + '</div>' : '<span class="mut">no run evidence collected</span>'}</td>
    <td class="mut">${esc(r.nextRun || (r.kind === 'product' ? '24/7' : '—'))}</td></tr>`;
  }
  h += `</table></div>`;
  // topology + charts
  h += `<div class="grid"><div class="panel"><div class="ph">Topology — every dot is a job<span class="n">hover = identity · click dot = detail · click dept = filter</span></div><div class="pb hub">${hubSvg(depts)}</div>
  <div class="legend"><span><span class="dot" style="background:#1E8A5A"></span>filled = live</span><span><span class="dot" style="background:#fff;border:2px solid #92400E"></span>hollow = planned</span><span>dot size = status weight, color = department</span></div></div>
  <div><div class="panel"><div class="ph">Published posts / day<span class="n">from post-log · click bar</span></div><div class="pb">${barChart()}</div></div>
  <div class="panel"><div class="ph">Jobs by department<span class="n">click segment to filter</span></div><div class="pb" style="display:flex;gap:16px;align-items:center">${donut(depts)}<table>${depts.map(d => { const j = REG.filter(r => r.dept === d), l = j.filter(r => r.status === 'live').length; return `<tr class="job" data-deptrow="${esc(d)}"><td><span class="dot" style="background:${color(d)}"></span>${esc(d)}</td><td>${l}/${j.length} live</td><td style="width:34%"><div class="bar"><i style="width:${j.length ? Math.round(l / j.length * 100) : 0}%;background:${color(d)}"></i></div></td></tr>`; }).join('')}</table></div></div></div></div>`;
  // autopost detail
  const ap = (REG.find(r => r.id === 'ig-reel') || {}).detail || {};
  h += `<div class="panel"><div class="ph">Autopost — next, last, stock, failures<span class="n">evidence from post-log + stock buckets</span></div><div class="pb"><div class="grid3">
    <div><b>Next post</b>${ap.nextPost ? `<p style="margin-top:6px">${esc(ap.nextPost.date)} · ${esc(ap.nextPost.hook)}</p><p class="mut small">${esc(ap.nextPost.file)} · ready asset, publishes real-time (scheduling API 403)</p>` : '<p class="mut">No ready asset queued.</p>'}
    <p class="small" style="margin-top:8px">Reel next: ${esc((REG.find(r => r.id === 'ig-reel') || {}).nextRun || '')} · Tips next: ${esc((REG.find(r => r.id === 'ig-tips') || {}).nextRun || '')}</p></div>
    <div><b>Last posted</b>${(ap.lastPosted || []).map(p => `<p style="margin-top:6px">${esc(p.date)} · ${p.url ? `<a href="${esc(p.url)}" target="_blank" rel="noopener">${esc(p.hook)} ↗</a>` : esc(p.hook)}</p>`).join('') || '<p class="mut">None collected.</p>'}</div>
    <div><b>Stock &amp; failures</b><p style="margin-top:6px">English reels: <b>${ap.stockEnglish ?? '?'}</b> · B minimal: <b>${ap.stockB ?? '?'}</b> · published total: <b>${ap.publishedTotal ?? '?'}</b></p>
    ${(ap.failures || []).map(f => `<p class="small" style="margin-top:5px"><span class="badge b-stale">known</span> ${esc(f)}</p>`).join('')}</div>
  </div></div></div>`;
  // products cards
  h += `<div class="panel"><div class="ph">Products — click card for detail, link opens live<span class="n">health rechecked live, 60s cache</span></div><div class="cards">`;
  for (const r of products) {
    const hh = health[r.id];
    const htxt = r.url ? (hh ? `<span class="dot" style="background:${hh.code === 200 ? '#1E8A5A' : '#C0392B'}"></span>HTTP ${hh.code || 'unreachable'} · ${hh.ms}ms` : 'health unknown') : '<span class="mut">not deployed yet</span>';
    h += `<div class="card" data-job="${esc(r.id)}"><h3>${esc(r.title)} <span class="badge b-${esc(r.status)}">${esc(r.status)}</span></h3>
    <p class="mut small">${esc(r.desc || '')}</p><p style="margin:8px 0">${htxt}</p>
    ${r.url ? `<a class="url" href="${esc(r.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(r.url.replace('https://', ''))} ↗</a>` : '<span class="mut small">no live URL — planned</span>'}
    <p style="margin-top:8px">${(r.guardrails || []).map(g => `<span class="chip">${esc(g)}</span>`).join('')}</p>
    ${r.diagram ? `<p class="mut small" style="margin-top:6px">▦ ${esc(r.diagram)}</p>` : ''}</div>`;
  }
  h += `</div></div>`;
  // operations controls — rows always render from registry cronIds
  h += `<div class="panel"><div class="ph">Operations — cron controls (${crons.length} jobs)<span class="n">signed queue → Muse poller (5m) executes → WhatsApp report</span></div>
  <table><tr><th>Job</th><th>Schedule</th><th>Last → next</th><th>Controls</th><th>Reschedule (daily)</th></tr>`;
  for (const r of crons) {
    const dis = SECRET ? '' : ' disabled';
    h += `<tr><td><b>${esc(r.title)}</b><div class="mut small">${esc(r.cronId)} · ${esc(r.dept)}</div><div class="mut small">${esc(r.desc || '')}</div></td>
    <td>${esc(r.schedule || r.cadence || '')}</td>
    <td class="small">${esc(r.lastRun || 'no evidence')}<div class="mut">→ ${esc(r.nextRun || '')}</div></td>
    <td style="white-space:nowrap"><button class="btn primary" ${dis} onclick="ctl('enable','${esc(r.cronId)}')">Start</button>
    <button class="btn danger" ${dis} onclick="ctl('disable','${esc(r.cronId)}')">Stop</button>
    <button class="btn" ${dis} onclick="ctl('run','${esc(r.cronId)}')">Run now</button></td>
    <td style="white-space:nowrap"><input type="time" id="t-${esc(r.cronId)}"> <button class="btn" ${dis} onclick="resched('${esc(r.cronId)}')">Apply</button></td></tr>`;
  }
  if (!crons.length) h += `<tr><td colspan="5" class="mut">No cron jobs in registry — registry env is stale; rerun collect.py and push MAP_REGISTRY_JSON.</td></tr>`;
  h += `</table>${SECRET ? '' : '<div class="pb mut">Controls locked: MAP_CONTROL_SECRET unset — fail-closed.</div>'}</div>`;
  // queue + audit
  h += `<div class="grid"><div class="panel"><div class="ph">Control queue<span class="n">${queue.length} requests</span></div><table><tr><th>Time</th><th>Action</th><th>Cron</th><th>Status</th><th>Result</th></tr>`;
  for (const q of queue.slice(0, 12)) h += `<tr><td class="mut">${esc(q.ts.slice(5, 16).replace('T', ' '))}</td><td>${esc(q.action)}${q.params && q.params.time ? ' ' + esc(q.params.time) : ''}</td><td class="mut">${esc(q.cronId)}</td><td><span class="badge b-${esc(q.status)}">${esc(q.status)}</span></td><td class="mut">${esc(q.result || '')}</td></tr>`;
  if (!queue.length) h += `<tr><td colspan="5" class="mut">No control requests yet — use Start/Stop/Run above.</td></tr>`;
  h += `</table></div><div class="panel"><div class="ph">Audit log</div><table><tr><th>Time</th><th>Event</th><th>Detail</th></tr>`;
  for (const a of audit.slice(0, 12)) h += `<tr><td class="mut">${esc(a.ts.slice(5, 16).replace('T', ' '))}</td><td>${esc(a.event)}</td><td class="mut">${esc(a.detail)}</td></tr>`;
  if (!audit.length) h += `<tr><td colspan="3" class="mut">No audit events this boot.</td></tr>`;
  h += `</table></div></div>`;
  h += `<p class="foot">Private ops console · every number drills to its jobs · snapshot ${esc(DATA.collectedAt || 'unknown')}${stale() ? ' (STALE)' : ''} · queue in-memory (restart clears pending)</p></div>
  <div id="scrim" onclick="closeDrawer()"></div><aside id="drawer" aria-label="Job detail"></aside>`;
  const clientReg = REG.map(r => ({ ...r, health: health[r.id] || null }));
  h += `<script>
  const BASE=${JSON.stringify(base)}, REG=${JSON.stringify(clientReg)}, SECRET_ON=${SECRET ? 'true' : 'false'};
  const byId=Object.fromEntries(REG.map(r=>[r.id,r]));
  function applyTheme(t){document.body.classList.toggle('dark',t==='dark');const b=document.getElementById('themeBtn');if(b)b.textContent=t==='dark'?'Light':'Dark'}
  function toggleTheme(){const t=document.body.classList.contains('dark')?'light':'dark';try{localStorage.setItem('map-theme',t)}catch(e){}applyTheme(t)}
  try{applyTheme(localStorage.getItem('map-theme')||(matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'))}catch(e){}
  function toast(m){const t=document.getElementById('toast');t.textContent=m;t.style.display='block';setTimeout(()=>t.style.display='none',6500)}
  const escS=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  function setFilter(f){
    document.querySelectorAll('.kpi').forEach(k=>k.classList.toggle('sel',k.dataset.filter===f));
    let n=0;
    document.querySelectorAll('#jobsPanel tr.job').forEach(tr=>{
      const show=f==='all'||tr.dataset.status===f||tr.dataset.dept===f||(f==='dept')||(f==='queue'&&false);
      tr.style.display=show?'':'none'; if(show)n++;
    });
    document.getElementById('jobsTitle').textContent=(f==='all'?'All jobs':f==='dept'?'All jobs by department':f+' — '+n+' job(s)')+' — click a row for detail';
    if(f==='queue')document.querySelectorAll('.panel')[document.querySelectorAll('.panel').length-2].scrollIntoView({behavior:'smooth'});
    else document.getElementById('jobsPanel').scrollIntoView({behavior:'smooth',block:'start'});
  }
  document.querySelectorAll('.kpi').forEach(k=>k.onclick=()=>setFilter(k.dataset.filter));
  document.querySelectorAll('[data-deptrow]').forEach(el=>el.onclick=()=>setFilter(el.dataset.deptrow));
  document.querySelectorAll('.donutseg,.dept').forEach(el=>el.addEventListener('click',()=>setFilter(el.dataset.dept)));
  document.querySelectorAll('.barcol').forEach(el=>el.addEventListener('click',()=>{setFilter('live');toast(el.dataset.day+': published posts — see Autopost panel for links')}));
  const tip=document.getElementById('tip');
  function openJob(id){
    const r=byId[id]; if(!r)return;
    const d=r.detail||{};
    let h='<button class="btn" onclick="closeDrawer()">✕ Close</button>';
    h+='<h2>'+escS(r.title)+'</h2><span class="badge b-'+escS(r.status)+'">'+escS(r.status)+'</span> <span class="chip">'+escS(r.dept)+'</span> <span class="chip">'+escS(r.kind)+'</span>';
    h+='<div class="sec"><h4>What it does</h4><p>'+escS(r.desc||'No description collected.')+'</p></div>';
    h+='<div class="sec"><h4>Evidence</h4><div class="kv">';
    h+='<b>Schedule</b><span>'+escS(r.schedule||r.cadence||'—')+'</span>';
    h+='<b>Last run</b><span>'+escS(r.lastRun||'no run evidence collected')+'</span>';
    h+='<b>Result</b><span>'+escS(r.lastResult||'—')+'</span>';
    h+='<b>Next</b><span>'+escS(r.nextRun||(r.kind==='product'?'24/7':'—'))+'</span>';
    if(r.cronId)h+='<b>Cron ID</b><span>'+escS(r.cronId)+'</span>';
    if(r.health)h+='<b>Health</b><span>HTTP '+r.health.code+' · '+r.health.ms+'ms (live check)</span>';
    if(r.diagram)h+='<b>Diagram</b><span>'+escS(r.diagram)+'</span>';
    h+='</div></div>';
    if(d.nextPost||d.lastPosted||d.stockEnglish!=null){
      h+='<div class="sec"><h4>Autopost detail</h4>';
      if(d.nextPost)h+='<p><b>Next:</b> '+escS(d.nextPost.date)+' · '+escS(d.nextPost.hook)+'<br><span class="mut small">'+escS(d.nextPost.file)+'</span></p>';
      (d.lastPosted||[]).forEach(p=>{h+='<p style="margin-top:6px"><b>Posted</b> '+escS(p.date)+' · '+(p.url?'<a href="'+escS(p.url)+'" target="_blank" rel="noopener">'+escS(p.hook)+' ↗</a>':escS(p.hook))+'</p>'});
      if(d.stockEnglish!=null)h+='<p style="margin-top:6px">Stock English <b>'+d.stockEnglish+'</b> · B <b>'+d.stockB+'</b> · published <b>'+d.publishedTotal+'</b></p>';
      (d.failures||[]).forEach(f=>{h+='<p class="small" style="margin-top:5px"><span class="badge b-stale">known</span> '+escS(f)+'</p>'});
      h+='</div>';
    }
    if((r.guardrails||[]).length)h+='<div class="sec"><h4>Guardrails</h4>'+r.guardrails.map(g=>'<span class="chip">'+escS(g)+'</span>').join('')+'</div>';
    h+='<div class="sec"><h4>Actions</h4>';
    if(r.url)h+='<p><a href="'+escS(r.url)+'" target="_blank" rel="noopener">Open live ↗ '+escS(r.url.replace('https://',''))+'</a></p>';
    if(r.cronId){
      const dis=SECRET_ON?'':' disabled';
      h+='<p style="margin-top:8px"><button class="btn primary"'+dis+' onclick="ctl(\\'enable\\',\\''+escS(r.cronId)+'\\')">Start</button> <button class="btn danger"'+dis+' onclick="ctl(\\'disable\\',\\''+escS(r.cronId)+'\\')">Stop</button> <button class="btn"'+dis+' onclick="ctl(\\'run\\',\\''+escS(r.cronId)+'\\')">Run now</button></p>';
      h+='<p style="margin-top:8px"><input type="time" id="dt-'+escS(r.cronId)+'"> <button class="btn"'+dis+' onclick="reschedD(\\''+escS(r.cronId)+'\\')">Reschedule daily</button></p>';
      if(!SECRET_ON)h+='<p class="mut small">Controls locked — MAP_CONTROL_SECRET unset.</p>';
    }
    if(!r.url&&!r.cronId)h+='<p class="mut">No live link or cron control for this node yet — planned/platform node.</p>';
    h+='</div>';
    const dr=document.getElementById('drawer'); dr.innerHTML=h; dr.classList.add('open');
    document.getElementById('scrim').classList.add('open');
  }
  function closeDrawer(){document.getElementById('drawer').classList.remove('open');document.getElementById('scrim').classList.remove('open')}
  document.addEventListener('keydown',e=>{if(e.key==='Escape')closeDrawer()});
  document.querySelectorAll('[data-job]').forEach(el=>{
    el.addEventListener('click',()=>openJob(el.dataset.job));
    el.addEventListener('mousemove',e=>{
      const r=byId[el.dataset.job]; if(!r)return;
      tip.innerHTML='<b>'+escS(r.title)+'</b><br>'+escS(r.dept)+' · '+escS(r.status)+(r.lastRun?'<br>last: '+escS(r.lastRun):'')+(r.nextRun?'<br>next: '+escS(r.nextRun):'')+'<br><span style="color:#A6B0C3">click for detail + controls</span>';
      tip.style.display='block'; tip.style.left=(e.clientX+14)+'px'; tip.style.top=(e.clientY+14)+'px';
    });
    el.addEventListener('mouseleave',()=>tip.style.display='none');
  });
  async function ctl(action,cronId,params){
    if(!confirm(action.toUpperCase()+' '+cronId+' ? Signed queue → Muse poller executes within 5m → WhatsApp report.'))return;
    const r=await fetch(BASE+'/control',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({action,cronId,params:params||{}})});
    const j=await r.json().catch(()=>({}));
    toast(r.ok?('Queued '+action+' '+cronId+' ('+j.id+') — poller executes within 5m.'):('Refused: '+(j.error||r.status)));
    if(r.ok)setTimeout(()=>location.reload(),1400);
  }
  function resched(cronId){const v=document.getElementById('t-'+cronId).value;if(!v){toast('Pick a time first');return}ctl('reschedule',cronId,{time:v})}
  function reschedD(cronId){const v=document.getElementById('dt-'+cronId).value;if(!v){toast('Pick a time first');return}ctl('reschedule',cronId,{time:v})}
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
  if (route === '/health') return json(res, 200, { ok: true, authConfigured: !!PASS, controlConfigured: !!SECRET, pending: queue.filter(q => q.status === 'pending').length, jobs: REG.length, crons: cronsCount(), collectedAt: DATA.collectedAt || null });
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
  renderMap(base).then(h => page(res, 200, h)).catch(() => page(res, 500, '<div class="login panel"><div class="pb"><b>Render error</b></div></div>'));
}
const cronsCount = () => REG.filter(r => r.cronId).length;

module.exports = { handleMap };
