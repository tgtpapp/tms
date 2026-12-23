import { defineConfig, loadEnv, type Plugin } from 'vite';
import react from '@vitejs/plugin-react';
import { readFileSync, writeFileSync, existsSync, copyFileSync } from 'node:fs';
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
      // public/sw.js được chép vào thư mục build trước bước này: đóng dấu mã bản build vào đó
      const dir = opts.dir ?? 'dist';
      const file = join(dir, 'sw.js');
      if (!existsSync(file)) return;
      const src = readFileSync(file, 'utf-8');
      if (!src.includes('__BUILD_ID__')) throw new Error('sw.js thiếu chỗ đóng dấu __BUILD_ID__');
      writeFileSync(file, src.replaceAll('__BUILD_ID__', build));
    },
  };
}

/** Cloudflare Pages chỉ phục vụ index.html ở đường dẫn gốc. Admin dùng admin.html làm source riêng,
 *  nên sau khi build phải xuất thêm index.html cùng nội dung để / mở đúng cổng Super Admin. */
function adminRootIndex(): Plugin {
  return {
    name: 'tms-admin-root-index',
    apply: 'build',
    closeBundle() {
      const dir = join(process.cwd(), 'dist-admin');
      const source = join(dir, 'admin.html');
      if (!existsSync(source)) throw new Error('Build Super Admin không tạo admin.html');
      copyFileSync(source, join(dir, 'index.html'));
    },
  };
}

/** Tệp cài app (PWA): tên app lấy từ cấu hình VITE_APP_NAME; nhận ảnh chia sẻ từ Zalo / thư viện ảnh (share_target). */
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

/** Chính sách bảo mật nội dung (CSP) + header bảo mật: chỉ chạy mã của chính app, chỉ kết nối tới máy chủ Supabase của cấu hình,
 *  không cho trang khác nhúng app (chống lừa bấm), không đoán kiểu tệp. Địa chỉ máy chủ lấy từ VITE_SUPABASE_URL (không viết cứng). */
// Worker tạo ảnh nền AI cho infographic (gọi thẳng từ trình duyệt nên phải cho phép kết nối)
const AI_WORKER = 'https://ai-banner.tgtp-app.workers.dev';
// TMS Browser Local Agent: chỉ cho phép loopback IPv4 và cổng cấu hình rõ ràng.
// Cổng trong CSP phải khớp VITE_TMS_BROWSER_AGENT_URL và cổng đã lưu trên TMS Browser.
const DEFAULT_TMS_AGENT_ORIGIN = 'http://127.0.0.1:47821';
function tmsAgentOrigin(raw: string): string {
  try {
    const u = new URL(raw || DEFAULT_TMS_AGENT_ORIGIN);
    const port = Number(u.port);
    if (
      u.protocol !== 'http:' || u.hostname !== '127.0.0.1' ||
      u.username || u.password || (u.pathname !== '/' && u.pathname !== '') ||
      u.search || u.hash || !Number.isInteger(port) || port < 1024 || port > 65535
    ) return DEFAULT_TMS_AGENT_ORIGIN;
    return u.origin;
  } catch {
    return DEFAULT_TMS_AGENT_ORIGIN;
  }
}


/** Origin máy chủ trung chuyển camera (MediaMTX / Go2RTC) khai tùy chọn qua VITE_CAMERA_GATEWAY_ORIGINS
 *  (cách nhau bởi khoảng trắng hoặc dấu phẩy). Chỉ nhận origin http/https hợp lệ; không mở script-src. */
function cameraGatewayOrigins(raw: string): string {
  const out = new Set<string>();
  for (const part of raw.split(/[\s,]+/)) {
    if (!part) continue;
    try {
      const u = new URL(part);
      if (u.protocol === 'http:' || u.protocol === 'https:') out.add(u.origin);
    } catch { /* bỏ qua chuỗi không phải URL */ }
  }
  return out.size ? [...out].join(' ') : '';
}

