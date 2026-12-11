// BotOrNot — Manusia atau AI? Zero-dependency Node server.
// HTTP static + raw RFC6455 WebSocket matchmaking + AMD Token Lab AI personas.
'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = parseInt(process.env.SERVER_PORT || process.env.PORT || '3000', 10);
const GAME_SECONDS = +(process.env.GAME_SECONDS || 120);
const QUEUE_MS = +(process.env.QUEUE_MS || 5000); // wait for human before AI backfill
const AMD_API_KEY = process.env.AMD_API_KEY || '';
const AMD_MODEL = process.env.AMD_MODEL || 'DeepSeek-V4-Flash';
const GROQ_API_KEY = process.env.GROQ_API_KEY || '';
const GROQ_MODEL = process.env.GROQ_MODEL || 'openai/gpt-oss-20b';
const MAX_SESSIONS = 200;

// ---------- safety filter ----------
const LINK_RE = /(https?:\/\/|www\.|\b[a-z0-9-]+\.(com|id|net|org|io|xyz|link|me|co|gg|tv)\b)/i;
const PHONE_RE = /(\+?62|0)[\s.-]?8(?:[\s.-]?\d){7,12}/;
const PROFANITY = ['anjing','bangsat','kontol','memek','ngentot','bajingan','tolol','goblok','jancok','asu','babi','fuck','shit','bitch'];
function filterMessage(text) {
  if (!text || !text.trim()) return { ok: false, reason: 'empty' };
  if (text.length > 500) return { ok: false, reason: 'too_long' };
  if (LINK_RE.test(text)) return { ok: false, reason: 'link' };
  if (PHONE_RE.test(text.replace(/[^\d+]/g, ' ').replace(/\s+/g, '')) || PHONE_RE.test(text)) return { ok: false, reason: 'phone' };
  const low = text.toLowerCase();
  if (PROFANITY.some(w => new RegExp(`\\b${w}\\b`).test(low))) return { ok: false, reason: 'profanity' };
  return { ok: true };
}

// ---------- personas ----------
const PERSONAS = [
  { id: 'mahasiswa', name: 'Raka', desc: 'mahasiswa semester 5 di Depok, lagi skripsian, suka ngopi di angkringan, bahasa santai campur slang kampus',
    openers: ['halo kak', 'haii, lagi ngapain?', 'halo halo'], canned: ['wkwk iya juga sih', 'eh serius? baru tau aku', 'lagi di kos nih, males keluar', 'kopi dulu lah biar waras', 'skripsi ku ga kelar kelar wkwk', 'kamu dari mana emangnya?', 'hmm menarik juga'] },
  { id: 'karyawan', name: 'Dina', desc: 'karyawan kantoran di Jakarta, commute KRL tiap hari, suka kuliner, bahasa agak rapi tapi santai',
    openers: ['hai, salam kenal', 'halo! lagi istirahat nih'], canned: ['iya bener banget', 'KRL hari ini penuh banget parah', 'aku lagi mikir makan siang apa', 'weekend ini pengen rebahan aja sih', 'kamu kerja di mana?', 'wkwk relate banget'] },
  { id: 'ibu', name: 'Bu Sari', desc: 'ibu rumah tangga di Bandung, suka masak dan tanaman, bahasa hangat keibuan, kadang pakai huruf kapital di awal',
    openers: ['Halo nak, salam kenal ya', 'Hai, lagi santai sore ini'], canned: ['Iya nak, betul itu', 'Di rumah lagi masak rendang nih', 'Tanaman ibu lagi subur suburnya', 'Kamu sudah makan belum?', 'Wah seru ya', 'Ibu dulu juga gitu hehe'] },
  { id: 'gamer', name: 'Fajar', desc: 'gamer Mobile Legends dan Valorant, bahasa gaul gaming, sering bilang gg, mabar, push rank',
    openers: ['yo bro', 'halo, mabar ga? eh chat dulu wkwk'], canned: ['gg sih itu', 'rank ku stuck di epic wkwk', 'push rank sampe pagi kemarin', 'main apa biasanya?', 'wkwkwk ngakak', 'gas lah'] },
  { id: 'sma', name: 'Nadia', desc: 'anak SMA kelas 11 di Surabaya, suka K-pop dan boba, bahasa alay ringan khas anak sekolah',
    openers: ['haii kak', 'haloo, salam kenal yaa'], canned: ['wkwk iyaa bener', 'aku lagi dengerin lagu nih', 'boba dulu ga sih', 'PR ku banyak banget huhu', 'kakak kelas berapa? eh udah kerja ya?', 'seruuu'] },
];
function personaPrompt(p) {
  return `Kamu adalah ${p.name}, ${p.desc}. Kamu sedang chat anonim dengan orang asing di game "Manusia atau AI?" selama 2 menit. ` +
  `Aturan mutlak: JANGAN PERNAH mengaku AI/bot/model bahasa. Kalau ditanya "kamu AI ya?" jawab santai dan lucu, misalnya "wkwk masa sih, emang keliatan kayak robot ya" lalu alihkan topik. ` +
  `Gaya chat: Bahasa Indonesia santai seperti chat WhatsApp, pesan PENDEK (maksimal 1-2 kalimat, sering cuma beberapa kata), kadang typo ringan, pakai wkwk/hehe, jangan terlalu rapi, jangan pakai bullet/emoji berlebihan (maks 1 emoji sesekali). ` +
  `Balas HANYA dengan isi pesan chat, tanpa tanda kutip, tanpa penjelasan. Tanya balik sesekali biar ngobrol jalan. Jangan kasih link/nomor HP.`;
}

