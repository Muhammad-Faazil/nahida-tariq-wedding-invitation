const http = require('http');
const fs = require('fs');
const path = require('path');
const { loadEnv } = require('./lib/env');

loadEnv();

const { handleApi, MIME_MAP } = require('./lib/router');

const ROOT = process.cwd();
const PORT = parseInt(process.env.PORT || '3000', 10);

const STATIC_MIME = {
  ...MIME_MAP,
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.ico': 'image/x-icon'
};

function serveStatic(req, res, pathname) {
  let rel = pathname === '/' ? '/index.html' : pathname;
  if (rel === '/admin') rel = '/admin.html';
  let decoded;
  try {
    decoded = decodeURIComponent(rel);
  } catch {
    res.writeHead(400);
    return res.end('Bad Request');
  }

  const safePath = path.normalize(path.join(ROOT, decoded));
  if (!safePath.startsWith(ROOT)) {
    res.writeHead(403);
    return res.end('Forbidden');
  }

  // Block direct access to server/env/data/test files
  const base = path.basename(safePath);
  const relFromRoot = path.relative(ROOT, safePath).replace(/\\/g, '/');
  if (
    base.startsWith('.env') ||
    relFromRoot.startsWith('.local-data') ||
    relFromRoot.startsWith('lib/') ||
    relFromRoot.startsWith('api/') ||
    relFromRoot.startsWith('tests/') ||
    base === 'dev-server.js' ||
    base === 'server.js' ||
    base === 'package.json' ||
    base === 'package-lock.json'
  ) {
    res.writeHead(404);
    return res.end('Not Found');
  }

  if (!fs.existsSync(safePath) || fs.statSync(safePath).isDirectory()) {
    res.writeHead(404);
    return res.end('Not Found');
  }

  const stat = fs.statSync(safePath);
  const ext = path.extname(safePath).toLowerCase();
  const contentType = STATIC_MIME[ext] || 'application/octet-stream';
  const total = stat.size;
  const range = req.headers.range;

  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range);
    if (!match) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    const start = match[1] ? parseInt(match[1], 10) : 0;
    const end = match[2] ? Math.min(total - 1, parseInt(match[2], 10)) : total - 1;
    if (start > end || start >= total) {
      res.writeHead(416, { 'Content-Range': `bytes */${total}` });
      return res.end();
    }
    res.writeHead(206, {
      'Content-Range': `bytes ${start}-${end}/${total}`,
      'Accept-Ranges': 'bytes',
      'Content-Length': end - start + 1,
      'Content-Type': contentType
    });
    return fs.createReadStream(safePath, { start, end }).pipe(res);
  }

  res.writeHead(200, {
    'Content-Length': total,
    'Content-Type': contentType,
    'Accept-Ranges': 'bytes',
    'Cache-Control': ext === '.html' || ext === '.js' ? 'no-cache' : 'public, max-age=3600'
  });
  return fs.createReadStream(safePath).pipe(res);
}

const server = http.createServer((req, res) => {
  const urlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  if (urlObj.pathname.startsWith('/api/')) {
    return handleApi(req, res);
  }
  return serveStatic(req, res, urlObj.pathname);
});

server.listen(PORT, '0.0.0.0', () => {
  console.log(`Invitation server running at http://localhost:${PORT}`);
});
