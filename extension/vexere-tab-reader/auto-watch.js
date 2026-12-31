// Theo dõi thay đổi lịch Vexere trong ISOLATED world.
// Chỉ gửi fingerprint (không gửi nội dung/clipboard); background tự đọc lại và xác minh snapshot đầy đủ.
(() => {
  if (globalThis.__tmsVexereAutoWatch) return;
  let host = '';
  try { host = new URL(location.href).hostname; } catch { return; }
  if (!(host === 'vexere.com' || host.endsWith('.vexere.com'))) return;
  globalThis.__tmsVexereAutoWatch = true;

  let timer = null;
  let lastSent = '';
  let lastObserved = '';
  const normalize = (s) => String(s ?? '').replace(/\\s+/g, ' ').trim();
  function fingerprint() {
    const body = document.body;
    if (!body) return '';
    const text = normalize(body.innerText || body.textContent);
    // Chưa có nội dung đủ để nhận diện lịch thì không kích hoạt đồng bộ.
    if (text.length < 100 || !/\\d{1,2}:\\d{2}/.test(text)) return '';
    let hash = 2166136261;
    const input = location.pathname + '|' + text;
    for (let i = 0; i < input.length; i++) {
      hash ^= input.charCodeAt(i);
      hash = Math.imul(hash, 16777619);
    }
    return (hash >>> 0).toString(16);
  }
  function schedule() {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      const signature = fingerprint();
      if (!signature || signature === lastSent || signature === lastObserved) return;
      lastObserved = signature;
      // Chờ DOM yên 2 giây rồi mới yêu cầu background đọc lại snapshot.
      lastSent = signature;
      try {
        void chrome.runtime.sendMessage({ type: 'tms-vexere-auto-change', signature }).catch(() => {});
      } catch { /* Extension vừa reload: watcher sẽ được nạp lại cùng trang. */ }
    }, 2000);
  }
  const start = () => {
    if (!document.body) return;
    const observer = new MutationObserver(schedule);
    observer.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true });
    schedule(); // tự kiểm tra snapshot ban đầu sau khi trang ổn định
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
})();
