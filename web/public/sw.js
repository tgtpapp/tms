// Lưu khung ứng dụng để mở được khi mất mạng (bán vé ngoại tuyến).
// Trang: lấy mạng trước (có thời hạn chờ), mất mạng thì dùng bản đã lưu. Tệp /assets/* có mã băm: bất biến, lưu một lần dùng mãi.
// Tệp tĩnh không mã băm (icon, worklet): ưu tiên bản lưu rồi tự làm mới ở nền (stale-while-revalidate).
// Không lưu dữ liệu API (Supabase ở tên miền khác).
// BUILD_ID được thay bằng mã bản build khi đóng gói (vite.config.ts): mỗi lần đăng bản mới, trình duyệt cài worker mới ở nền.
// Không gọi skipWaiting() hoặc clients.claim(): worker mới phải chờ mọi tab đang chạy worker cũ đóng tự nhiên.
const BUILD_ID = '__BUILD_ID__';
const CACHE = `tms-khung-${BUILD_ID}`;
// Thời hạn chờ lấy trang / tài nguyên: mạng yếu hoặc máy chủ không đáp ứng thì rớt về bản đã lưu, không treo người dùng.
const NAV_TIMEOUT = 8000;
const FETCH_TIMEOUT = 10000;

/** Tải 1 tài nguyên có thời hạn chờ + thử lại 1 lần (mạng di động hay giật): thất bại hẳn thì trả lỗi. */
async function fetchWithRetry(url, tries = 2) {
  let lastError;
  for (let i = 0; i < tries; i += 1) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT);
    try {
      const res = await fetch(url, { cache: 'no-store', credentials: 'same-origin', signal: ctrl.signal });
      clearTimeout(timer);
      if (res.ok) return res;
      lastError = new Error(`HTTP ${res.status}: ${url}`);
    } catch (error) {
      clearTimeout(timer);
      lastError = error;
    }
  }
  throw lastError;
}

// Tài nguyên có mã băm của khung app (JS/CSS/ảnh/font trong /assets/): đọc từ HTML bản mới để tải sẵn —
// bản mới được chuẩn bị ĐỦ ở nền trước khi kích hoạt, mở offline cũng đúng nguyên bộ bản mới.
const SHELL_ASSET_RE = /\/assets\/[A-Za-z0-9._-]+\.(?:js|css|woff2?|png|jpe?g|svg|webp)/g;

/** Tải sẵn mọi tệp /assets/ mà HTML bản mới dẫn tới. Thiếu tệp nào → ném lỗi, worker mới bị hủy (giữ worker cũ). */
async function precacheShellAssets(cache, html) {
  const urls = [...new Set(html.match(SHELL_ASSET_RE) ?? [])];
  for (const path of urls) {
    const res = await fetchWithRetry(path);
    const type = res.headers.get('content-type') || '';
    // tệp không còn trên máy chủ thì Cloudflare trả trang HTML: không lưu nhầm, coi như thiếu tài nguyên
    if (type.includes('text/html')) throw new Error(`Thiếu tài nguyên bản mới: ${path}`);
    await cache.put(path, res.clone());
  }
}

self.addEventListener('install', (e) => {
  // Chuẩn bị cache khung app ở nền. Nếu không tải được (ví dụ mất mạng), hủy cài worker mới;
  // worker đang hoạt động tiếp tục nguyên vẹn. Không ép worker mới chiếm phiên đang dùng.
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    const res = await fetchWithRetry('/');
    await c.put('/', res.clone());
    await precacheShellAssets(c, await res.text());
    return res;
  }).catch(async (error) => {
    // Cài đặt không đầy đủ thì phải thất bại: giữ worker/cache cũ hoạt động.
    // Xóa cache mới tạo dở rồi ném lỗi để trình duyệt hủy worker mới.
    await caches.delete(CACHE);
    throw error;
  }));
});

self.addEventListener('activate', (e) => {
  // activate chỉ xảy ra tự nhiên sau khi không còn client nào dùng worker cũ.
  // Khi đó mới dọn cache cũ; không clients.claim() để tránh đổi worker giữa phiên.
  e.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((k) => k.startsWith('tms-khung-') && k !== CACHE).map((k) => caches.delete(k)),
  )));
});