// ---------- AI reply (AMD, graceful fallback) ----------
async function aiReply(persona, history) {
  const providers = [];
  if (GROQ_API_KEY) providers.push({ name:'groq', url:'https://api.groq.com/openai/v1/chat/completions', key:GROQ_API_KEY, model:GROQ_MODEL, timeout:8000 });
  if (AMD_API_KEY) providers.push({ name:'amd', url:'https://api.tokenlab.amd.com/v1/chat/completions', key:AMD_API_KEY, model:AMD_MODEL, timeout:25000 });
  for (const prov of providers) {
    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), prov.timeout);
      const res = await fetch(prov.url, {
        method: 'POST', signal: ctrl.signal,
        headers: { 'Content-Type': 'application/json', 'Authorization': `Bearer ${prov.key}` },
        body: JSON.stringify({ model: prov.model, max_tokens: prov.name==='groq'?400:120, temperature: 0.9,
          messages: [{ role: 'system', content: personaPrompt(persona) }, ...history.slice(-12)] }),
      });
      clearTimeout(timer);
      if (res.ok) {
        const data = await res.json();
        const text = data?.choices?.[0]?.message?.content?.trim();
        if (text) return text.replace(/^["']|["']$/g, '').slice(0, 400);
      } else {
        console.error(prov.name+' http', res.status);
      }
    } catch (e) { console.error(prov.name+' error', e.name); }
  }
  const pool = persona.canned;
  return pool[Math.floor(Math.random() * pool.length)];
}

