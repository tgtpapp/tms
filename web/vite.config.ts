import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';

/** Mã bản build: mã commit (CI có GITHUB_SHA) hoặc thời điểm build. Mỗi bản đăng khác mã → tệp và sw.js đổi, trình duyệt không dùng bản cũ. */
const BUILD_ID = (process.env.GITHUB_SHA ?? '').slice(0, 10) || Date.now().toString(36);

/** Phiên bản cho tệp nhúng trong index.html (?v=…), đóng dấu sw.js sau khi build, và meta chống cache. */
function cacheVersion(build: string): Plugin {
  return {
    name: 'tms-cache-version', apply: 'build',
    transformIndexHtml(html) {
      return html
        .replace('src="/tai-lai.js"', `src="/tai-lai.js?v=${build}"`)
        .replace('<meta charset="UTF-8" />', `<meta charset="UTF-8" />\n    <meta name="tms-build" content="${build}" />`);
    },
    writeBundle(opts) {
      const dir = opts.dir ?? 'dist';
      const file = join(dir, 'sw.js');
      if (!existsSync(file)) return;
      const src = readFileSync(file, 'utf-8');
      if (!src.includes('__BUILD_ID__')) throw new Error('sw.js thiếu chỗ đóng dấu __BUILD_ID__');
      writeFileSync(file, src.replaceAll('__BUILD_ID__', build));
    },
  };
}

