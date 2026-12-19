// Serve app chính (dist/) và cổng Super Admin (dist/admin/) trên cùng origin:
// /admin → dist/admin/index.html, còn lại → dist/. Dùng cho Playwright CI.
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, normalize } from 'node:path';

const ROOT = join(process.cwd(), 'dist');
const ADMIN_ROOT = join(ROOT, 'admin');
const PORT = Number(process.env.PORT || 4173);

const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.map': 'application/json; charset=utf-8',
};

async function sendFile(res, filePath, status = 200) {
  const data = await readFile(filePath);
  const ext = filePath.slice(filePath.lastIndexOf('.'));
  res.writeHead(status, { 'Content-Type': TYPES[ext] || 'application/octet-stream' });
  res.end(data);
}

const server = createServer(async (req, res) => {
  try {
    const url = new URL(req.url ?? '/', `http://${req.headers.host ?? 'localhost'}`);
    let pathname = decodeURIComponent(url.pathname);
    if (pathname.endsWith('/')) pathname += 'index.html';

    // Cổng Super Admin: /admin/* → dist/admin/*
    if (pathname === '/admin' || pathname.startsWith('/admin/')) {
      let adminPath = normalize(pathname.replace(/^\/admin\/?/, ''));
      if (!adminPath || adminPath === '.') adminPath = 'index.html';
      const adminFile = join(ADMIN_ROOT, adminPath);
      if (!adminFile.startsWith(ADMIN_ROOT)) { res.writeHead(403).end('Forbidden'); return; }
      try {
        const s = await stat(adminFile);
        if (s.isFile()) return void (await sendFile(res, adminFile));
      } catch { /* rơi vào fallback index.html bên dưới */ }
      return void (await sendFile(res, join(ADMIN_ROOT, 'index.html')));
    }

    // App chính
    const filePath = join(ROOT, normalize(pathname));
    if (!filePath.startsWith(ROOT)) { res.writeHead(403).end('Forbidden'); return; }
    try {
      const s = await stat(filePath);
      if (s.isFile()) return void (await sendFile(res, filePath));
    } catch { /* không có file → index.html */ }
    return void (await sendFile(res, join(ROOT, 'index.html')));
  } catch (err) {
    res.writeHead(500).end(String(err));
  }
});

server.listen(PORT, '127.0.0.1', () => {
  console.log(`E2E serve: app chính + cổng Super Admin tại http://127.0.0.1:${PORT} (/admin)`);
});