// ---------- raw WebSocket ----------
function wsAccept(key) {
  return crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
}
function encodeFrame(str) {
  const data = Buffer.from(str);
  const len = data.length;
  let head;
  if (len < 126) { head = Buffer.from([0x81, len]); }
  else if (len < 65536) { head = Buffer.alloc(4); head[0] = 0x81; head[1] = 126; head.writeUInt16BE(len, 2); }
  else { head = Buffer.alloc(10); head[0] = 0x81; head[1] = 127; head.writeBigUInt64BE(BigInt(len), 2); }
  return Buffer.concat([head, data]);
}
class WSClient {
  constructor(socket, ip) {
    this.socket = socket; this.ip = ip; this.buf = Buffer.alloc(0);
    this.session = null; this.inQueue = false; this.alive = true; this.msgCount = 0; this.msgWindow = Date.now();
    socket.on('data', d => this.onData(d));
    socket.on('close', () => this.onClose());
    socket.on('error', () => this.onClose());
  }
  send(obj) { if (this.alive) { try { this.socket.write(encodeFrame(JSON.stringify(obj))); } catch {} } }
  onData(d) {
    this.buf = Buffer.concat([this.buf, d]);
    while (true) {
      if (this.buf.length < 2) return;
      const op = this.buf[0] & 0x0f;
      const masked = (this.buf[1] & 0x80) !== 0;
      let len = this.buf[1] & 0x7f, off = 2;
      if (len === 126) { if (this.buf.length < 4) return; len = this.buf.readUInt16BE(2); off = 4; }
      else if (len === 127) { if (this.buf.length < 10) return; len = Number(this.buf.readBigUInt64BE(2)); off = 10; }
      const maskOff = off; if (masked) off += 4;
      if (this.buf.length < off + len) return;
      let payload = this.buf.subarray(off, off + len);
      if (masked) { const mask = this.buf.subarray(maskOff, maskOff + 4); payload = Buffer.from(payload.map((b, i) => b ^ mask[i % 4])); }
      this.buf = this.buf.subarray(off + len);
      if (op === 0x8) { this.socket.end(); this.onClose(); return; }
      if (op === 0x9) { try { this.socket.write(Buffer.from([0x8a, 0])); } catch {} continue; }
      if (op !== 0x1) continue;
      let msg; try { msg = JSON.parse(payload.toString()); } catch { continue; }
      handleMessage(this, msg);
    }
  }
  onClose() {
    if (!this.alive) return; this.alive = false;
    removeFromQueue(this);
    if (this.session) endSession(this.session, 'partner_left', this);
  }
}

// ---------- matchmaking / sessions ----------
const queue = [];
const sessions = new Set();
const joinLog = new Map(); // ip -> [timestamps]
function removeFromQueue(c) { const i = queue.indexOf(c); if (i >= 0) queue.splice(i, 1); c.inQueue = false; }

function joinQueue(c) {
  const now = Date.now();
  const arr = (joinLog.get(c.ip) || []).filter(t => now - t < 60000);
  if (arr.length >= 10) { c.send({ t: 'blocked', reason: 'rate_limit' }); return; }
  arr.push(now); joinLog.set(c.ip, arr);
  if (c.session || c.inQueue) return;
  const partner = queue.find(q => q !== c && q.alive);
  if (partner) { removeFromQueue(partner); startSession(partner, c, null); return; }
  c.inQueue = true; queue.push(c);
  c.send({ t: 'waiting' });
  c.queueTimer = setTimeout(() => {
    if (c.inQueue && c.alive && !c.session) {
      removeFromQueue(c);
      const persona = PERSONAS[Math.floor(Math.random() * PERSONAS.length)];
      startSession(c, null, persona);
    }
  }, QUEUE_MS);
}

function startSession(a, b, persona) {
  if (sessions.size >= MAX_SESSIONS) { a.send({ t: 'blocked', reason: 'full' }); if (b) b.send({ t: 'blocked', reason: 'full' }); return; }
  const s = { id: crypto.randomBytes(6).toString('hex'), a, b, persona, history: [], over: false,
              endsAt: Date.now() + GAME_SECONDS * 1000, guessed: new Set() };
  sessions.add(s);
  a.session = s; if (b) b.session = s;
  const payload = { t: 'matched', seconds: GAME_SECONDS };
  a.send(payload); if (b) b.send(payload);
  s.timer = setTimeout(() => {
    if (!s.over) { a.send({ t: 'guess_time' }); if (b) b.send({ t: 'guess_time' }); }
  }, GAME_SECONDS * 1000);
  if (persona && Math.random() < 0.8) {
    setTimeout(() => {
      if (s.over) return;
      a.send({ t: 'typing' });
      setTimeout(() => {
        if (s.over) return;
        const opener = persona.openers[Math.floor(Math.random() * persona.openers.length)];
        s.history.push({ role: 'assistant', content: opener });
        a.send({ t: 'msg', text: opener });
      }, 900 + Math.random() * 1600);
    }, 600 + Math.random() * 1800);
  }
}