/** Tệp cài app (PWA). */
function manifest(name: string): Plugin {
  const short = name.replace(/^\s*nhà\s*xe\s+/i, '').trim() || name;
  const body = JSON.stringify({
    name, short_name: short, id: '/', start_url: '/', scope: '/', display: 'standalone', lang: 'vi',
    background_color: '#13508a', theme_color: '#13508a',
    icons: [
      { src: '/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icon-maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
    share_target: { action: '/?share=1', method: 'POST', enctype: 'multipart/form-data', params: { title: 'title', text: 'text', files: [{ name: 'images', accept: ['image/*'] }] } },
  }, null, 2);
  return {
    name: 'tms-manifest',
    configureServer(s) { s.middlewares.use('/manifest.webmanifest', (_q, r) => { r.setHeader('Content-Type', 'application/manifest+json'); r.end(body); }); },
    generateBundle() { this.emitFile({ type: 'asset', fileName: 'manifest.webmanifest', source: body }); },
  };
}

/** Chính sách bảo mật nội dung (CSP) + header bảo mật. */
const AI_WORKER = 'https://ai-banner.tgtp-app.workers.dev';
function security(supabaseUrl: string, geocodeUrl: string, mapTiles: string): Plugin {
  let sb = '', geo = '', tiles = '';
  try { const u = new URL(supabaseUrl); sb = `${u.origin} ${u.origin.replace(/^http/, 'ws')}`; } catch { /* thiếu cấu hình */ }
  try { if (geocodeUrl) geo = new URL(geocodeUrl).origin; } catch { /* sai dạng */ }
  const TILE_HOSTS = ['https://basemaps.cartocdn.com', 'https://tile.openstreetmap.de'];
  try { if (mapTiles) tiles = [new URL(mapTiles.replace(/[{}]/g, '')).origin, ...TILE_HOSTS].join(' '); } catch { tiles = TILE_HOSTS.join(' '); }
  const LIVE_HOSTS = 'https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com';
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", `img-src 'self' data: blob: https://i.ytimg.com https://*.wikimedia.org ${sb} ${tiles}`.trimEnd(),
    "font-src 'self' data: https://fonts.gstatic.com", `connect-src 'self' data: blob: ${LIVE_HOSTS} ${sb} ${geo} ${AI_WORKER}`.trimEnd(), `frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com ${sb}`, "worker-src 'self'", `manifest-src 'self' ${sb}`,
    `media-src 'self' blob: ${sb}`, "object-src 'none'", "base-uri 'self'", "form-action 'self'",
  ].join('; ');
  const headers = `/*
  Content-Security-Policy: ${csp}; frame-ancestors 'none'; upgrade-insecure-requests
  X-Frame-Options: DENY
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  Permissions-Policy: camera=(self), microphone=(self), geolocation=(self), payment=(), usb=()
  Strict-Transport-Security: max-age=31536000; includeSubDomains
  Cross-Origin-Opener-Policy: same-origin
/sw.js
  Cache-Control: no-cache
/
  Cache-Control: no-cache
/index.html
  Cache-Control: no-cache, no-store, must-revalidate
/tai-lai.js
  Cache-Control: no-cache
/worklets/*
  Cache-Control: no-cache
/manifest.webmanifest
  Cache-Control: no-cache
/assets/*
  Cache-Control: public, max-age=31536000, immutable
`;
  return {
    name: 'tms-security', apply: 'build',
    transformIndexHtml: () => [{ tag: 'meta', attrs: { 'http-equiv': 'Content-Security-Policy', content: csp }, injectTo: 'head-prepend' }],
    generateBundle() { this.emitFile({ type: 'asset', fileName: '_headers', source: headers }); },
  };
}

/** Chuyển trang admin.html thành index.html cho Cloudflare Pages. */
function standaloneAdminEntry(): Plugin {
  return {
    name: 'standalone-super-admin-entry',
    apply: 'build',
    // Vite emits the HTML asset in its own post plugin; run after that emission.
    enforce: 'post',
    generateBundle(_options, bundle) {
      // Vite/Rollup có thể dùng fileName làm key hoặc key nội bộ khác; tìm theo fileName.
      const pageEntry = Object.entries(bundle).find(([, item]) =>
        item.type === 'asset' && item.fileName.endsWith('admin.html')
      );
      if (!pageEntry) {
        const htmlFiles = Object.values(bundle)
          .filter((item) => item.type === 'asset' && item.fileName.endsWith('.html'))
          .map((item) => item.fileName);
        throw new Error(`Build Super Admin thiếu admin.html. HTML được tạo: ${htmlFiles.join(', ') || '(không có)'}`);
      }
      const [bundleKey, page] = pageEntry;
      page.fileName = 'index.html';
      bundle['index.html'] = page;
      if (bundleKey !== 'index.html') delete bundle[bundleKey];
    },
  };
}

export default defineConfig(({ mode }) => {
  const isAdminBuild = process.env.TMS_BUILD_TARGET === 'super-admin';
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  return {
    define: { __APP_BUILD__: JSON.stringify(BUILD_ID) },
    // Cổng Super Admin: Cloudflare Pages serve ở root (base '/'),
    // CI E2E serve ở /admin → base '/admin/' (TMS_ADMIN_BASE).
    base: isAdminBuild ? (process.env.TMS_ADMIN_BASE || '/') : '/',
    plugins: [
      react(),
      ...(isAdminBuild ? [standaloneAdminEntry()] : [manifest(env.VITE_INSTALL_NAME || env.VITE_APP_NAME || 'TMS')]),
      security(env.VITE_SUPABASE_URL ?? '', env.VITE_GEOCODE_URL ?? '', env.VITE_MAP_TILES ?? ''),
      cacheVersion(BUILD_ID),
    ],
    build: {
      // CI E2E serve cổng Super Admin ở /admin: build riêng vào dist/admin,
      // không làm ảnh hưởng build chính (Cloudflare Pages vẫn dùng dist/index.html).
      outDir: process.env.TMS_ADMIN_OUT_DIR || 'dist',
      sourcemap: true,
      // Vite mặc định chỉ build index.html. Phải chỉ rõ admin.html cho cổng Super Admin độc lập.
      rollupOptions: {
        input: join(process.cwd(), isAdminBuild ? 'admin.html' : 'index.html'),
      },
    },
  };
});