function security(supabaseUrl: string, geocodeUrl: string, mapTiles: string, camOriginsRaw = '', tmsBrowserAgentUrl = ''): Plugin {
  let sb = '', geo = '', tiles = '';
  const cam = cameraGatewayOrigins(camOriginsRaw);
  try { const u = new URL(supabaseUrl); sb = `${u.origin} ${u.origin.replace(/^http/, 'ws')}`; } catch { /* thiếu cấu hình: chỉ 'self' */ }
  // Dịch vụ tra tọa độ điểm dừng (VITE_GEOCODE_URL): trình duyệt gọi thẳng nên phải cho phép kết nối, nếu không CSP chặn mất
  try { if (geocodeUrl) geo = new URL(geocodeUrl).origin; } catch { /* sai dạng: không mở */ }
  // Ảnh nền bản đồ (VITE_MAP_TILES) cho màn Vị trí xe + các nguồn dự phòng trong LiveMap.tsx
  // (nguồn chính bị chặn thì app tự đổi nguồn; CSP phải mở sẵn cả 3, nếu không ảnh dự phòng vẫn bị chặn)
  const TILE_HOSTS = ['https://basemaps.cartocdn.com', 'https://tile.openstreetmap.de'];
  try { if (mapTiles) tiles = [new URL(mapTiles.replace(/[{}]/g, '')).origin, ...TILE_HOSTS].join(' '); } catch { tiles = TILE_HOSTS.join(' '); }
  // fonts.googleapis.com / fonts.gstatic.com: font chữ tự chọn trong Giao diện của tôi (Google Fonts)
  // generativelanguage.googleapis.com (+ wss): WebSocket phiên Gemini Live của Trợ lý AI Đa phương thức
  // (ephemeral token do Edge Function sinh — khóa API không bao giờ xuống máy khách)
  const LIVE_HOSTS = 'https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com';
  const TMS_AGENT_ORIGIN = tmsAgentOrigin(tmsBrowserAgentUrl);
  const csp = [
    "default-src 'self'", "script-src 'self'", "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com", `img-src 'self' data: blob: https://i.ytimg.com https://*.wikimedia.org ${sb} ${tiles} ${cam}`.trimEnd(),
    "font-src 'self' data: https://fonts.gstatic.com", `connect-src 'self' data: blob: ${LIVE_HOSTS} ${sb} ${geo} ${AI_WORKER} ${cam} ${TMS_AGENT_ORIGIN}`.trimEnd(), `frame-src 'self' blob: https://www.youtube-nocookie.com https://www.youtube.com ${sb}`, "worker-src 'self'", `manifest-src 'self' ${sb}`,
    `media-src 'self' blob: ${sb} ${cam}`.trimEnd(), "object-src 'none'", "base-uri 'self'", "form-action 'self'",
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

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), 'VITE_');
  const isAdmin = mode === 'admin';
  return {
    define: { __APP_BUILD__: JSON.stringify(BUILD_ID) },
    plugins: [react(), manifest(env.VITE_INSTALL_NAME || env.VITE_APP_NAME || 'TMS'), security(env.VITE_SUPABASE_URL ?? '', env.VITE_GEOCODE_URL ?? '', env.VITE_MAP_TILES ?? '', env.VITE_CAMERA_GATEWAY_ORIGINS ?? '', env.VITE_TMS_BROWSER_AGENT_URL ?? ''), cacheVersion(BUILD_ID), ...(isAdmin ? [adminRootIndex()] : [])],
    build: {
      outDir: isAdmin ? 'dist-admin' : 'dist',
      sourcemap: true,
      ...(isAdmin
        ? {
            // Tách riêng tên thư mục asset để có thể ghép admin.html vào dist trong CI E2E
            // mà không ghi đè bundle của ứng dụng nhà xe.
            assetsDir: 'admin-assets',
            rollupOptions: {
              input: {
                // Cloudflare Pages serves index.html at the project root; source entry remains admin.html.
                index: join(__dirname, 'admin.html'),
              },
            },
          }
        : {}),
    },
  };
});
