'use strict';
// fx Company Map v2 — function-first private ops console (isolated test build).
// Upgrades over v1:
// 1. Inline Start + Stop + Run + Inspect controls on every cron row.
// 2. Persistent state file (MAP_STATE_FILE) for queue & audit across restarts.
// 3. Smart Secure cookie flag based on HTTPS/proxy headers (with MAP_INSECURE_COOKIE override for HTTP).
// 4. Optional webhook forwarder (MAP_CONTROL_WEBHOOK_URL) + GET /api/state live refresh.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PASS = process.env.MAP_PASSWORD || '';
const SECRET = process.env.MAP_CONTROL_SECRET || '';
const STATE_FILE = process.env.MAP_STATE_FILE || path.join(__dirname, '.map-state-v2.json');
const CONTROL_WEBHOOK = process.env.MAP_CONTROL_WEBHOOK_URL || '';
const ALLOW_INSECURE_COOKIE = process.env.MAP_INSECURE_COOKIE === '1';

let REG = [], DATA = {};
try { REG = JSON.parse(process.env.MAP_REGISTRY_JSON || '[]'); } catch { REG = []; }
try { DATA = JSON.parse(process.env.MAP_DATA_JSON || '{}'); } catch { DATA = {}; }
if (!Array.isArray(REG)) REG = [];

const DEFAULTS = {
  kost: { url: 'https://kost.fx-studio.web.id' },
  gdrive: { url: 'https://drive.fx-studio.web.id' },
  botornot: { url: 'https://bot.fx-studio.web.id' },
  freellmapi: { url: 'https://llm.fx-studio.web.id' },
  askcrt: { url: 'https://fx-studio.web.id' },
  'ig-reel': { cronId: 'ig-daily-mascot-reel' },
  'ig-tips': { cronId: 'ig-weekly-tips-batch' },
  blog: { cronId: 'fx-studio-daily-blog-post' },
  threads: { cronId: 'threads-daily-post-draft' },
  'threads-reply': { cronId: 'threads-auto-reply-1430' },
  'threads-reply-2030': { cronId: 'threads-auto-reply-2030' },
  'threads-first-hour': { cronId: 'threads-first-hour-check' },
  'memory-sync': { cronId: 'memory-sync-audit-2days' },
  'b-stock': { cronId: 'b-english-stock-production' },
};
for (const r of REG) {
  Object.assign(r, {
    ...(DEFAULTS[r.id] || {}),
    ...Object.fromEntries(Object.entries(r).filter(([, v]) => v !== '' && v != null))
  });
}

const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const token = () => crypto.createHmac('sha256', PASS || 'disabled').update('fx-map-v2').digest('hex');
const safeEq = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && crypto.timingSafeEqual(Buffer.from(a), Buffer.from(b));

function isHttpsReq(req) {
  if (ALLOW_INSECURE_COOKIE) return false;
  const xfProto = String(req.headers['x-forwarded-proto'] || '').split(',')[0].trim().toLowerCase();
  return Boolean(req.socket && req.socket.encrypted) || xfProto === 'https';
}

function authed(req) {
  if (!PASS) return false;
  const m = (req.headers.cookie || '').match(/mapauth=([a-f0-9]+)/);
  return !!m && safeEq(m[1], token());
}
function secretOk(req) {
  return !!SECRET && safeEq(String(req.headers['x-map-secret'] || ''), SECRET);
}

const attempts = new Map();
function rateLimited(ip) {
  const now = Date.now();
  const a = (attempts.get(ip) || []).filter(t => now - t < 60000);
  a.push(now);
  attempts.set(ip, a);
  return a.length > 10;
}

let queue = [], audit = [];
function loadPersistedState() {
  try {
    if (fs.existsSync(STATE_FILE)) {
      const raw = JSON.parse(fs.readFileSync(STATE_FILE, 'utf8'));
      if (Array.isArray(raw.queue)) queue = raw.queue.slice(0, 100);
      if (Array.isArray(raw.audit)) audit = raw.audit.slice(0, 100);
    }
  } catch {}
}
function savePersistedState() {
  try {
    fs.mkdirSync(path.dirname(STATE_FILE), { recursive: true });
    fs.writeFileSync(STATE_FILE, JSON.stringify({ queue: queue.slice(0, 100), audit: audit.slice(0, 100) }, null, 2), { mode: 0o600 });
  } catch {}
}
loadPersistedState();

const logAudit = (event, detail) => {
  audit.unshift({ ts: new Date().toISOString(), event, detail });
  if (audit.length > 100) audit.pop();
  savePersistedState();
};
const cronAllow = () => new Set(REG.filter(r => r.cronId).map(r => r.cronId));
const sign = r => crypto.createHmac('sha256', SECRET || 'locked')
  .update([r.id, r.ts, r.action, r.cronId, JSON.stringify(r.params || {})].join('|'))
  .digest('hex');

async function forwardControlWebhook(item) {
  if (!CONTROL_WEBHOOK) return null;
  try {
    const headers = { 'Content-Type': 'application/json' };
    if (SECRET) headers['x-map-secret'] = SECRET;
    const resp = await fetch(CONTROL_WEBHOOK, {
      method: 'POST',
      headers,
      body: JSON.stringify(item),
      signal: AbortSignal.timeout(5000)
    });
    return { ok: resp.ok, status: resp.status };
  } catch (err) {
    return { ok: false, error: String(err && err.message || err) };
  }
}

