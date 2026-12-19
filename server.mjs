#!/usr/bin/env node
// Tiny local web server for Recipe Box. No dependencies — just Node.js 18+.
//
//   node server.mjs            → http://localhost:8080
//   PORT=3000 node server.mjs  → another port
//   HOST=0.0.0.0 node server.mjs → reachable from other devices on your Wi-Fi
//
// It also offers /api/fetch?url=…, which lets the app read a recipe page
// directly when you run it from this server. It fetches only the page you
// asked for and sends it straight back to your browser — nothing is stored,
// logged or sent anywhere else.
import http from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('.', import.meta.url));
const PORT = +process.env.PORT || 8080;
const HOST = process.env.HOST || '127.0.0.1';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ttf': 'font/ttf',
  '.wasm': 'application/wasm', '.gz': 'application/gzip', '.md': 'text/markdown; charset=utf-8', '.txt': 'text/plain; charset=utf-8',
};

async function proxy(req, res, target) {
  let url;
  try { url = new URL(target); } catch { res.writeHead(400).end('Bad URL'); return; }
  if (!/^https?:$/.test(url.protocol)) { res.writeHead(400).end('Only http(s) links'); return; }
  try {
    const r = await fetch(url, {
      redirect: 'follow',
      headers: {
        'user-agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
        accept: req.headers.accept || 'text/html,application/xhtml+xml,*/*',
        'accept-language': 'en-US,en;q=0.9',
      },
      signal: AbortSignal.timeout(20000),
    });
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'text/html', 'x-final-url': r.url, 'cache-control': 'no-store' });
    res.end(buf);
  } catch (e) {
    res.writeHead(502, { 'content-type': 'text/plain' }).end('Could not reach that site: ' + e.message);
  }
}

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://x');
  if (u.pathname === '/api/ping') { res.writeHead(200, { 'content-type': 'text/plain' }).end('recipe-box'); return; }
  if (u.pathname === '/api/fetch') return proxy(req, res, u.searchParams.get('url'));
  let p = normalize(decodeURIComponent(u.pathname)).replace(/^(\.\.[/\\])+/, '');
  if (p.endsWith('/')) p += 'index.html';
  const file = join(root, p);
  if (!file.startsWith(root)) { res.writeHead(403).end(); return; }
  try {
    const st = await stat(file);
    if (!st.isFile()) throw 0;
    const type = TYPES[extname(file)] || 'application/octet-stream';
    res.writeHead(200, { 'content-type': type, 'cache-control': p.endsWith('sw.js') ? 'no-cache' : 'no-cache' });
    res.end(await readFile(file));
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' }).end('Not found');
  }
}).listen(PORT, HOST, () => {
  console.log(`Recipe Box is running → http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}`);
});
