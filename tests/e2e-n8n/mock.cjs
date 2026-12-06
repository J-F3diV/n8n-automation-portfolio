// Local test double: chat webhook receiver + endpoint that never answers quickly.
const http = require('node:http');
const received = [];
let failHook = false;
const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => (body += c));
  req.on('end', () => {
    if (req.url === '/hook' && req.method === 'POST') {
      if (failHook) { res.writeHead(500); return res.end('{"error":"mock failure"}'); }
      try { received.push(JSON.parse(body)); } catch { received.push({ raw: body }); }
      res.writeHead(200, { 'content-type': 'application/json' });
      return res.end('{"ok":true}');
    }
    if (req.url === '/hooks') { res.writeHead(200, { 'content-type': 'application/json' }); return res.end(JSON.stringify(received)); }
    if (req.url === '/reset') { received.length = 0; failHook = false; res.writeHead(200); return res.end('ok'); }
    if (req.url === '/fail-on') { failHook = true; res.writeHead(200); return res.end('ok'); }
    if (req.url === '/slow') { setTimeout(() => { res.writeHead(200); res.end('{"late":true}'); }, 15 * 60 * 1000); return; }
    res.writeHead(404); res.end();
  });
});
server.listen(Number(process.env.PORT || 8799), '127.0.0.1', () => console.log('mock listening', server.address().port));
