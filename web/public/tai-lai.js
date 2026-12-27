// Trang cũ (lưu tạm) trỏ tới tệp /assets/ đã bị thay ở bản mới → tệp không tải được → trắng trang.
// Gặp lỗi tải tệp /assets/: xóa bản lưu tạm + bộ nhớ đệm khung app rồi tải lại tối đa 1 lần cho MỖI bản build.
(function () {
  var queued = false;
  function currentBuild() {
    var m = document.querySelector && document.querySelector('meta[name="tms-build"]');
    return (m && m.getAttribute('content')) || '1';
  }
  function saveActiveTab() {
    var a = window.__tmsActiveTab;
    if (!a || !a.key || !a.uid || !a.tid) return;
    try { sessionStorage.setItem('tms.tai_lai_tab', JSON.stringify(a)); } catch (_) {}
  }
  function isOnline() {
    return typeof navigator === 'undefined' || navigator.onLine !== false;
  }
  function isSafe() {
    return !window.__tmsSilentUpdate || window.__tmsSilentUpdate.safe();
  }
  function handleAssetFailure() {
    if (!isOnline()) return;
    if (!isSafe()) {
      if (queued) return;
      queued = true;
      var retry = function () {
        if (!isOnline() || !isSafe()) return;
        document.removeEventListener('tms-safe-state', retry);
        queued = false;
        recover();
      };
      document.addEventListener('tms-safe-state', retry);
      return;
    }
    recover();
  }
  function recover() {
    if (!isOnline()) return;
    var build = currentBuild();
    try {
      if (sessionStorage.getItem('tms.tai_lai_ban_moi') === build) return;
      sessionStorage.setItem('tms.tai_lai_ban_moi', build);
    } catch (_) { return; }
    var jobs = [];
    if (navigator.serviceWorker) jobs.push(navigator.serviceWorker.getRegistrations().then(function (l) { return Promise.all(l.map(function (r) { return r.unregister(); })); }));
    if (window.caches) jobs.push(caches.keys().then(function (k) { return Promise.all(k.filter(function (n) { return n !== 'tms-share'; }).map(function (n) { return caches.delete(n); })); }));
    Promise.all(jobs).catch(function () {}).then(function () {
      if (!isOnline() || !isSafe()) {
        // Đã đặt cờ trước khi dọn dẹp nhưng không tải lại được (mất mạng/bận): gỡ cờ để lần lỗi tệp sau thử lại.
        try { if (sessionStorage.getItem('tms.tai_lai_ban_moi') === build) sessionStorage.removeItem('tms.tai_lai_ban_moi'); } catch (_) {}
        return;
      }
      saveActiveTab();
      location.reload();
    });
  }
  addEventListener('error', function (e) {
    var t = e.target;
    if (!t || !(t.tagName === 'SCRIPT' || t.tagName === 'LINK')) return;
    var u = t.src || t.href || '';
    if (u.indexOf('/assets/') < 0) return;
    handleAssetFailure();
  }, true);
  // Vite 7 phát sự kiện này khi dynamic import() của màn lazy thất bại (kể cả khi không có thẻ <link>/<script> báo lỗi).
  // Không gọi preventDefault() để nếu bỏ qua/hoãn tải lại (offline, trùng bản build, đang bận) thì ScreenGuard vẫn bắt lỗi.
  addEventListener('vite:preloadError', handleAssetFailure);
})();
