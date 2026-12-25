// Minimal local server for testing the UI against the real API handler.
// Not the Vercel CLI. Serves the repo's static files and routes
// POST /api/query to api/query.js with a Vercel-style req/res.
//   node scripts/local-server.js      → http://127.0.0.1:3000
// Uses .env, so requests count against the same rate limit and spend cap.

import 'dotenv/config';
import { createServer } from 'http';
import { readFile } from 'fs/promises';
import { join, dirname, extname, normalize } from 'path';
import { fileURLToPath } from 'url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const PORT = Number(process.env.PORT || 3000);
process.env.ALLOWED_ORIGINS = process.env.ALLOWED_ORIGINS || `http://127.0.0.1:${PORT},http://localhost:${PORT}`;
if (process.argv.includes('--local-db')) {
  const { setSupabase } = await import('../lib/pipeline.js');
  setSupabase(await (await import('../evals/local-db.js')).localSupabase());
}
const { default: handler } = await import('../api/query.js');

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.json': 'application/json', '.css': 'text/css', '.svg': 'image/svg+xml' };
const BLOCKED = /(^|[\\/])(\.env|\.git|node_modules)([\\/]|$)/;

createServer(async (req, res) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  if (url.pathname === '/api/query') {
    let raw = '';
    for await (const chunk of req) raw += chunk;
    try { req.body = raw ? JSON.parse(raw) : {}; } catch { res.writeHead(400).end('bad json'); return; }
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (obj) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(obj)); return res; };
    return handler(req, res);
  }
  const rel = normalize(decodeURIComponent(url.pathname === '/' ? '/index.html' : url.pathname)).replace(/^([\\/])+/, '');
  if (rel.startsWith('..') || BLOCKED.test(rel)) { res.writeHead(404).end('not found'); return; }
  try {
    const body = await readFile(join(root, rel));
    res.writeHead(200, { 'Content-Type': TYPES[extname(rel)] || 'application/octet-stream' }).end(body);
  } catch { res.writeHead(404).end('not found'); }
}).listen(PORT, '127.0.0.1', () => console.log(`Local server ready on http://127.0.0.1:${PORT}`));
