/* Minimal static + API server for the rendered-page checks: serves public/ from disk and
   routes /api/* through the built worker, exactly as the deployed site does. */
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..', 'public');
const PORT = Number(process.env.PORT || 8097);
const worker = (await import(path.join(ROOT, '_worker.js'))).default;
const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webp': 'image/webp' };

http.createServer(async (req, res) => {
  const u = new URL(req.url, 'http://127.0.0.1:' + PORT);
  if (u.pathname.startsWith('/api/')) {
    let body = '';
    for await (const c of req) body += c;
    const r = await worker.fetch(new Request('https://shadowmap-bod.pages.dev' + u.pathname + u.search, {
      method: req.method,
      headers: { 'content-type': req.headers['content-type'] || 'application/json' },
      body: req.method === 'POST' ? body : undefined,
    }), {}, { waitUntil() {} });
    const buf = Buffer.from(await r.arrayBuffer());
    res.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'application/json' });
    return res.end(buf);
  }
  let p = decodeURIComponent(u.pathname.split('?')[0]);
  let f = path.join(ROOT, p);
  if (!fs.existsSync(f) && fs.existsSync(f + '.html')) f += '.html';
  if (fs.existsSync(f) && fs.statSync(f).isDirectory()) f = path.join(f, 'index.html');
  if (!fs.existsSync(f)) { res.writeHead(404); return res.end('not found'); }
  res.writeHead(200, { 'content-type': types[path.extname(f)] || 'application/octet-stream' });
  fs.createReadStream(f).pipe(res);
}).listen(PORT, '127.0.0.1', () => console.log('local site on ' + PORT));