// ---- live product health, 60s cache, honest code+ms ----
let healthCache = { at: 0, data: {} };
async function liveHealth() {
  if (Date.now() - healthCache.at < 60000) return healthCache.data;
  const out = {};
  await Promise.all(REG.filter(r => r.url).map(async r => {
    const u = r.url + (r.id === 'botornot' ? '/health' : '');
    const t = Date.now();
    try {
      const resp = await fetch(u, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0 fx-map-v2' } });
      out[r.id] = { code: resp.status, ms: Date.now() - t };
    } catch {
      out[r.id] = { code: 0, ms: Date.now() - t };
    }
  }));
  healthCache = { at: Date.now(), data: out };
  return out;
}

const CSS = `
@import url('https://fonts.googleapis.com/css2?family=Fira+Code:wght@400;500;600;700&family=Inter:wght@400;500;600;700;800&display=swap');
:root{
  color-scheme:light;
  --bg:#EEF2F7; --surface:#FFFFFF; --surface-2:#F8FAFC; --surface-3:#F1F5F9;
  --border:#CBD5E1; --border-soft:#E2E8F0;
  --text:#0F172A; --muted:#475569; --faint:#64748B;
  --accent:#15803D; --accent-bright:#16A34A; --accent-ink:#FFFFFF;
  --accent-soft:rgba(22,163,74,.10); --link:#0369A1;
  --topbar:#0F172A; --topbar-text:#E2E8F0; --topbar-muted:#94A3B8;
  --green-bg:#DCFCE7; --green-tx:#166534;
  --amber-bg:#FEF3C7; --amber-tx:#92400E;
  --red-bg:#FEE2E2; --red-tx:#991B1B; --red:#B91C1C;
  --blue-bg:#DBEAFE; --blue-tx:#1E40AF;
  --shadow:0 1px 2px rgba(15,23,42,.06),0 1px 3px rgba(15,23,42,.05);
  --shadow-lg:0 16px 40px rgba(15,23,42,.18);
  --ring:0 0 0 2px var(--bg),0 0 0 4px var(--accent-bright);
  --grid:rgba(100,116,139,.22);
}
html.dark,body.dark{
  color-scheme:dark;
  --bg:#030712;--surface:#0A1120;--surface-2:#0D1526;--surface-3:#060E18;
  --border:#1E293B;--border-soft:#1E293B;--text:#E6F1F8;--muted:#8FA6B8;--faint:#5F7A8D;
  --accent:#2DD4BF;--accent-bright:#2DD4BF;--accent-ink:#04211C;--link:#22D3EE;--topbar:#050B16;
  --green-bg:rgba(52,211,153,.14);--green-tx:#34D399;--amber-bg:rgba(245,158,11,.14);--amber-tx:#F59E0B;
  --red-bg:rgba(248,113,113,.13);--red-tx:#F87171;--red:#F87171;--grid:rgba(148,163,184,.14);
  --blue-bg:rgba(59,130,246,.18); --blue-tx:#93C5FD;
  --shadow:0 1px 2px rgba(0,0,0,.35);--shadow-lg:0 20px 48px rgba(0,0,0,.55);
  --ring:0 0 0 2px var(--bg),0 0 0 4px var(--accent);
}
*{box-sizing:border-box;margin:0;padding:0}
html{scroll-behavior:smooth}
body{font-family:Inter,-apple-system,"Segoe UI",Roboto,sans-serif;background:#000;color:var(--text);font-size:13px;line-height:1.45;-webkit-font-smoothing:antialiased}
.num,.mono,.kpi .v,.healthpill,td .cronid,.card .url{font-family:"Fira Code",ui-monospace,SFMono-Regular,Menlo,monospace;font-variant-numeric:tabular-nums}
:focus{outline:none}
:focus-visible{outline:2px solid var(--accent-bright);outline-offset:2px;border-radius:4px}
::selection{background:var(--accent);color:var(--accent-ink)}
.top{background:var(--topbar);color:var(--topbar-text);display:flex;align-items:center;gap:12px;padding:10px 14px;min-height:60px;position:sticky;top:10px;z-index:40;margin:10px 10px 0;border:1px solid var(--border);border-radius:16px}
.top .logo{background:var(--accent);color:var(--accent-ink);font-family:"Fira Code",monospace;font-weight:700;border-radius:6px;padding:4px 9px;font-size:13px}
.top h1{font-size:15px;font-weight:700;letter-spacing:-.01em;white-space:nowrap}
.top .sp{flex:1}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:11.5px;font-weight:600;color:var(--topbar-muted);border:1px solid #2E3B57;border-radius:99px;padding:3px 10px;white-space:nowrap}
.syspill{border-color:var(--accent)!important;color:var(--accent-bright)!important}
.shell{display:grid;grid-template-columns:248px minmax(0,1fr);align-items:start;margin:0 auto}
.rail{position:sticky;top:76px;background:#050D16;border-right:1px solid #16233A;min-height:calc(100dvh - 76px);padding:22px 18px;display:flex;flex-direction:column;gap:4px}
.railbrand{display:flex;align-items:center;gap:12px;margin-bottom:20px}
.railbrand .logomark{width:42px;height:42px;border-radius:12px;background:linear-gradient(135deg,#14E0C8,#0EA5A4);display:flex;align-items:center;justify-content:center;flex:none}
.railbrand .bt{font-weight:800;font-size:15px;letter-spacing:.04em;color:#fff}
.railbrand .bs{font-family:"Fira Code",monospace;font-size:10.5px;color:#5F7A8D;margin-top:2px}
#railClose{display:none;margin-left:auto;width:38px;height:38px;border-radius:10px;background:#0D1526;border:1px solid #24344D;color:#CBD5E1;font-size:15px;cursor:pointer}
.rail .railh{font-family:"Fira Code",monospace;font-size:10.5px;font-weight:700;text-transform:uppercase;letter-spacing:.18em;color:var(--faint);padding:14px 8px 6px}
.rail a{display:flex;align-items:center;gap:10px;color:#CBD5E1;font-weight:500;font-size:13.5px;padding:10px 12px;border-radius:10px}
.rail a:hover{background:#0D1B2E;color:#fff;text-decoration:none}
.rail a.active{background:rgba(20,224,200,.1);color:#2DD4BF;box-shadow:inset 0 0 0 1px rgba(20,224,200,.35)}
.rail a .navlabel{flex:1}
.navcount{font-family:"Fira Code",monospace;font-size:11px;background:#0D1B2E;border:1px solid #1E3A4C;border-radius:99px;padding:2px 8px;color:#8FA6B8}
.navcount.live{color:#2DD4BF;border-color:rgba(45,212,191,.45)}
.navcount.alert{color:#F59E0B;border-color:rgba(245,158,11,.5);background:rgba(245,158,11,.1)}
.navcount.ok{color:#34D399;border-color:rgba(52,211,153,.45)}
.orch{margin-top:auto;border:1px solid #1E293B;border-radius:14px;padding:14px;background:#081120}
.orch h4{font-family:"Fira Code",monospace;font-size:11px;color:#E6F1F8;margin-bottom:8px;display:flex;justify-content:space-between}
.orch h4 span{color:#2DD4BF}
.orch .row{display:flex;justify-content:space-between;font-size:12px;padding:3px 0;color:var(--muted)}
.orch .row b{color:var(--text);font-family:"Fira Code",monospace;font-weight:600}
.orch .obar{height:5px;border-radius:99px;background:#16233A;margin:10px 0 8px;overflow:hidden}
.orch .obar i{display:block;height:100%;background:linear-gradient(90deg,#22D3EE,#34D399);border-radius:99px}
.orch .orow{display:flex;justify-content:space-between;font-family:"Fira Code",monospace;font-size:11px;color:#8FA6B8}
.wrap{padding:16px 12px 8px;min-width:0;display:flex;flex-direction:column}
section{scroll-margin-top:80px}
.kpis{display:grid;grid-template-columns:repeat(5,1fr);gap:12px;margin-bottom:16px}
.panel{background:linear-gradient(180deg,#0B1424,#0A1120);border:1px solid #1E293B;border-radius:16px;box-shadow:var(--shadow);margin-bottom:16px;overflow:hidden}
.panel.flash{border-color:var(--accent);box-shadow:var(--ring)}
.kpi{padding:18px;cursor:pointer;text-align:left;font:inherit;width:100%;transition:border-color .15s ease,transform .15s ease}
.kpi:hover{border-color:var(--accent);transform:translateY(-1px)}
.kpi.sel{border-color:var(--accent);box-shadow:inset 0 0 0 1px var(--accent),var(--shadow)}
.kpi .krow{display:flex;justify-content:space-between;align-items:center;gap:8px}
.kpi .k{font-family:"Fira Code",monospace;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.12em;color:var(--muted)}
.kpi .pill2{font-family:"Fira Code",monospace;font-size:10.5px;border:1px solid var(--border);border-radius:99px;padding:1px 8px;color:var(--muted)}
.kpi .vrow{display:flex;align-items:baseline;gap:10px;margin-top:12px;flex-wrap:wrap}
.kpi .v{font-size:36px;font-weight:700;line-height:1.1}
.kpi .metric{font-family:"Fira Code",monospace;font-size:12.5px;color:#2DD4BF}
.kpi .s{color:var(--muted);font-size:12.5px;margin-top:8px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.kpi[data-filter=live]{border-color:rgba(52,211,153,.55)} .kpi[data-filter=live] .v,.kpi[data-filter=live] .k{color:#34D399}
.kpi[data-filter=planned]{border-color:rgba(245,158,11,.55)} .kpi[data-filter=planned] .v,.kpi[data-filter=planned] .k{color:#FBBF24}
.grid{display:grid;grid-template-columns:1.15fr 1fr;gap:16px;align-items:start;margin-bottom:16px}
.grid>div{display:flex;flex-direction:column;gap:16px}
.panel .ph{display:flex;align-items:flex-start;gap:8px;padding:20px 22px 4px;font-weight:700;font-size:17px;flex-wrap:wrap}
.panel .ph .sub{display:block;width:100%;color:var(--muted);font-weight:400;font-size:13px;margin-top:3px}
.panel .ph .n{margin-left:auto;color:#34D399;font-weight:700;font-size:18px;text-align:right;font-family:"Fira Code",monospace}
.panel .ph .n small{display:block;color:var(--muted);font-size:11px;font-weight:400;margin-top:2px}
.panel .pb{padding:16px 22px 22px}
.tblwrap{overflow-x:auto;-webkit-overflow-scrolling:touch}
table{width:100%;border-collapse:collapse;font-size:12.5px}
#jobsPanel table{min-width:1060px}
#queuePanel table,#auditPanel table{min-width:680px}
th{text-align:left;color:var(--faint);font-weight:700;font-size:10.5px;text-transform:uppercase;letter-spacing:.08em;padding:12px 14px;border-bottom:1px solid var(--border);font-family:"Fira Code",monospace;white-space:nowrap}
td{padding:14px;border-bottom:1px solid #16233A;vertical-align:top}
tbody tr:last-child td{border-bottom:none}
tr.job{cursor:pointer}
tr.job:hover td,tr[data-deptrow]:hover td{background:var(--accent-soft)}
td .cronid{color:var(--faint);font-size:11px}
td .jobdesc{color:var(--muted);font-size:12px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;max-width:280px;margin-top:3px}
a{color:var(--link);text-decoration:none;font-weight:600}
a:hover{text-decoration:underline}
.badge{display:inline-block;padding:3px 11px;border-radius:99px;font-size:11px;font-weight:700;white-space:nowrap;font-family:"Fira Code",monospace;text-transform:uppercase;border:1px solid}
.b-live,.b-done{background:var(--green-bg);color:var(--green-tx);border-color:rgba(52,211,153,.45)}
.b-planned{background:var(--amber-bg);color:var(--amber-tx);border-color:rgba(245,158,11,.45)}
.b-stale,.b-failed{background:var(--red-bg);color:var(--red-tx);border-color:rgba(248,113,113,.45)}
.b-pending{background:var(--blue-bg);color:var(--blue-tx);border-color:rgba(96,165,250,.45)}
.mut{color:var(--muted)}.small{font-size:11.5px}
.chip{display:inline-block;background:#060E18;border:1px solid #24344D;border-radius:7px;padding:3px 9px;font-size:11.5px;font-weight:600;color:#CBD5E1;margin:1px 3px 1px 0;font-family:"Fira Code",monospace}
.deptpill{display:inline-flex;align-items:center;gap:7px;font-size:12px;border:1px solid;border-radius:99px;padding:3px 11px;white-space:nowrap}
.domainchip{font-family:"Fira Code",monospace;font-size:11px;color:#22D3EE;border:1px solid #164E63;background:rgba(34,211,238,.08);border-radius:7px;padding:2px 8px;margin-left:8px;white-space:nowrap}
.nextrun{color:#22D3EE;font-family:"Fira Code",monospace;white-space:nowrap}
.bar{height:6px;background:#16233A;border-radius:99px;overflow:hidden;min-width:72px;margin-top:8px}
.bar i{display:block;height:100%;border-radius:99px;transition:width .3s ease}
.btn{font:inherit;font-size:12px;font-weight:600;border:1px solid var(--border);background:var(--surface-2);color:var(--text);border-radius:8px;padding:6px 12px;cursor:pointer;white-space:nowrap}
.btn:hover{border-color:var(--accent);background:var(--accent-soft)}
.btn.primary{background:var(--accent);border-color:var(--accent);color:var(--accent-ink)}
.btn:disabled{opacity:.45;cursor:not-allowed}
.ctl-start{background:rgba(52,211,153,.12);color:#34D399;border-color:rgba(52,211,153,.45);font-family:"Fira Code",monospace;padding:7px 12px}
.ctl-stop{background:rgba(248,113,113,.12);color:#F87171;border-color:rgba(248,113,113,.45);font-family:"Fira Code",monospace;padding:7px 12px}
.ctl-run{background:#16233A;color:#CBD5E1;border-color:#24344D;font-family:"Fira Code",monospace;padding:7px 12px}
.ctl-icon{background:#16233A;border-color:#24344D;width:38px;height:34px;display:inline-flex;align-items:center;justify-content:center;color:#94A3B8;padding:0}
.top .btn{background:transparent;border-color:#2E3B57;color:var(--topbar-text)}
.ctlrow{display:flex;gap:6px;flex-wrap:nowrap;align-items:center}
.dot{display:inline-block;width:9px;height:9px;border-radius:99px;margin-right:5px;flex:none}
.dot.ok{background:var(--accent-bright);box-shadow:0 0 0 3px var(--accent-soft)}
.dot.bad{background:#EF4444;box-shadow:0 0 0 3px var(--red-bg)}
.legendpills{display:flex;gap:10px;padding:12px 22px 0}
.legendpills span{font-family:"Fira Code",monospace;font-size:12px;border-radius:8px;padding:5px 12px;border:1px solid}
.legendpills .lg-live{color:#34D399;border-color:rgba(52,211,153,.5);background:rgba(52,211,153,.1)}
.legendpills .lg-paused{color:#F59E0B;border-color:rgba(245,158,11,.5);background:rgba(245,158,11,.1)}
.hub{display:flex;flex-direction:column;align-items:center;margin:16px 22px 22px;border:1px solid #16233A;border-radius:16px;background-color:#050B16;background-image:radial-gradient(var(--grid) 1px,transparent 1.4px);background-size:18px 18px;padding:10px 6px}
.hub svg{width:100%;max-width:520px;height:auto}
.hub .node{cursor:pointer;transform-box:fill-box;transform-origin:center;animation:hubDrift 5s ease-in-out infinite alternate}
.hub .dept{cursor:pointer;transform-box:fill-box;transform-origin:center;animation:hubPulse 4s ease-in-out infinite}
.hub .ring{transform-box:fill-box;transform-origin:center;animation:hubRing 4s ease-in-out infinite}
.hub .deptlabel{font-family:Inter,sans-serif;font-size:12.5px;font-weight:700;letter-spacing:1.6px;fill:var(--text)}
.hub .deptcount{font-family:"Fira Code",monospace;font-size:10.5px;fill:var(--muted)}
.hub .hit{fill:transparent;cursor:pointer}
.hub .node.dim,.hub .hit.dim{opacity:.07;pointer-events:none}
.hub .dept.dim,.hub .deptlabel.dim,.hub .deptcount.dim{opacity:.18}
@keyframes hubDrift{from{transform:translate(0,0) scale(1)}to{transform:translate(var(--dx,3px),var(--dy,-3px)) scale(1.14)}}
@keyframes hubPulse{0%,100%{transform:scale(1)}50%{transform:scale(1.16)}}
@keyframes hubRing{0%,100%{transform:scale(1);opacity:.35}50%{transform:scale(1.16);opacity:.6}}
.chartwell{margin:6px 0 0;border:1px solid #16233A;border-radius:16px;background:#060E18;padding:14px 10px 4px}
.chart{width:100%;height:auto;display:block}
.chart .barcol{fill:var(--accent);cursor:pointer}
.chart .vallab{font-family:"Fira Code",monospace;font-size:12.5px;font-weight:700;fill:var(--text)}
.chart .datelab{font-family:"Fira Code",monospace;font-size:10.5px;fill:var(--muted)}
.donutwrap{display:flex;flex-direction:column;gap:14px;align-items:center}
.donutseg{cursor:pointer}
.donutseg.dim{opacity:.15}
.donuttrack{stroke:var(--surface-3)}
.donutnum{font-family:"Fira Code",monospace;font-size:26px;font-weight:700;fill:var(--text)}
.donutlab{font-size:11px;fill:var(--muted)}
.dlegend{width:100%;display:flex;flex-direction:column;gap:12px}
.dlegend .drow{cursor:pointer}
.dlegend .drow.dim{opacity:.35}
.dlegend .dtop{display:flex;justify-content:space-between;align-items:center;font-size:13.5px}
.dlegend .dtop .num{color:var(--muted);font-size:12.5px}
#donutReset{display:none;font-family:"Fira Code",monospace;color:#22D3EE;background:none;border:none;font-size:13px;cursor:pointer}
#donutReset.show{display:inline-flex}
.countpill{font-family:"Fira Code",monospace;color:#22D3EE;border:1px solid #1E3A4C;background:#0B1A29;border-radius:99px;padding:6px 14px;font-size:12.5px}
.filterbar{display:flex;gap:12px;flex-wrap:wrap;align-items:center;padding:14px 22px 6px}
.seg{display:flex;gap:6px;border:1px solid var(--border);border-radius:10px;padding:4px;background:#060E18;overflow-x:auto;max-width:100%}
.seg button{font:inherit;font-size:12px;font-weight:600;border:none;background:transparent;color:var(--muted);border-radius:8px;padding:7px 14px;cursor:pointer;white-space:nowrap}
.seg button.on{background:#1E293B;color:#fff}
.pipe{display:grid;grid-template-columns:repeat(3,1fr);gap:16px}
.pipecard{border:1px solid #1E293B;border-radius:16px;padding:20px;background:#0A1120;display:flex;flex-direction:column}
.pipecard.next{border-color:rgba(34,211,238,.45)} .pipecard.last{border-color:rgba(52,211,153,.4)} .pipecard.fail{border-color:rgba(248,113,113,.45)}
.pipecard h4{display:flex;justify-content:space-between;align-items:center;font-family:"Fira Code",monospace;font-size:12px;letter-spacing:.1em;text-transform:uppercase;margin-bottom:10px}
.pipecard.next h4{color:#22D3EE}.pipecard.last h4{color:#34D399}.pipecard.fail h4{color:#F87171}
.qpill{border:1px solid;border-radius:7px;padding:3px 10px;font-size:11px}
.postrow{border:1px solid #16233A;border-radius:12px;padding:12px 14px;margin-top:10px}
.postrow .pr-top{display:flex;justify-content:space-between;font-family:"Fira Code",monospace;font-size:12px}
.postrow .pr-top .d,.postrow .pr-top .ok{color:#34D399}
.pipecard .inspectrow{margin-top:auto;padding-top:14px;display:flex;justify-content:flex-end}
.inspectlink{background:none;border:none;font-family:"Fira Code",monospace;font-size:13px;color:#22D3EE;cursor:pointer;min-height:44px;padding:10px 2px}
.inspectlink:hover{text-decoration:underline}
.cards{display:grid;grid-template-columns:repeat(auto-fill,minmax(260px,1fr));gap:16px;padding:16px 22px 22px}
.card{border:1px solid #1E293B;border-radius:16px;padding:20px;cursor:pointer;background:#0B1424;display:flex;flex-direction:column}
.card:hover{border-color:var(--accent)}
.card h3{font-size:18px;font-weight:700;margin-bottom:4px;display:flex;align-items:center;justify-content:space-between;gap:8px;flex-wrap:wrap}
.card .url{color:#22D3EE;font-weight:600;font-size:12.5px;word-break:break-all}
.card .desc{color:var(--muted);font-size:13.5px;line-height:1.5;margin-top:10px}
.card .divider{border-top:1px solid #16233A;margin:16px 0 12px}
.card .inspectrow{display:flex;justify-content:space-between;align-items:center;gap:8px;flex-wrap:wrap}
.kql{position:relative;flex:0 1 420px;display:flex;align-items:center;gap:8px;background:#060E18;border:1px solid #24344D;border-radius:11px;padding:6px 10px}
.kql span{font-family:"Fira Code",monospace;font-size:11px;color:#22D3EE;font-weight:700;border:1px solid #164E63;border-radius:7px;padding:3px 8px;background:rgba(34,211,238,.08)}
.kql input{flex:1;background:transparent;border:none;color:var(--topbar-text);font-family:"Fira Code",monospace;font-size:12.5px;min-width:80px}
.kql input:focus{outline:none}
.kql .kqlx{display:none;background:none;border:none;color:#94A3B8;font-size:15px;cursor:pointer;width:30px;height:30px;align-items:center;justify-content:center;border-radius:7px}
.kql.hasq .kqlx{display:inline-flex}
.clock{font-family:"Fira Code",monospace;font-size:12px;color:var(--topbar-muted);white-space:nowrap}
.emptybox{display:none;text-align:center;color:var(--muted);padding:24px 18px;font-family:"Fira Code",monospace;font-size:13px}
.emptybox.show{display:block}
#tip{position:fixed;pointer-events:none;background:#0B1220;color:#E2E8F0;border:1px solid #2E3B57;border-radius:8px;padding:8px 12px;font-size:12px;display:none;z-index:60;max-width:300px;box-shadow:var(--shadow-lg)}
#drawer{position:fixed;top:0;right:0;width:520px;max-width:100vw;height:100dvh;background:#0A1120;border-left:1px solid var(--border);box-shadow:var(--shadow-lg);z-index:55;transition:transform .22s ease;transform:translateX(105%);overflow:auto;padding:24px}
#drawer.open{transform:translateX(0)}
#drawer .dpills{display:flex;gap:10px;align-items:center}
#drawer .dpill{font-family:"Fira Code",monospace;font-size:12px;text-transform:uppercase;border:1px solid;border-radius:7px;padding:5px 13px}
#drawerClose{margin-left:auto;width:44px;height:44px;border-radius:11px;background:#0D1526;border:1px solid var(--border);color:#CBD5E1;font-size:16px;cursor:pointer}
#drawer h2{font-size:24px;font-weight:800;margin:14px 0 6px}
.rtbox{border:1px solid #1E293B;border-radius:14px;padding:18px;margin-top:20px;background:#0B1424}
.rtbox h4,.dlabel{font-family:"Fira Code",monospace;font-size:11.5px;letter-spacing:.12em;text-transform:uppercase;color:var(--muted);margin-bottom:12px}
.rtbtns{display:flex;gap:10px;flex-wrap:wrap}
.rt-start{background:rgba(52,211,153,.14);color:#34D399;border:1px solid rgba(52,211,153,.5);border-radius:10px;padding:10px 20px;font-family:"Fira Code",monospace;font-size:13.5px;cursor:pointer}
.rt-stop{background:rgba(248,113,113,.13);color:#F87171;border:1px solid rgba(248,113,113,.5);border-radius:10px;padding:10px 20px;font-family:"Fira Code",monospace;font-size:13.5px;cursor:pointer}
.rt-run{background:#22D3EE;color:#04202B;border:1px solid #22D3EE;border-radius:10px;padding:10px 20px;font-family:"Fira Code",monospace;font-size:13.5px;font-weight:600;cursor:pointer}
.rtbtns button:disabled{opacity:.45;cursor:not-allowed}
.dsec{margin-top:24px}
.descbox{border:1px solid #1E293B;border-radius:14px;padding:16px 18px;font-size:14.5px;line-height:1.55;background:#0B1424}
.schedrow{display:flex;gap:10px}
.schedrow input{flex:1;background:#060E18;border:1px solid #24344D;border-radius:10px;padding:11px 14px;color:var(--text);font-family:"Fira Code",monospace;font-size:13.5px;min-width:0}
.schedrow button{background:#0D1526;border:1px solid #334155;color:#E2E8F0;border-radius:10px;padding:11px 18px;font-size:13.5px;cursor:pointer}
.runboxes{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:18px}
.runbox{border:1px solid #1E293B;border-radius:14px;padding:16px;background:#0B1424}
.runbox .rv{font-family:"Fira Code",monospace;font-size:14px;line-height:1.45;word-break:break-word}
.runbox .rv.cy{color:#22D3EE}
.logbox{border:1px solid #1E293B;border-radius:14px;padding:16px;background:#050B16;font-family:"Fira Code",monospace;font-size:12px;line-height:1.8;overflow-x:auto;white-space:pre;color:#CBD5E1}
.loghead{display:flex;justify-content:space-between;align-items:baseline}
.loghead .src{font-family:"Fira Code",monospace;color:#34D399;font-size:12px}
#scrim,#railScrim{position:fixed;inset:0;background:rgba(2,6,23,.6);backdrop-filter:blur(2px);display:none;z-index:48}
#scrim.open{display:block;z-index:52}
#railScrim.open{display:block;z-index:44}
#toasts{position:fixed;right:16px;bottom:16px;display:flex;flex-direction:column;gap:8px;z-index:80;max-width:min(440px,92vw)}
.toast{background:#0B1220;color:#E2E8F0;border:1px solid var(--accent);border-left:4px solid var(--accent);padding:12px 16px;border-radius:8px;box-shadow:var(--shadow-lg);font-size:12.5px}
.toast.err{border-color:#EF4444;border-left-color:#EF4444}
.toast.info{border-color:#38BDF8;border-left-color:#38BDF8}
.mascot{position:fixed;left:16px;bottom:16px;background:#0B1220;color:#4ADE80;border:1px solid #2E3B57;font-family:"Fira Code",monospace;font-size:12px;padding:6px 10px;border-radius:6px;z-index:10}
.loginwrap{min-height:100dvh;display:flex;align-items:center;justify-content:center;padding:24px;background:radial-gradient(720px 420px at 50% -8%,var(--accent-soft),transparent 65%),var(--bg)}
.login{width:100%;max-width:384px;margin:0}
.login .pb{padding:32px}
.login .logo{display:inline-block;background:var(--accent);color:var(--accent-ink);font-family:"Fira Code",monospace;font-weight:700;border-radius:6px;padding:4px 9px;margin-bottom:16px}
.login h1{font-size:19px;font-weight:800}
.login label{display:block;font-size:11px;font-weight:700;text-transform:uppercase;letter-spacing:.07em;color:var(--muted);margin:20px 0 6px}
.login input{width:100%;padding:10px 12px;font-size:14px;border:1px solid var(--border);border-radius:8px;background:var(--surface-2);color:var(--text)}
.login button{width:100%;padding:10px;margin-top:16px;font-size:13.5px}
.login .err{color:var(--red-tx);background:var(--red-bg);border-radius:6px;padding:8px 12px;font-weight:600;margin-top:16px}
.foot{color:var(--faint);font-size:11.5px;text-align:center;padding:16px 8px 24px}
#hamburger{display:none}
@media(max-width:980px){
  .hide-m{display:none!important}
  .shell{grid-template-columns:1fr}
  .rail{position:fixed;left:0;top:0;bottom:0;width:min(320px,88vw);z-index:46;transform:translateX(-105%);transition:transform .22s ease;overflow:auto;min-height:100dvh}
  .rail.open{transform:none}
  #railClose{display:inline-flex;align-items:center;justify-content:center}
  #hamburger{display:inline-flex;min-width:44px;min-height:44px;align-items:center;justify-content:center;border-radius:11px;background:#0D1526;border:1px solid var(--border);color:#E2E8F0;font-size:17px}
  .kql{flex:1;height:44px}
  .grid{grid-template-columns:1fr}
  .pipe{grid-template-columns:1fr}
}
@media(max-width:620px){
  .kpis{grid-template-columns:1fr 1fr;gap:12px}
  .kpis .kpi:last-child{grid-column:span 2}
  .mascot{display:none}
}
`;

function page(res, code, body) {
  res.writeHead(code, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Robots-Tag': 'noindex, nofollow',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>fx Company Map v2</title><script>try{if(localStorage.getItem('map-theme')!=='light')document.documentElement.classList.add('dark')}catch(e){document.documentElement.classList.add('dark')}</script><style>${CSS}</style></head><body>${body}<div class="mascot" aria-hidden="true">[o_o]</div><div id="tip"></div><div id="toasts" aria-live="polite"></div></body></html>`);
}

const json = (res, code, obj) => {
  res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
};

const DEPT_COLORS = { Content: '#F97316', Products: '#38BDF8', Operations: '#22C55E', Platform: '#A78BFA' };
const color = d => DEPT_COLORS[d] || '#94A3B8';
const stale = () => { const t = Date.parse(DATA.collectedAt || ''); return !t || Date.now() - t > 48 * 3600e3; };

function hubSvg(depts) {
  const cx = 320, cy = 258, R = 188;
  let s = `<svg viewBox="-36 -18 712 552" role="img" aria-label="Job topology — every dot is a job, click it">`;
  depts.forEach((d, i) => {
    const a = (i / Math.max(depts.length, 1)) * Math.PI * 2 - Math.PI / 2;
    const cos = Math.cos(a), sin = Math.sin(a);
    const x = cx + cos * R, y = cy + sin * R * 0.78;
    const jobs = REG.filter(r => r.dept === d);
    const liveN = jobs.filter(r => r.status === 'live').length;
    s += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${color(d)}" stroke-width="1.4" opacity=".5"/>`;
    jobs.forEach((r, j) => {
      const t = jobs.length === 1 ? 0.62 : 0.36 + (j / (jobs.length - 1)) * 0.52;
      const nx = cx + (x - cx) * t + Math.sin(j * 2.4 + i) * 14;
      const ny = cy + (y - cy) * t + Math.cos(j * 2.1 + i) * 12;
      const dx = (cos * 6).toFixed(1), dy = (sin * 6).toFixed(1);
      s += `<circle class="node" data-job="${esc(r.id)}" aria-hidden="true" style="--dx:${dx}px;--dy:${dy}px;animation-delay:${(j * 0.45 + i * 0.8).toFixed(2)}s" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="${r.status === 'live' ? 8 : 6}" fill="${r.status === 'live' ? color(d) : 'var(--surface)'}" stroke="${color(d)}" stroke-width="2"></circle>`;
      s += `<circle class="hit" tabindex="0" role="button" aria-label="${esc(r.title)} — ${esc(r.status)}, inspect" data-job="${esc(r.id)}" cx="${nx.toFixed(1)}" cy="${ny.toFixed(1)}" r="13"><title>${esc(r.title)} — ${esc(r.status)}${r.lastRun ? ' · last ' + esc(r.lastRun) : ''}</title></circle>`;
    });
    s += `<circle class="dept" tabindex="0" role="button" aria-label="${esc(d)} — filter jobs" data-dept="${esc(d)}" style="animation-delay:${(i * 0.9).toFixed(2)}s" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="11" fill="${color(d)}"><title>${esc(d)} — click to filter</title></circle>`;
    const anchor = cos > 0.35 ? 'start' : cos < -0.35 ? 'end' : 'middle';
    const lx = cx + cos * (R + 30), ly = cy + sin * (R + 34) * 0.78 + (Math.abs(sin) > 0.9 ? (sin > 0 ? 14 : -4) : 0);
    s += `<text class="deptlabel" data-deptlabel="${esc(d)}" x="${lx.toFixed(1)}" y="${ly.toFixed(1)}" text-anchor="${anchor}">${esc(d.toUpperCase())}</text>`;
    s += `<text class="deptcount" data-deptcount="${esc(d)}" x="${lx.toFixed(1)}" y="${(ly + 16).toFixed(1)}" text-anchor="${anchor}">${liveN}/${jobs.length} live</text>`;
  });
  s += `<circle cx="${cx}" cy="${cy}" r="24" fill="#0B1220" stroke="#22C55E" stroke-width="1.5"/><circle class="ring" cx="${cx}" cy="${cy}" r="36" fill="none" stroke="#22C55E" stroke-width="1.2" opacity=".35"/>`;
  s += `<text x="${cx}" y="${cy + 5}" text-anchor="middle" font-size="10" font-weight="700" fill="#4ADE80" font-family="'Fira Code',monospace">CORE</text></svg>`;
  return s;
}

function barChart() {
  const rows = DATA.postsByDay || [];
  if (!rows.length) return '<p class="mut">No post data collected yet — run collect.py or supply MAP_DATA_JSON.</p>';
  const max = Math.max(...rows.map(r => r.count), 1);
  const W = 560, H = 208, top = 24, base = 172, left = 12, plotW = W - left - 12, bw = plotW / rows.length;
  const y = v => base - (v / max) * (base - top);
  const todayWib = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Jakarta' }).format(new Date());
  let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" role="img" aria-label="Published posts per day"><defs><linearGradient id="barg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#34D399"/><stop offset="1" stop-color="#059669"/></linearGradient><linearGradient id="bargToday" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#22D3EE"/><stop offset="1" stop-color="#10B981"/></linearGradient></defs>`;
  rows.forEach((r, i) => {
    const bx = left + i * bw + bw * 0.22, bwid = bw * 0.56, by = y(r.count);
    s += `<rect class="barcol" style="fill:url(#${r.date === todayWib ? 'bargToday' : 'barg'})" tabindex="0" role="button" aria-label="${esc(r.date)}: ${r.count} published" data-day="${esc(r.date)}" x="${bx.toFixed(1)}" y="${by.toFixed(1)}" width="${bwid.toFixed(1)}" height="${Math.max(base - by, 2).toFixed(1)}" rx="7"><title>${esc(r.date)}: ${r.count} published — click for jobs</title></rect>`;
    s += `<text class="vallab" x="${(left + i * bw + bw / 2).toFixed(1)}" y="${(by - 7).toFixed(1)}" text-anchor="middle">${r.count}</text>`;
    s += `<text class="datelab" ${r.date === todayWib ? 'style="fill:#22D3EE"' : ''} x="${(left + i * bw + bw / 2).toFixed(1)}" y="${base + 20}" text-anchor="middle">${r.date === todayWib ? 'Today' : esc(r.date.slice(5))}</text>`;
  });
  return s + '</svg>';
}

function donut(depts) {
  const total = REG.length || 1; let acc = 0; const R = 74, C = 2 * Math.PI * R;
  let s = `<svg class="chart" viewBox="0 0 200 200" style="width:188px;flex:none" role="img" aria-label="Jobs by department">`;
  s += `<circle class="donuttrack" cx="100" cy="100" r="${R}" fill="none" stroke-width="30"/>`;
  for (const d of depts) {
    const n = REG.filter(r => r.dept === d).length, frac = n / total;
    s += `<circle class="donutseg" tabindex="0" role="button" aria-label="${esc(d)}: ${n} jobs — filter" data-dept="${esc(d)}" cx="100" cy="100" r="${R}" fill="none" stroke="${color(d)}" stroke-width="30" stroke-dasharray="${Math.max(frac * C - 3, 1).toFixed(1)} ${C.toFixed(1)}" stroke-dashoffset="${(-acc * C).toFixed(1)}" transform="rotate(-90 100 100)"><title>${esc(d)}: ${n} jobs — click to filter</title></circle>`;
    acc += frac;
  }
  s += `<text class="donutnum" id="donutNum" x="100" y="98" text-anchor="middle">${REG.length}</text><text class="donutlab" x="100" y="118" text-anchor="middle">mapped</text></svg>`;
  return s;
}

const ap0 = reg => (reg.find(r => r.id === 'ig-reel') || {}).detail || {};
const apStock = d => (d.stockEnglish != null ? d.stockEnglish + ' stock' : '—');

async function renderMap(base) {
  const health = await liveHealth();
  const depts = [...new Set(REG.map(r => r.dept))];
  const live = REG.filter(r => r.status === 'live'), planned = REG.filter(r => r.status === 'planned');
  const products = REG.filter(r => r.dept === 'Products'), crons = REG.filter(r => r.cronId);
  const pending = queue.filter(q => q.status === 'pending').length;
  const healthy = products.filter(r => r.url && health[r.id] && health[r.id].code === 200).length;
  const kpi = (f, v, k, s, c, pill, metric) => `<button class="panel kpi${f === 'all' ? ' sel' : ''}" data-filter="${f}" aria-pressed="${f === 'all'}" style="--kpi-accent:${c || 'var(--accent)'}"><span class="krow"><span class="k">${k}</span><span class="pill2">${pill || f.toUpperCase()}</span></span><span class="vrow"><span class="v" data-kpiv="${f}">${v}</span><span class="metric" data-kpim="${f}">${metric || ''}</span></span><div class="s" data-kpis="${f}">${s}</div></button>`;
  const allOk = healthy === products.filter(r => r.url).length;

  let h = `<div class="top"><button class="btn" id="hamburger" aria-label="Open navigation" aria-expanded="false" onclick="toggleRail()">☰</button><span class="logo hide-m">fx</span><h1 class="hide-m">OPS CONTROL v2</h1><span class="pill syspill hide-m"><span class="dot ${allOk ? 'ok' : 'bad'}"></span>${allOk ? 'All Systems' : 'Degraded'} · ${healthy}/${products.filter(r => r.url).length} products 200</span>
  <label class="kql" id="kqlWrap"><span>KQL</span><input id="kql" placeholder="Filter jobs, domains, schedules (e.g. dept:Products or 24/7)..." aria-label="Filter jobs, KQL style" autocomplete="off"><button type="button" class="kqlx" id="kqlClear" aria-label="Clear KQL filter">✕</button></label>
  <span class="sp hide-m"></span><span class="clock hide-m" id="wibClock">--:--:-- WIB</span>
  <span class="pill hide-m"><span class="dot ${SECRET ? 'ok' : 'bad'}"></span>${SECRET ? 'controls armed' : 'controls locked'}</span>
  <button class="btn refreshbtn" onclick="refreshData()" aria-label="Refresh data">↻<span class="hide-m"> Refresh</span></button>
  <button class="btn hide-m" id="themeBtn" onclick="toggleTheme()" aria-label="Toggle light or dark theme">Light</button></div>`;

  h += `<div id="railScrim" onclick="toggleRail(false)"></div><div class="shell"><nav class="rail" id="rail" aria-label="Console sections">
    <div class="railbrand"><span class="logomark"><svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#04211C" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M3 12h4l2.5-6 4 12L16 12h5"/></svg></span><span><span class="bt">FX-STUDIO</span><div class="bs">OPS CONTROL // v2.0</div></span><button id="railClose" onclick="toggleRail(false)" aria-label="Close navigation">✕</button></div>
    <span class="railh">CONSOLE</span>
    <a href="#overview" class="active"><span class="navlabel">Overview</span><span class="navcount live" data-navcount="all">${REG.length}</span></a>
    <a href="#topologyPanel"><span class="navlabel">Topology</span><span class="navcount" data-navcount="topology">${REG.length}</span></a>
    <a href="#jobsPanel"><span class="navlabel">Jobs &amp; Operations</span><span class="navcount live" data-navcount="jobs">${live.length}/${REG.length}</span></a>
    <a href="#autopostPanel"><span class="navlabel">Autopost</span><span class="navcount alert">${apStock(ap0(REG))}</span></a>
    <a href="#productsPanel"><span class="navlabel">Products</span><span class="navcount" data-navcount="products">${products.length}</span></a>
    <span class="railh">GOVERNANCE</span>
    <a href="#queuePanel"><span class="navlabel">Control Queue</span><span class="navcount" data-navcount="queue">${pending}</span></a>
    <a href="#auditPanel"><span class="navlabel">Auditing</span><span class="navcount ok">OK</span></a>
    <div class="orch"><h4>Orchestrator Node <span>ap-southeast</span></h4>
      <div class="row"><span>Persistence</span><b>file</b></div>
      <div class="row"><span>Controls</span><b>${SECRET ? 'armed' : 'locked'}</b></div>
      <div class="row"><span>Pending</span><b>${pending}</b></div>
      <div class="row"><span>Snapshot</span><b>${esc((DATA.collectedAt || 'unknown').slice(5, 16).replace('T', ' '))}</b></div>
      <div class="row"><span>Data</span><b>${stale() ? 'STALE' : 'fresh'}</b></div>
      <div class="obar"><i style="width:${products.filter(r => r.url).length ? Math.round(healthy / products.filter(r => r.url).length * 100) : 0}%"></i></div>
      <div class="orow"><span>Products: ${healthy}/${products.filter(r => r.url).length} HTTP 200</span><span>WIB UTC+7</span></div>
    </div></nav><main class="wrap">`;

  h += `<section id="overview"><div class="kpis">
    ${kpi('all', REG.length, 'Jobs mapped', depts.join(', '), null, '▦', '100% indexed')}
    ${kpi('live', live.length, 'Live now', crons.length + ' crons · ' + products.filter(r => r.url).length + ' products 24/7', '#22C55E', '● ACTIVE', (REG.length ? (live.length / REG.length * 100).toFixed(1) : 0) + '% healthy')}
    ${kpi('planned', planned.length, 'Paused', planned.map(r => r.title).join(', ') || 'none', '#F59E0B', 'STANDBY', 'on-demand')}
    ${kpi('dept', depts.length, 'Departments', depts.join(' · '), '#38BDF8', depts.map(d => '<span style="color:' + color(d) + '">●</span>').join(''), depts.length + ' axes mapped')}
    ${kpi('queue', pending, 'Control queue', 'Signed queue → poller executes within 5m', '#60A5FA', 'SYNCED', pending + ' pending')}</div></section>`;

  h += `<section class="panel" id="jobsPanel"><div class="ph"><span>All Jobs &amp; Operations Control</span><span class="countpill" id="jobsCount">${REG.length} of ${REG.length} shown</span><span class="sub">Unified orchestration matrix — inline Start / Stop / Run triggers &amp; instant inspection · <span id="jobsTitle">All jobs</span></span></div>
  <div class="filterbar"><div class="seg" id="segDept">${['all', ...depts].map(f => `<button data-deptseg="${f}" class="${f === 'all' ? 'on' : ''}">${f}</button>`).join('')}</div><div class="seg" id="segStatus">${['all', 'live', 'planned'].map(f => `<button data-statusseg="${f}" class="${f === 'all' ? 'on' : ''}">${f === 'planned' ? 'PAUSED' : f.toUpperCase()}</button>`).join('')}</div><button class="btn" id="filterReset" onclick="resetFilters()">Reset filters</button></div>
  <div class="tblwrap"><table><thead><tr><th>Job &amp; Endpoint</th><th>Department</th><th>Status</th><th>Schedule</th><th>Last run &amp; result</th><th>Next run</th><th>Controls</th></tr></thead><tbody>`;

  for (const r of REG) {
    h += `<tr class="job" data-job="${esc(r.id)}" data-status="${esc(r.status)}" data-dept="${esc(r.dept)}"><td><b>${esc(r.title)}</b>${r.url ? `<a class="domainchip" href="${esc(r.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(r.url.replace('https://', ''))} ↗</a>` : ''}<div class="jobdesc">${esc(r.desc || (r.guardrails || []).join(' · ') || '')}</div></td>
    <td><span class="deptpill" style="border-color:${color(r.dept)}66;color:${color(r.dept)};background:${color(r.dept)}14"><span class="dot" style="background:${color(r.dept)};margin:0"></span>${esc(r.dept)}</span></td>
    <td><span class="badge b-${esc(r.status)}">${r.status === 'planned' ? 'PAUSED' : esc(r.status)}</span></td>
    <td class="mut mono">${esc(r.schedule || r.cadence || '')}</td>
    <td>${r.lastRun ? '<span class="num">' + esc(r.lastRun) + '</span><div class="mut small">' + esc(r.lastResult || '') + '</div>' : '<span class="mut">no run evidence</span>'}</td>
    <td class="nextrun">${esc(r.nextRun || (r.kind === 'product' ? 'continuous' : 'manual trigger'))}</td>
    <td>${r.cronId
      ? `<div class="ctlrow"><button class="btn ctl-start" ${SECRET ? '' : 'disabled'} onclick="event.stopPropagation();ctl(\'enable\',\\'${esc(r.cronId)}\\')">Start</button><button class="btn ctl-stop" ${SECRET ? '' : 'disabled'} onclick="event.stopPropagation();ctl(\'disable\',\\'${esc(r.cronId)}\\')">Stop</button><button class="btn ctl-run" ${SECRET ? '' : 'disabled'} onclick="event.stopPropagation();ctl(\'run\',\\'${esc(r.cronId)}\\')">Run</button><button class="btn ctl-icon" aria-label="Inspect ${esc(r.title)}" onclick="event.stopPropagation();openJob(\\'${esc(r.id)}\\')">⚙</button></div>`
      : `<div class="ctlrow">${r.url ? `<a class="btn ctl-run" href="${esc(r.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">Open ↗</a>` : '<span class="mut mono">standby</span>'}<button class="btn ctl-icon" aria-label="Inspect ${esc(r.title)}" onclick="event.stopPropagation();openJob(\\'${esc(r.id)}\\')">⚙</button></div>`}</td></tr>`;
  }
  h += `<tr class="emptyrow" id="jobsEmpty" style="display:none"><td colspan="7">No jobs match these filters (dept AND status AND KQL). <button class="btn" onclick="resetFilters()">Reset all filters</button></td></tr>`;
  h += `</tbody></table></div></section>`;

  h += `<div class="grid"><section class="panel" id="topologyPanel"><div class="ph"><span>Topology <span class="mut" style="font-weight:400">— every dot is a job</span></span><span class="sub">Hover any node for live telemetry or click to inspect &amp; control</span></div><div class="legendpills"><span class="lg-live">● live</span><span class="lg-paused">○ paused</span></div><div class="hub">${hubSvg(depts)}</div></section>
  <div><section class="panel" id="chartsPanel"><div class="ph"><span>Published posts / day<span class="sub mono">from post log · last ${(DATA.postsByDay || []).length} days</span></span><span class="n">${(DATA.postsByDay || []).reduce((a, r) => a + r.count, 0)}<small>${(DATA.postsByDay || []).length}-day total</small></span></div><div class="pb"><div class="chartwell">${barChart()}</div></div></section>
  <section class="panel" id="deptPanel"><div class="ph"><span>Jobs by department<span class="sub">Click any segment to filter table</span></span><span class="n"><button id="donutReset" onclick="resetFilters()">Reset filter</button></span></div><div class="pb donutwrap">${donut(depts)}<div class="dlegend">${depts.map(d => {
    const j = REG.filter(r => r.dept === d);
    const pct = REG.length ? (j.length / REG.length * 100).toFixed(1) : 0;
    return `<div class="drow" data-deptrow="${esc(d)}" tabindex="0" role="button" aria-label="Filter ${esc(d)}"><div class="dtop"><span><span class="dot" style="background:${color(d)}"></span>${esc(d)}</span><span class="num">${j.length} job${j.length === 1 ? '' : 's'} · ${pct}%</span></div><div class="bar"><i style="width:${pct}%;background:${color(d)}"></i></div></div>`;
  }).join('')}</div></div></section></div></div>`;

  const ap = (REG.find(r => r.id === 'ig-reel') || {}).detail || {};
  h += `<section class="panel" id="autopostPanel"><div class="ph"><span>Autopost Pipeline <span class="mut" style="font-weight:400">— next, last, stack, failures</span><span class="sub mono">evidence from post log + state buckets</span></span></div><div class="pb"><div class="pipe">
    <div class="pipecard next" data-pipejob="ig-reel"><h4><span>● Next scheduled post</span><span class="qpill">QUEUED</span></h4>${ap.nextPost ? `<p style="margin-top:8px"><span class="num">${esc(ap.nextPost.date)}</span> · ${esc(ap.nextPost.hook)}</p><p class="mut small mono">${esc(ap.nextPost.file)}</p>` : '<p class="mut" style="margin-top:8px">No ready asset queued in snapshot.</p>'}
    <div class="inspectrow"><button class="inspectlink" onclick="openJob(\'ig-reel\\')">Inspect job →</button></div></div>
    <div class="pipecard last" data-pipejob="ig-tips"><h4><span>● Last posted (delivered)</span><span class="mut">${(ap.lastPosted || []).length} recent</span></h4>${(ap.lastPosted || []).map(p => `<div class="postrow"><div class="pr-top"><span class="d">${esc(p.date)}</span><span class="ok">200 OK</span></div><p style="margin-top:6px">${esc(p.hook)}</p></div>`).join('') || '<p class="mut" style="margin-top:8px">None collected yet.</p>'}<div class="inspectrow"><button class="inspectlink" onclick="openJob(\'ig-tips\\')">Inspect job →</button></div></div>
    <div class="pipecard fail" data-pipejob="autopost"><h4><span>● Stack &amp; failures</span><span class="qpill">${(ap.failures || []).length} known</span></h4><p style="margin-top:8px">English reels: <b class="num">${ap.stockEnglish ?? '—'}</b> · B stock: <b class="num">${ap.stockB ?? '—'}</b> · published: <b class="num">${ap.publishedTotal ?? '—'}</b></p>
    ${(ap.failures || []).map(f => `<p class="small" style="margin-top:6px"><span class="badge b-stale">known</span> ${esc(f)}</p>`).join('')}<div class="inspectrow"><button class="inspectlink" onclick="openJob(\'autopost\\')">Inspect job →</button></div></div>
  </div><div class="emptybox" id="pipeEmpty">Autopost jobs filtered out.<button class="btn" onclick="resetFilters()">Reset filters</button></div></div></section>`;

  h += `<section class="panel" id="productsPanel"><div class="ph"><span>Products &amp; Live Microservices<span class="sub">Click any service card to inspect health metrics, guardrails, and links</span><span class="sub mono" id="productsCount" style="color:#22D3EE">${healthy} HTTP Live · ${products.length - healthy} Standby</span></span></div><div class="cards">`;
  for (const r of products) {
    const hh = health[r.id];
    const htxt = r.url ? (hh ? `<span class="chip">HTTP ${hh.code || 'unreachable'}</span><span class="chip">${hh.ms}ms</span>` : '<span class="chip">health unknown</span>') : '<span class="chip">standby</span>';
    h += `<div class="card" data-job="${esc(r.id)}" tabindex="0" role="button" aria-label="${esc(r.title)} detail"><h3><span>${esc(r.title)}</span><span class="badge b-${esc(r.status)}">${r.status === 'planned' ? 'PAUSED' : 'LIVE'}</span></h3>
    ${r.url ? `<a class="url" href="${esc(r.url)}" target="_blank" rel="noopener" onclick="event.stopPropagation()">${esc(r.url.replace('https://', ''))} ↗</a>` : '<span class="url" style="color:var(--faint)">internal — unreleased</span>'}
    <p class="desc">${esc(r.desc || (r.guardrails || []).join(' · ') || '')}</p>
    <div class="divider"></div>
    <div class="inspectrow"><span>${htxt}<span class="chip">${esc(r.cadence || '')}</span></span><button class="inspectlink" aria-label="Inspect ${esc(r.title)}" onclick="event.stopPropagation();openJob(\\'${esc(r.id)}\\')">Inspect →</button></div></div>`;
  }
  h += `</div><div class="emptybox" id="productsEmpty">No products match this filter.<button class="btn" onclick="resetFilters()">Reset filters</button></div></section>`;

  h += `<div class="grid"><section class="panel" id="queuePanel"><div class="ph">Control queue<span class="n num">${queue.length} requests · ${pending} pending</span></div><div class="tblwrap"><table><thead><tr><th>Time</th><th>Action</th><th>Cron</th><th>Status</th><th>Result</th></tr></thead><tbody>`;
  for (const q of queue.slice(0, 12)) {
    h += `<tr><td class="mut num">${esc(q.ts.slice(5, 16).replace('T', ' '))}</td><td>${esc(q.action)}${q.params && q.params.time ? ' <span class="num">' + esc(q.params.time) + '</span>' : ''}</td><td><span class="cronid">${esc(q.cronId)}</span></td><td><span class="badge b-${esc(q.status)}">${esc(q.status)}</span></td><td class="mut">${esc(q.result || '')}</td></tr>`;
  }
  if (!queue.length) h += `<tr><td colspan="5" class="mut">No control requests yet — use Start / Stop / Run above.</td></tr>`;
  h += `</tbody></table></div></section><section class="panel" id="auditPanel"><div class="ph">Audit log</div><div class="tblwrap"><table><thead><tr><th>Time</th><th>Event</th><th>Detail</th></tr></thead><tbody>`;
  for (const a of audit.slice(0, 12)) {
    h += `<tr><td class="mut num">${esc(a.ts.slice(5, 16).replace('T', ' '))}</td><td>${esc(a.event)}</td><td class="mut">${esc(a.detail)}</td></tr>`;
  }
  if (!audit.length) h += `<tr><td colspan="3" class="mut">No audit events recorded yet.</td></tr>`;
  h += `</tbody></table></div></section></div>`;

  h += `<p class="foot">Private ops console v2 · snapshot <span class="num">${esc(DATA.collectedAt || 'unknown')}</span>${stale() ? ' (STALE)' : ''} · persisted to <span class="mono">${esc(path.basename(STATE_FILE))}</span></p></main></div>
  <div id="scrim" onclick="closeDrawer()"></div><aside id="drawer" aria-label="Job detail"></aside>`;

  const clientReg = REG.map(r => ({ ...r, health: health[r.id] || null }));
  const clientQueue = queue.slice(0, 20);
  h += `<script>
  const BASE=${JSON.stringify(base)}, REG=${JSON.stringify(clientReg)}, QUEUE=${JSON.stringify(clientQueue)}, SECRET_ON=${SECRET ? 'true' : 'false'};
  const byId=Object.fromEntries(REG.map(r=>[r.id,r]));
  const reduced=matchMedia('(prefers-reduced-motion: reduce)').matches;
  const scrollToEl=el=>el&&el.scrollIntoView({behavior:reduced?'auto':'smooth',block:'start'});
  function applyTheme(t){
    document.documentElement.classList.toggle('dark',t==='dark');
    document.body.classList.toggle('dark',t==='dark');
    const b=document.getElementById('themeBtn');
    if(b){b.textContent=t==='dark'?'Light':'Dark';b.setAttribute('aria-pressed',t==='dark')}
  }
  function toggleTheme(){const t=document.body.classList.contains('dark')?'light':'dark';try{localStorage.setItem('map-theme',t)}catch(e){}applyTheme(t)}
  try{applyTheme(localStorage.getItem('map-theme')||'dark')}catch(e){applyTheme('dark')}
  function toast(m,kind){const box=document.getElementById('toasts');const t=document.createElement('div');t.className='toast'+(kind?' '+kind:'');t.textContent=m;box.appendChild(t);setTimeout(()=>t.remove(),6500)}
  async function refreshData(){
    toast('Refreshing live health + queue…','info');
    try{
      const r=await fetch(BASE+'/api/state',{credentials:'include'});
      if(!r.ok)throw new Error('HTTP '+r.status);
      location.reload();
    }catch(e){location.reload()}
  }
  function toggleRail(force){const r=document.getElementById('rail');const open=typeof force==='boolean'?force:!r.classList.contains('open');r.classList.toggle('open',open);const sc=document.getElementById('railScrim');if(sc)sc.classList.toggle('open',open);document.getElementById('hamburger').setAttribute('aria-expanded',open)}
  document.querySelectorAll('.rail a').forEach(a=>a.addEventListener('click',()=>{document.querySelectorAll('.rail a').forEach(x=>x.classList.toggle('active',x===a));toggleRail(false)}));
  const escS=s=>String(s==null?'':s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
  const F={dept:'all',status:'all',kql:''};
  function kqlMatch(r,q){
    if(!q)return true;
    return q.split(/\\s+/).filter(Boolean).every(tok=>{
      const m=tok.match(/^(dept|status|schedule|kind):(.+)$/);
      if(m){let v=m[2];if(m[1]==='status'&&v==='paused')v='planned';
        const field=m[1]==='schedule'?((r.schedule||'')+' '+(r.cadence||'')):r[m[1]]||'';
        return field.toLowerCase().includes(v)}
      return ((r.title||'')+' '+(r.desc||'')+' '+(r.dept||'')+' '+(r.status==='planned'?'paused':r.status||'')+' '+(r.cronId||'')+' '+(r.url||'')+' '+(r.schedule||'')+' '+(r.cadence||'')+' '+(r.kind||'')+' '+(r.guardrails||[]).join(' ')).toLowerCase().includes(tok);
    });
  }
  function applyFilters(opts){
    opts=opts||{};
    const matched=REG.filter(r=>(F.dept==='all'||r.dept===F.dept)&&(F.status==='all'||r.status===F.status)&&kqlMatch(r,F.kql));
    const ids=new Set(matched.map(r=>r.id));const n=matched.length;
    const active=F.dept!=='all'||F.status!=='all'||!!F.kql;
    document.querySelectorAll('#jobsPanel tr.job').forEach(tr=>{tr.style.display=ids.has(tr.dataset.job)?'':'none'});
    let pn=0;document.querySelectorAll('#productsPanel .card').forEach(c=>{const show=ids.has(c.dataset.job);c.style.display=show?'':'none';if(show)pn++});
    const pe=document.getElementById('productsEmpty');if(pe)pe.classList.toggle('show',pn===0);
    const pc=document.getElementById('productsCount');
    if(pc){const prods=matched.filter(r=>r.dept==='Products');const ok=prods.filter(r=>r.health&&r.health.code===200).length;
      pc.textContent=active?(pn+' shown · '+ok+' HTTP Live'):(ok+' HTTP Live · '+(prods.length-ok)+' Standby')}
    document.querySelectorAll('.hub .node,.hub .hit').forEach(el=>el.classList.toggle('dim',!ids.has(el.dataset.job)));
    const deptN={};matched.forEach(r=>deptN[r.dept]=(deptN[r.dept]||0)+1);
    document.querySelectorAll('.hub .dept').forEach(el=>el.classList.toggle('dim',!deptN[el.dataset.dept]));
    document.querySelectorAll('[data-deptlabel]').forEach(el=>el.classList.toggle('dim',!deptN[el.dataset.deptlabel]));
    document.querySelectorAll('[data-deptcount]').forEach(el=>{const d=el.dataset.deptcount;el.classList.toggle('dim',!deptN[d]);
      const liveN=matched.filter(r=>r.dept===d&&r.status==='live').length;
      el.textContent=active?(liveN+'/'+(deptN[d]||0)+' shown'):(REG.filter(r=>r.dept===d&&r.status==='live').length+'/'+REG.filter(r=>r.dept===d).length+' live')});
    const dn=document.getElementById('donutNum');if(dn)dn.textContent=n;
    document.querySelectorAll('.donutseg').forEach(el=>el.classList.toggle('dim',!deptN[el.dataset.dept]));
    document.querySelectorAll('[data-deptrow]').forEach(el=>{const d=el.dataset.deptrow;const c=deptN[d]||0;
      el.classList.toggle('dim',c===0);
      const num=el.querySelector('.dtop .num');const pct=n?(c/n*100).toFixed(1):'0.0';
      if(num)num.textContent=c+' job'+(c===1?'':'s')+' · '+pct+'%';
      const bar=el.querySelector('.bar i');if(bar)bar.style.width=pct+'%'});
    const liveN=matched.filter(r=>r.status==='live').length,pausedN=matched.filter(r=>r.status==='planned').length;
    const deptSet=[...new Set(matched.map(r=>r.dept))];
    const setK=(f,v,m,sub)=>{const ve=document.querySelector('[data-kpiv="'+f+'"]');if(ve)ve.textContent=v;
      const me=document.querySelector('[data-kpim="'+f+'"]');if(me&&m!=null)me.textContent=m;
      const se=document.querySelector('[data-kpis="'+f+'"]');if(se&&sub!=null)se.textContent=sub};
    setK('all',n,active?('of '+REG.length+' total'):'100% indexed',deptSet.join(', ')||'no departments match');
    setK('live',liveN,(n?(liveN/n*100).toFixed(1):'0.0')+'% healthy',matched.filter(r=>r.cronId).length+' crons · '+matched.filter(r=>r.dept==='Products'&&r.url).length+' products 24/7');
    setK('planned',pausedN,'on-demand',matched.filter(r=>r.status==='planned').map(r=>r.title).join(', ')||'none');
    setK('dept',deptSet.length,deptSet.length+' axes mapped',deptSet.join(' · ')||'none');
    let pipeN=0;document.querySelectorAll('[data-pipejob]').forEach(c=>{const show=ids.has(c.dataset.pipejob);c.style.display=show?'':'none';if(show)pipeN++});
    const pie=document.getElementById('pipeEmpty');if(pie)pie.classList.toggle('show',pipeN===0);
    const setNav=(k,v)=>{const e=document.querySelector('[data-navcount="'+k+'"]');if(e)e.textContent=v};
    setNav('all',n);setNav('topology',n);setNav('jobs',liveN+'/'+n);setNav('products',pn);
    const parts=[];
    if(F.dept!=='all')parts.push(F.dept);
    if(F.status!=='all')parts.push(F.status==='planned'?'PAUSED':F.status);
    if(F.kql)parts.push('KQL: '+F.kql);
    document.getElementById('jobsTitle').textContent=parts.length?parts.join(' + ')+' jobs':'All jobs';
    document.getElementById('jobsCount').textContent=n+' of '+REG.length+' shown';
    document.getElementById('jobsEmpty').style.display=n?'none':'';
    document.querySelectorAll('[data-deptseg]').forEach(b=>b.classList.toggle('on',b.dataset.deptseg===F.dept));
    document.querySelectorAll('[data-statusseg]').forEach(b=>b.classList.toggle('on',b.dataset.statusseg===F.status));
    document.querySelectorAll('.kpi').forEach(k=>{
      const f=k.dataset.filter;
      const on=(f==='all'&&!active)||(f==='live'&&F.status==='live'&&F.dept==='all')||(f==='planned'&&F.status==='planned'&&F.dept==='all')||(f==='dept'&&F.dept!=='all');
      k.classList.toggle('sel',on);k.setAttribute('aria-pressed',on);
    });
    const dr=document.getElementById('donutReset');if(dr)dr.classList.toggle('show',active);
    const kw=document.getElementById('kqlWrap');if(kw)kw.classList.toggle('hasq',!!F.kql);
    if(opts.scroll)scrollToEl(document.getElementById('jobsPanel'));
    return n;
  }
  function resetFilters(){F.dept='all';F.status='all';F.kql='';const k=document.getElementById('kql');if(k)k.value='';applyFilters();toast('Filters reset — all '+REG.length+' jobs','info')}
  function setFilter(f,opts){
    opts=opts||{};
    if(f==='queue'){
      const qp=document.getElementById('queuePanel');
      scrollToEl(qp);
      if(qp){qp.classList.add('flash');setTimeout(()=>qp.classList.remove('flash'),1600)}
      toast('Control queue — pending requests execute via poller within 5m','info');
      return;
    }
    if(f==='all'){F.dept='all';F.status='all'}
    else if(f==='live'||f==='planned'){F.status=f;F.dept='all'}
    else if(f!=='dept'){F.dept=f}
    applyFilters({scroll:opts.scroll!==false});
  }
  applyFilters();
  document.querySelectorAll('.kpi').forEach(k=>k.onclick=()=>setFilter(k.dataset.filter));
  document.querySelectorAll('[data-deptseg]').forEach(b=>b.onclick=()=>{F.dept=b.dataset.deptseg;applyFilters()});
  document.querySelectorAll('[data-statusseg]').forEach(b=>b.onclick=()=>{F.status=b.dataset.statusseg;applyFilters()});
  document.querySelectorAll('[data-deptrow]').forEach(el=>el.onclick=()=>setFilter(el.dataset.deptrow));
  document.querySelectorAll('.donutseg,.dept').forEach(el=>{
    el.addEventListener('click',()=>setFilter(el.dataset.dept));
    el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();setFilter(el.dataset.dept)}});
  });
  document.querySelectorAll('.barcol').forEach(el=>{
    const go=()=>{setFilter('live');toast(el.dataset.day+': published posts — see Autopost panel for details','info')};
    el.addEventListener('click',go);
    el.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();go()}});
  });
  const tip=document.getElementById('tip');
  let lastFocus=null;
  function openJob(id){
    const r=byId[id]; if(!r)return;
    lastFocus=document.activeElement;
    const d=r.detail||{};
    const deptColor={Content:'#F97316',Products:'#22D3EE',Operations:'#34D399',Platform:'#A78BFA'}[r.dept]||'#94A3B8';
    const statusLabel=r.status==='planned'?'PAUSED':'LIVE';
    const statusColor=r.status==='planned'?'#F59E0B':'#34D399';
    let h='<div class="dpills"><span class="dpill" style="color:'+deptColor+';border-color:'+deptColor+'66;background:'+deptColor+'14">'+escS(r.dept)+'</span><span class="dpill" style="color:'+statusColor+';border-color:'+statusColor+'66;background:'+statusColor+'14">'+statusLabel+'</span><button id="drawerClose" onclick="closeDrawer()" aria-label="Close">✕</button></div>';
    h+='<h2>'+escS(r.title)+'</h2>';
    if(r.url)h+='<a class="mono" style="color:#22D3EE;font-size:13px" href="'+escS(r.url)+'" target="_blank" rel="noopener">'+escS(r.url.replace('https://',''))+' ↗</a>';
    h+='<div class="rtbox"><h4>Runtime Controls</h4><div class="rtbtns">';
    if(r.cronId){const dis=SECRET_ON?'':' disabled';
      h+='<button class="rt-start"'+dis+' onclick="ctl(\\\\'enable\\\\',\\\\''+escS(r.cronId)+'\\\\')">Start</button><button class="rt-stop"'+dis+' onclick="ctl(\\\\'disable\\\\',\\\\''+escS(r.cronId)+'\\\\')">Stop</button><button class="rt-run"'+dis+' onclick="ctl(\\\\'run\\\\',\\\\''+escS(r.cronId)+'\\\\')">Run Now</button>';
    } else {
      h+='<button class="rt-start" disabled>Start</button><button class="rt-stop" disabled>Stop</button>'+(r.url?'<a class="rt-run" style="text-decoration:none;display:inline-flex;align-items:center" href="'+escS(r.url)+'" target="_blank" rel="noopener">Open Live ↗</a>':'<button class="rt-run" disabled>Run Now</button>');
    }
    h+='</div>';
    if(r.cronId&&!SECRET_ON)h+='<p class="mut small" style="margin-top:10px">Controls locked — MAP_CONTROL_SECRET unset.</p>';
    h+='</div>';
    h+='<div class="dsec"><div class="dlabel">Service Description &amp; Guardrails</div><div class="descbox">'+escS(r.desc||(r.guardrails||[]).join(' · ')||'No description collected.')+'</div></div>';
    h+='<div class="dsec"><div class="dlabel">Schedule / Cron Expression (WIB)</div><div class="schedrow">';
    if(r.cronId){const dis=SECRET_ON?'':' disabled';
      const m=(r.schedule||'').match(/(\\d{2}:\\d{2})/);
      h+='<input type="time" id="dt-'+escS(r.cronId)+'" value="'+(m?m[1]:'')+'" aria-label="New daily time"><button'+dis+' onclick="reschedD(\\\\''+escS(r.cronId)+'\\\\')">Apply</button>';
    } else {
      h+='<input type="text" value="'+escS(r.schedule||r.cadence||'on-demand')+'" readonly aria-label="Schedule"><button disabled>Apply</button>';
    }
    h+='</div>'+(r.cronId?'<p class="mut small mono" style="margin-top:8px">'+escS(r.cronId)+' · '+escS(r.schedule||r.cadence||'')+'</p>':'')+'</div>';
    h+='<div class="runboxes"><div class="runbox"><div class="dlabel">Last Run</div><div class="rv">'+escS(r.lastRun||'no run evidence')+'</div></div><div class="runbox"><div class="dlabel">Next Run</div><div class="rv cy">'+escS(r.nextRun||(r.kind==='product'?'continuous':'manual trigger'))+'</div>'+(r.health?'<div class="mut small mono" style="margin-top:6px">HTTP '+r.health.code+' · '+r.health.ms+'ms</div>':'')+'</div></div>';
    if((r.guardrails||[]).length)h+='<div class="dsec"><div class="dlabel">Guardrails</div>'+r.guardrails.map(g=>'<span class="chip">'+escS(g)+'</span>').join('')+'</div>';
    const logs=QUEUE.filter(q=>q.cronId===r.cronId);
    h+='<div class="dsec"><div class="loghead"><div class="dlabel">Recent Execution Log</div><span class="src">queue + health</span></div><div class="logbox">';
    const lines=[];
    if(r.lastRun)lines.push('['+r.lastRun+'] INFO  '+(r.lastResult||'run recorded'));
    logs.forEach(q=>lines.push('['+q.ts.slice(0,16).replace('T',' ')+' WIB] '+q.action.toUpperCase()+'  '+q.cronId+' -> '+q.status+(q.result?' '+q.result:'')));
    if(r.health)lines.push('[live check] OK    HTTP '+r.health.code+' '+r.health.ms+'ms status='+statusLabel);
    if(!lines.length)lines.push('no run evidence collected yet');
    h+=lines.map(escS).join('\\n');
    h+='</div></div>';
    const dr=document.getElementById('drawer'); dr.innerHTML=h; dr.classList.add('open');
    document.getElementById('scrim').classList.add('open');
    const cb=document.getElementById('drawerClose'); if(cb)cb.focus();
  }
  function closeDrawer(){document.getElementById('drawer').classList.remove('open');document.getElementById('scrim').classList.remove('open');if(lastFocus&&lastFocus.focus)lastFocus.focus()}
  document.addEventListener('keydown',e=>{if(e.key==='Escape'){closeDrawer();toggleRail(false)}});
  document.querySelectorAll('[data-job]').forEach(el=>{
    el.addEventListener('click',()=>openJob(el.dataset.job));
    el.addEventListener('keydown',e=>{if((e.key==='Enter'||e.key===' ')&&el.getAttribute('role')==='button'){e.preventDefault();openJob(el.dataset.job)}});
    el.addEventListener('mousemove',e=>{
      const r=byId[el.dataset.job]; if(!r)return;
      tip.innerHTML='<b>'+escS(r.title)+'</b><br>'+escS(r.dept)+' · '+escS(r.status)+(r.lastRun?'<br>last: '+escS(r.lastRun):'')+(r.nextRun?'<br>next: '+escS(r.nextRun):'')+'<br><span style="color:#94A3B8">click for detail + controls</span>';
      tip.style.display='block';
      tip.style.left=Math.min(e.clientX+14,innerWidth-316)+'px';
      tip.style.top=Math.min(e.clientY+14,innerHeight-120)+'px';
    });
    el.addEventListener('mouseleave',()=>tip.style.display='none');
  });
  async function ctl(action,cronId,params){
    if(!confirm(action.toUpperCase()+' '+cronId+' ? Signed queue → poller / webhook executes.'))return;
    const r=await fetch(BASE+'/control',{method:'POST',credentials:'include',headers:{\'Content-Type\':\'application/json\'},body:JSON.stringify({action,cronId,params:params||{}})});
    const j=await r.json().catch(()=>({}));
    toast(r.ok?('Queued '+action+' '+cronId+' ('+j.id+')'):('Refused: '+(j.error||r.status)),r.ok?'':'err');
    if(r.ok)setTimeout(()=>location.reload(),1200);
  }
  function reschedD(cronId){const v=document.getElementById('dt-'+cronId).value;if(!v){toast('Pick a time first','err');return}ctl('reschedule',cronId,{time:v})}
  const kql=document.getElementById('kql');
  if(kql){kql.addEventListener('input',()=>{F.kql=kql.value.trim().toLowerCase();applyFilters()});
  kql.addEventListener('keydown',e=>{if(e.key==='Escape'&&kql.value){e.stopPropagation();kql.value='';F.kql='';applyFilters()}
    if(e.key==='Enter'){e.preventDefault();scrollToEl(document.getElementById('jobsPanel'))}})}
  const kqlClear=document.getElementById('kqlClear');
  if(kqlClear)kqlClear.addEventListener('click',e=>{e.preventDefault();if(kql){kql.value='';kql.focus()}F.kql='';applyFilters()});
  function tickClock(){const el=document.getElementById('wibClock');if(el)el.textContent=new Date().toLocaleTimeString('en-GB',{timeZone:'Asia/Jakarta',hour12:false})+' WIB'}
  tickClock();setInterval(tickClock,1000);
  </script>`;
  return h;
}

function readBody(req, cb) {
  let b = '';
  req.on('data', d => { b += d; if (b.length > 8192) req.destroy(); });
  req.on('end', () => { try { cb(JSON.parse(b || '{}')); } catch { cb(null); } });
}

function handleMap(req, res, base) {
  const url = req.url.split('?')[0];
  const route = base && url.startsWith(base) ? (url.slice(base.length) || '/') : url;

  if (route === '/health') {
    return json(res, 200, {
      ok: true,
      authConfigured: !!PASS,
      controlConfigured: !!SECRET,
      pending: queue.filter(q => q.status === 'pending').length,
      jobs: REG.length,
      crons: REG.filter(r => r.cronId).length,
      collectedAt: DATA.collectedAt || null
    });
  }

  if (req.method === 'POST' && route === '/login') {
    const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
    if (rateLimited(ip)) {
      return page(res, 429, '<div class="loginwrap"><div class="login panel"><div class="pb"><span class="logo">fx</span><h1>Too many attempts</h1><p class="mut" style="margin-top:8px">Wait a minute, then try again.</p></div></div></div>');
    }
    let b = '';
    req.on('data', d => { b += d; if (b.length > 4096) req.destroy(); });
    req.on('end', () => {
      const p = new URLSearchParams(b).get('password') || '';
      if (PASS && safeEq(p, PASS)) {
        logAudit('login', ip);
        const cookieFlags = isHttpsReq(req)
          ? 'HttpOnly; Secure; SameSite=Lax; Path=/; Max-Age=86400'
          : 'HttpOnly; SameSite=Lax; Path=/; Max-Age=86400';
        res.writeHead(302, {
          Location: (base || '') + '/',
          'Set-Cookie': `mapauth=${token()}; ${cookieFlags}`,
          'Cache-Control': 'no-store'
        });
        res.end();
      } else {
        logAudit('login-failed', ip);
        page(res, 401, `<div class="loginwrap"><div class="login panel"><div class="pb"><span class="logo">fx</span><h1>fx Company Map v2</h1><p class="err">Wrong password</p><p style="margin-top:16px"><a href="${base || ''}/">Back to sign in</a></p></div></div></div>`);
      }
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
      savePersistedState();
      logAudit('ack', `${q.action} ${q.cronId} -> ${q.status}`);
      json(res, 200, { ok: true });
    });
  }

  if (!PASS) {
    return page(res, 503, '<div class="loginwrap"><div class="login panel"><div class="pb"><span class="logo">fx</span><h1>Auth not configured</h1><p class="mut" style="margin-top:8px">Set MAP_PASSWORD env.</p></div></div></div>');
  }

  if (!authed(req)) {
    return page(res, 200, `<div class="loginwrap"><div class="login panel"><div class="pb"><span class="logo">fx</span><h1>fx Company Map v2</h1><p class="mut" style="margin-top:4px">Private operations console (isolated test build)</p><form method="POST" action="${base || ''}/login"><label for="pw">Password</label><input id="pw" type="password" name="password" placeholder="Password" autocomplete="current-password" autofocus><button class="btn primary">Enter console</button></form></div></div></div>`);
  }

  if (req.method === 'GET' && route === '/api/state') {
    return liveHealth().then(health => json(res, 200, {
      ok: true,
      collectedAt: DATA.collectedAt || null,
      pendingCount: queue.filter(q => q.status === 'pending').length,
      queue: queue.slice(0, 20),
      audit: audit.slice(0, 20),
      health
    }));
  }

  if (req.method === 'POST' && route === '/control') {
    if (!SECRET) return json(res, 503, { error: 'MAP_CONTROL_SECRET unset — controls locked' });
    return readBody(req, async j => {
      if (!j || !['enable', 'disable', 'run', 'reschedule'].includes(j.action)) {
        return json(res, 400, { error: 'bad action' });
      }
      if (!cronAllow().has(j.cronId)) {
        return json(res, 400, { error: 'cron not in registry allowlist' });
      }
      const params = {};
      if (j.action === 'reschedule') {
        if (!/^([01]\\d|2[0-3]):[0-5]\\d$/.test((j.params || {}).time || '')) {
          return json(res, 400, { error: 'bad time HH:MM' });
        }
        params.time = j.params.time;
      }
      const r = {
        id: crypto.randomBytes(6).toString('hex'),
        ts: new Date().toISOString(),
        action: j.action,
        cronId: j.cronId,
        params,
        status: 'pending',
        result: ''
      };
      r.sig = sign(r);
      queue.unshift(r);
      if (queue.length > 100) queue.pop();
      savePersistedState();
      logAudit('control-queued', `${r.action} ${r.cronId}${params.time ? ' ' + params.time : ''}`);

      if (CONTROL_WEBHOOK) {
        const wh = await forwardControlWebhook(r);
        if (wh && wh.ok) {
          r.result = `webhook ${wh.status}`;
          savePersistedState();
        } else if (wh) {
          r.result = `webhook err: ${wh.error || wh.status}`;
          savePersistedState();
        }
      }
      json(res, 202, { ok: true, id: r.id });
    });
  }

  renderMap(base)
    .then(h => page(res, 200, h))
    .catch(() => page(res, 500, '<div class="loginwrap"><div class="login panel"><div class="pb"><span class="logo">fx</span><h1>Render error</h1><p class="mut" style="margin-top:8px">Check server logs.</p></div></div></div>'));
}

module.exports = { handleMap };

