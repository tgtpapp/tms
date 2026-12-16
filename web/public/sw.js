// Lưu khung ứng dụng để mở được khi mất mạng (bán vé ngoại tuyến).
// Trang: lấy mạng trước, mất mạng thì dùng bản đã lưu. Tệp /assets/* có mã băm: lưu một lần.
// Không lưu dữ liệu API (Supabase ở tên miền khác).
// BUILD_ID được thay bằng mã bản build khi đóng gói (vite.config.ts): mỗi lần đăng bản mới, trình duyệt cài worker mới ở nền.
// Không gọi skipWaiting() hoặc clients.claim(): worker mới phải chờ mọi tab đang chạy worker cũ đóng tự nhiên.
const BUILD_ID = '__BUILD_ID__';
const CACHE = `tms-khung-${BUILD_ID}`;

self.addEventListener('install', (e) => {
  // Chuẩn bị toàn bộ app shell ở nền. Nếu một tài nguyên bắt buộc thiếu/hỏng,
  // hủy toàn bộ cache mới và để worker/cache đang hoạt động tiếp tục phục vụ.
  e.waitUntil(caches.open(CACHE).then(async (c) => {
    const shell = await fetch('/', { cache: 'no-store', credentials: 'same-origin' });
    if (!shell.ok || !(shell.headers.get('content-type') || '').includes('text/html')) throw new Error('app shell không hợp lệ');
    await c.put('/', shell.clone());
    const html = await shell.text();
    const urls = new Set(['/manifest.webmanifest', '/icon-192.png', '/icon-512.png']);
    for (const match of html.matchAll(/(?:src|href)=["']([^"'?#]+)[^"']*["']/gi)) {
      const raw = match[1];
      if (!raw) continue;
      try {
        const u = new URL(raw, self.location.origin);
        if (u.origin === self.location.origin && (u.pathname.startsWith('/assets/') || u.pathname === '/manifest.webmanifest' || u.pathname.startsWith('/icon-'))) urls.add(u.href);
      } catch { /* bỏ qua URL không hợp lệ */ }
    }
    for (const raw of urls) {
      const u = new URL(raw, self.location.origin);
      const res = await fetch(u.href, { cache: 'no-store', credentials: 'same-origin' });
      if (!res.ok) throw new Error(`không tải được app shell: ${u.pathname}`);
      const type = res.headers.get('content-type') || '';
      if (u.pathname.startsWith('/assets/') && (type.includes('text/html') || type.includes('application/json'))) {
        throw new Error(`tài nguyên app shell không hợp lệ: ${u.pathname}`);
      }
      await c.put(u.href, res.clone());
    }
  }).catch(async (error) => {
    // Cài đặt không đầy đủ thì phải thất bại: giữ worker/cache cũ hoạt động.
    // Xóa cache mới tạo dở và ném lỗi để trình duyệt hủy worker mới.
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
    // luôn lấy trang mới nhất từ máy chủ (không dùng bản lưu tạm của trình duyệt),
    // mất mạng chỉ dùng app shell đúng cache BUILD_ID của worker này.
    e.respondWith(fetch(req.url, { cache: 'no-store', credentials: 'same-origin' }).then((res) => {
      const copy = res.clone();
      if (res.ok) caches.open(CACHE).then((c) => c.put('/', copy));
      return res;
    }).catch(async () => {
      const c = await caches.open(CACHE);
      return (await c.match('/')) || Response.error();
    }));
    return;
  }
  if (url.pathname.startsWith('/assets/')) {
    e.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => {
      const copy = res.clone();
      // tệp không còn trên máy chủ thì Cloudflare trả trang HTML: không lưu nhầm
      if (res.ok && !(res.headers.get('content-type') || '').includes('text/html')) caches.open(CACHE).then((c) => c.put(req, copy));
      return res;
    })));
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
    if (w) { w.postMessage({ type: 'mo-thong-bao' }); return w.focus(); }
    return self.clients.openWindow(url + (url.includes('?') ? '&' : '?') + 'thong-bao=1');
  }));
});
