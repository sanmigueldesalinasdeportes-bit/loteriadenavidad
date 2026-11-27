// Servidor local para probar sin Netlify: node dev/servidor.mjs
import http from 'node:http'; import fs from 'node:fs'; import path from 'node:path';
const fns = {
  '/api/auth/': (await import('../netlify/functions/auth.mjs')).default,
  '/api/decimos': (await import('../netlify/functions/decimos.mjs')).default,
  '/api/resultados': (await import('../netlify/functions/resultados.mjs')).default,
  '/api/admin/': (await import('../netlify/functions/admin.mjs')).default,
};
const tipos = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.webmanifest': 'application/json' };
http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://localhost');
  const clave = Object.keys(fns).find((k) => url.pathname.startsWith(k));
  if (clave) {
    const cuerpo = await new Promise((ok) => { let d = ''; req.on('data', (c) => (d += c)); req.on('end', () => ok(d)); });
    const r = await fns[clave](new Request(url, { method: req.method, headers: req.headers, body: ['GET', 'HEAD'].includes(req.method) ? undefined : cuerpo }));
    res.writeHead(r.status, Object.fromEntries(r.headers)); res.end(await r.text()); return;
  }
  let p = path.join('public', url.pathname);
  if (!fs.existsSync(p) || fs.statSync(p).isDirectory()) p = 'public/index.html';
  res.writeHead(200, { 'content-type': tipos[path.extname(p)] || 'application/octet-stream' }); res.end(fs.readFileSync(p));
}).listen(8888, () => console.log('http://localhost:8888'));
