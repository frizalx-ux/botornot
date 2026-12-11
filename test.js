// Smoke tests: filter unit + human-human pairing + AI fallback session.
// Spawns server on :3999 with fast queue/timer, no AMD key (canned fallback).
'use strict';
const { spawn } = require('child_process');
const assert = require('assert');
const { filterMessage, PERSONAS } = require('./server.js');

// unit: filter
assert.strictEqual(filterMessage('halo apa kabar').ok, true);
assert.strictEqual(filterMessage('cek https://spam.com').reason, 'link');
assert.strictEqual(filterMessage('wa aku 0812-3456-7890 ya').reason, 'phone');
assert.strictEqual(filterMessage('dasar anjing').reason, 'profanity');
assert.strictEqual(PERSONAS.length, 17);
console.log('unit filter/personas OK');

const env = { ...process.env, PORT: '3999', QUEUE_MS: '600', GAME_SECONDS: '30', AMD_API_KEY: '' };
const srv = spawn('node', ['server.js'], { cwd: __dirname, env });
const wait = ms => new Promise(r => setTimeout(r, ms));
function client() {
  return new Promise((res, rej) => {
    const ws = new WebSocket('ws://127.0.0.1:3999/ws');
    const inbox = [];
    ws.onmessage = e => inbox.push(JSON.parse(e.data));
    ws.onerror = rej;
    ws.onopen = () => res({ ws, inbox,
      send: o => ws.send(JSON.stringify(o)),
      async until(t, ms = 8000) {
        const end = Date.now() + ms;
        while (Date.now() < end) { const m = inbox.find(x => x.t === t); if (m) return m; await wait(50); }
        throw new Error(`timeout waiting ${t}, got ${JSON.stringify(inbox)}`);
      } });
  });
}
(async () => {
  await wait(600);
  const health = await (await fetch('http://127.0.0.1:3999/health')).json();
  assert.strictEqual(health.ok, true); assert.strictEqual(health.ai, 'canned');
  const home = await (await fetch('http://127.0.0.1:3999/')).text();
  assert.ok(home.includes('BOT')); console.log('http/health OK');

  // human-human pairing
  const a = await client(), b = await client();
  a.send({ t: 'join' }); await wait(100); b.send({ t: 'join' });
  await a.until('matched'); await b.until('matched');
  a.send({ t: 'msg', text: 'halo stranger' });
  const got = await b.until('msg'); assert.strictEqual(got.text, 'halo stranger');
  a.send({ t: 'msg', text: 'klik www.spam.com' });
  const blocked = await a.until('blocked'); assert.strictEqual(blocked.reason, 'link');
  a.send({ t: 'guess', guess: 'human' });
  const rev = await a.until('reveal'); assert.strictEqual(rev.truth, 'human'); assert.strictEqual(rev.correct, true);
  b.send({ t: 'guess', guess: 'ai' });
  const revB = await b.until('reveal'); assert.strictEqual(revB.correct, false);
  console.log('human-human pairing + filter + reveal OK');
  a.ws.close(); b.ws.close(); await wait(300);

  // AI fallback session (alone in queue -> persona, canned replies)
  const c = await client();
  c.send({ t: 'join' });
  await c.until('matched', 5000);
  c.send({ t: 'msg', text: 'halo, kamu siapa?' });
  const reply = await c.until('msg', 10000);
  assert.ok(reply.text.length > 0);
  c.send({ t: 'guess', guess: 'ai' });
  const revC = await c.until('reveal');
  assert.strictEqual(revC.truth, 'ai'); assert.strictEqual(revC.correct, true); assert.ok(revC.persona);
  console.log(`AI fallback session OK (persona=${revC.persona}, reply="${reply.text}")`);
  c.ws.close();
  srv.kill();
  console.log('ALL TESTS PASS');
  process.exit(0);
})().catch(e => { console.error('FAIL', e.message); srv.kill(); process.exit(1); });