self.addEventListener('message', (e) => {
  if (e.data?.type === 'TMS_UPDATE_SAFE') e.source?.postMessage?.({ type: 'TMS_UPDATE_READY', build: BUILD_ID });
});

self.addEventListener('fetch', (e) => {
  const req = e.request;
  const url = new URL(req.url);
  // Ảnh chia sẻ từ Zalo / thư viện ảnh vào app (share_target): cất tạm rồi mở app, app tự lấy ra (lái xe báo đổ dầu / văn phòng tạo phiếu)
  if (req.method === 'POST' && url.origin === self.location.origin && url.searchParams.get('share') === '1') {
    e.respondWith((async () => {
      try {
        const fd = await req.formData(), fs = fd.getAll('images').filter((f) => f && typeof f !== 'string' && f.size), c = await caches.open('tms-share');
        for (const k of await c.keys()) await c.delete(k);
        let i = 0;
        for (const f of fs.slice(0, 8)) await c.put(`/__share/${i++}?n=${encodeURIComponent(f.name || 'anh.jpg')}`, new Response(f, { headers: { 'Content-Type': f.type || 'image/jpeg' } }));
      } catch { /* vẫn mở app, app báo không nhận được ảnh */ }
      return Response.redirect('/?share=1', 303);
    })());
    return;
  }
  if (req.method !== 'GET') return;
  if (url.origin !== self.location.origin) return;
  if (req.mode === 'navigate') {
    // luôn lấy trang mới nhất từ máy chủ (không dùng bản lưu tạm của trình duyệt), có thời hạn chờ 8s:
    // mạng yếu / máy chủ chậm quá thì rớt về bản đã lưu để người dùng vẫn làm được, không treo trắng.
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), NAV_TIMEOUT);
    e.respondWith(fetch(req.url, { cache: 'no-store', credentials: 'same-origin', signal: ctrl.signal }).then((res) => {
      clearTimeout(timer);
      const copy = res.clone();
      if (res.ok) caches.open(CACHE).then((c) => c.put('/', copy));
      return res;
    }).catch(() => caches.match('/')).finally(() => clearTimeout(timer)));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      const copy = res.clone();
      // tệp không còn trên máy chủ thì Cloudflare trả trang HTML: không lưu nhầm
      if (res.ok && !(res.headers.get('content-type') || '').includes('text/html')) caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    })));
    return;
  }
  // Tệp tĩnh không mã băm ở gốc (icon, ảnh, font, worklet âm thanh): ưu tiên bản lưu để mở offline được,
  // đồng thời tự lấy bản mới về ở nền cho lần sau (stale-while-revalidate) — không kẹt bản cũ mãi.
  if (/\.(?:png|jpe?g|gif|webp|svg|ico|woff2?|ttf)$/.test(url.pathname) || url.pathname.startsWith('/worklets/')) {
    e.respondWith((async () => {
      const hit = await caches.match(req);
      const fresh = fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(CACHE).then((c) => c.put(req, copy)); }
        return res;
      }).catch(() => undefined);
      return hit || (await fresh) || Response.error();
    })());
  }
});

// Thông báo đẩy (kể cả khi đóng app): hiện lên màn hình, bấm vào mở app
self.addEventListener('push', (e) => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: 'Thông báo', body: e.data ? e.data.text() : '' }; }
  e.waitUntil(self.registration.showNotification(d.title || 'Thông báo', {
    body: d.body || '', tag: d.tag, icon: '/icon-192.png', badge: '/icon-192.png', data: { url: d.url || '/' }, renotify: !!d.tag,
  }));
});
self.addEventListener('notificationclick', (e) => {
  e.notification.close();
  const url = (e.notification.data && e.notification.data.url) || '/';
  e.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((ws) => {
    const w = ws.find((x) => new URL(x.url).origin === self.location.origin);
    if (w) { w.postMessage({ type: 'mo-thong-bao', url }); return w.focus(); }
    if (/^https:\/\/github\.com\//.test(url)) return self.clients.openWindow(url);
    return self.clients.openWindow(url + (url.includes('?') ? '&' : '?') + 'thong-bao=1');
  }));
});