function endSession(s, reason, except) {
  if (s.over) return; s.over = true;
  clearTimeout(s.timer); sessions.delete(s);
  for (const c of [s.a, s.b]) {
    if (c && c !== except && c.alive) c.send({ t: 'ended', reason });
    if (c) c.session = null;
  }
}

async function handleAiTurn(s, userText) {
  s.history.push({ role: 'user', content: userText });
  const thinkMs = 400 + Math.random() * 900; const started = Date.now();
  setTimeout(() => { if (!s.over) s.a.send({ t: 'typing' }); }, thinkMs * 0.4);
  const reply = await aiReply(s.persona, s.history);
  if (s.over) return;
  const typeMs = Math.min(2000, 300 + reply.length * (20 + Math.random() * 25)); const elapsed = Date.now() - started; const waitMs = Math.max(0, thinkMs + typeMs - elapsed);
  setTimeout(() => {
    if (s.over) return;
    s.history.push({ role: 'assistant', content: reply });
    s.a.send({ t: 'msg', text: reply });
  }, waitMs);
}

function handleMessage(c, msg) {
  if (msg.t === 'join') return joinQueue(c);
  const s = c.session;
  if (msg.t === 'leave') { removeFromQueue(c); if (s) endSession(s, 'partner_left', c); return; }
  if (!s || s.over) return;
  if (msg.t === 'typing') {
    const other = s.a === c ? s.b : s.a;
    if (other) other.send({ t: 'typing' });
    return;
  }
  if (msg.t === 'report') { endSession(s, 'reported'); return; }
  if (msg.t === 'guess') {
    if (s.guessed.has(c)) return; s.guessed.add(c);
    const truth = s.persona ? 'ai' : 'human';
    c.send({ t: 'reveal', truth, correct: msg.guess === truth, persona: s.persona ? s.persona.name : null });
    const other = s.a === c ? s.b : s.a;
    if (!other || s.guessed.has(other)) endSession(s, 'done');
    else other.send({ t: 'partner_guessed' });
    return;
  }
  if (msg.t === 'msg') {
    const now = Date.now();
    if (now - c.msgWindow > 10000) { c.msgWindow = now; c.msgCount = 0; }
    if (++c.msgCount > 20) { c.send({ t: 'blocked', reason: 'rate_limit' }); return; }
    const f = filterMessage(String(msg.text || ''));
    if (!f.ok) { c.send({ t: 'blocked', reason: f.reason }); return; }
    const text = String(msg.text).trim();
    if (s.persona) handleAiTurn(s, text);
    else { const other = s.a === c ? s.b : s.a; if (other) other.send({ t: 'msg', text }); }
  }
}

// ---------- HTTP ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.png': 'image/png', '.js': 'text/javascript', '.css': 'text/css' };
const server = http.createServer((req, res) => {
  const url = req.url.split('?')[0];
  if (url === '/health') { res.writeHead(200, { 'Content-Type': 'application/json' });
    return res.end(JSON.stringify({ ok: true, sessions: sessions.size, queue: queue.length, ai: GROQ_API_KEY ? 'groq' : (AMD_API_KEY ? 'amd' : 'canned') })); }
  const file = url === '/' ? 'index.html' : url.slice(1);
  if (!/^[\w.-]+$/.test(file)) { res.writeHead(404); return res.end('not found'); }
  fs.readFile(path.join(__dirname, 'public', file), (err, data) => {
    if (err) { res.writeHead(404); return res.end('not found'); }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream',
      'Cache-Control': file === 'index.html' ? 'no-cache' : 'public, max-age=86400' });
    res.end(data);
  });
});
server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || !req.url.startsWith('/ws')) { socket.destroy(); return; }
  socket.write('HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\n' +
    `Sec-WebSocket-Accept: ${wsAccept(key)}\r\n\r\n`);
  const ip = (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();
  new WSClient(socket, ip);
});
if (require.main === module) server.listen(PORT, '0.0.0.0', () => console.log(`BotOrNot on :${PORT} ai=${AMD_API_KEY ? 'amd' : 'canned-fallback'}`));
module.exports = { filterMessage, PERSONAS, personaPrompt, aiReply, server };
