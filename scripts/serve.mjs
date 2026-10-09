/**
 * Minimal static server for previewing `dist/` locally.
 *
 * Mirrors the production host's behaviour closely enough to be useful:
 * extensionless URLs resolve to their `.html` file and unknown paths return
 * the rendered 404 page.
 *
 *   npm run dev     build, then serve
 *   npm run serve   serve whatever is already in dist/
 */

import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const distDir = path.join(root, 'dist');
const port = Number(process.env.PORT ?? 4173);

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.xml': 'application/xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json',
};

/** Resolve a request path to a file inside dist/, or null. */
async function resolveFile(urlPath) {
  const clean = decodeURIComponent(urlPath.split('?')[0]);

  // Reject traversal attempts before touching the filesystem.
  const target = path.normalize(path.join(distDir, clean));
  if (!target.startsWith(distDir)) return null;

  const candidates =
    clean === '/' || clean.endsWith('/')
      ? [path.join(target, 'index.html')]
      : [target, `${target}.html`, path.join(target, 'index.html')];

  for (const candidate of candidates) {
    try {
      const info = await stat(candidate);
      if (info.isFile()) return candidate;
    } catch {
      // Try the next candidate.
    }
  }
  return null;
}

const server = createServer(async (req, res) => {
  const file = await resolveFile(req.url ?? '/');

  if (!file) {
    const notFound = path.join(distDir, '404.html');
    try {
      const body = await readFile(notFound);
      res.writeHead(404, { 'Content-Type': MIME['.html'] });
      res.end(body);
    } catch {
      res.writeHead(404, { 'Content-Type': MIME['.txt'] });
      res.end('404 Not Found');
    }
    return;
  }

  try {
    const body = await readFile(file);
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(file)] ?? 'application/octet-stream',
      'Cache-Control': 'no-cache',
    });
    res.end(body);
  } catch (error) {
    res.writeHead(500, { 'Content-Type': MIME['.txt'] });
    res.end(`500 ${error.message}`);
  }
});

server.listen(port, () => {
  console.log(`[serve] http://localhost:${port}`);
});
