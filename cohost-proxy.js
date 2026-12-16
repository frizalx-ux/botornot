'use strict';
// Co-host proxy: llm.* / default -> FreeLLMAPI router, bot.* / map.* -> BotOrNot+Map.
// Gzip: compress compressible dashboard/static responses when the client
// accepts gzip. API/streaming paths (/v1/, SSE) are never compressed, so
// chat completions and token streaming pass through untouched.
const http = require('http');
const net = require('net');
const zlib = require('zlib');
const PORT = parseInt(process.env.SERVER_PORT || process.env.PORT || '3000', 10);
const ROUTER_PORT = parseInt(process.env.ROUTER_PORT || '3001', 10);
const BOT_PORT = parseInt(process.env.BOT_PORT || '3002', 10);
const COMPRESSIBLE = /^(text\/|application\/(javascript|json|xml|xhtml\+xml)|image\/svg\+xml)/i;
function effectiveHost(req) {
  const forwarded = (req.headers['x-cohost-host'] || '').split(':')[0].toLowerCase();
  if (forwarded === 'bot.fx-studio.web.id' || forwarded === 'map.fx-studio.web.id') return forwarded;
  return (req.headers.host || '').split(':')[0].toLowerCase();
}
function target(req) {
  const host = effectiveHost(req);
  return (host.startsWith('bot.') || host.startsWith('map.')) ? BOT_PORT : ROUTER_PORT;
}
function shouldGzip(req, ur) {
  if (req.method === 'HEAD') return false;
  if (!/\bgzip\b/i.test(req.headers['accept-encoding'] || '')) return false;
  const urlPath = (req.url || '').split('?')[0];
  if (urlPath.startsWith('/v1/')) return false;
  const type = ur.headers['content-type'] || '';
  if (type.includes('text/event-stream')) return false;
  if (!COMPRESSIBLE.test(type)) return false;
  if (ur.headers['content-encoding']) return false;
  const len = parseInt(ur.headers['content-length'] || '0', 10);
  if (len && len < 1024) return false;
  return true;
}
const server = http.createServer((req, res) => {
  const port = target(req);
  const headers = { ...req.headers, host: effectiveHost(req) };
  delete headers['x-cohost-host'];
  delete headers['accept-encoding'];
  const path = (effectiveHost(req).startsWith('map.') && req.url !== '/map' && !req.url.startsWith('/map/')) ? '/map' + (req.url === '/' ? '' : req.url) : req.url;
  const up = http.request({ host: '127.0.0.1', port, path, method: req.method, headers }, (ur) => {
    if (shouldGzip(req, ur)) {
      const out = { ...ur.headers };
      delete out['content-length'];
      out['content-encoding'] = 'gzip';
      out['vary'] = out['vary'] ? out['vary'] + ', Accept-Encoding' : 'Accept-Encoding';
      res.writeHead(ur.statusCode, out);
      const gz = zlib.createGzip({ level: 6 });
      gz.on('error', () => res.destroy());
      ur.pipe(gz).pipe(res);
    } else {
      res.writeHead(ur.statusCode, ur.headers);
      ur.pipe(res);
    }
  });
  up.on('error', () => { if (!res.headersSent) res.writeHead(502); res.end('upstream unavailable'); });
  req.pipe(up);
});
server.on('upgrade', (req, socket, head) => {
  const port = target(req);
  const up = net.connect(port, '127.0.0.1', () => {
    let raw = `${req.method} ${req.url} HTTP/${req.httpVersion}\r\n`;
    for (let i = 0; i < req.rawHeaders.length; i += 2) {
      const name = req.rawHeaders[i].toLowerCase();
      if (name === 'x-cohost-host') continue;
      raw += `${req.rawHeaders[i]}: ${name === 'host' ? effectiveHost(req) : req.rawHeaders[i + 1]}\r\n`;
    }
    raw += '\r\n';
    up.write(raw);
    if (head && head.length) up.write(head);
    up.pipe(socket); socket.pipe(up);
  });
  up.on('error', () => socket.destroy());
  socket.on('error', () => up.destroy());
});
server.listen(PORT, '0.0.0.0', () => console.log(`cohost proxy :${PORT} router=${ROUTER_PORT} bot=${BOT_PORT} gzip=on`));
