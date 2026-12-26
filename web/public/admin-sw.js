/* Service worker riêng của Super Admin: chỉ cache app shell, không cache API, Auth hay dữ liệu tenant. */
const CACHE = 'tms-admin-shell-v2';
const SHELL = ['/', '/admin-manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(CACHE).then((cache) => cache.addAll(SHELL)));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => key.startsWith('tms-admin-shell-') && key !== CACHE).map((key) => caches.delete(key)),
  )));
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== self.location.origin) return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).then((response) => {
      if (response.ok) void caches.open(CACHE).then((cache) => cache.put('/', response.clone()));
      return response;
    }).catch(async () => (await caches.match('/')) || Response.error()));
    return;
  }

  // Admin build dùng admin-assets/ (không dùng assets/ của TMS tenant).
  // Chỉ cache file tĩnh có fingerprint; tuyệt đối không cache request Supabase/Auth.
  if (url.pathname.startsWith('/admin-assets/')) {
    event.respondWith(caches.match(request).then((cached) => cached || fetch(request).then((response) => {
      if (response.ok && !response.headers.get('content-type')?.includes('text/html')) {
        void caches.open(CACHE).then((cache) => cache.put(request, response.clone()));
      }
      return response;
    })));
  }
});
