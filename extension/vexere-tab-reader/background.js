// TMS - Đọc lịch từ tab khác: (1) nhận lệnh đọc từ app TMS mở trong trình duyệt này;
// (2) nghe hàng đợi điều khiển từ xa (extension_commands) và tự thực thi khi đã đăng nhập.
// Chỉ trang TMS (khai báo trong externally_connectable + kiểm tra sender) mới gửi được lệnh đọc.
import { pickTab, readTab } from './reader.js';
import { isAllowedAppOrigin } from './origin.js';
import { autoSyncFromTab, tick } from './queue.js';

// Origin TMS được kiểm tra tập trung và phải khớp externally_connectable trong manifest.json.
// Máy phát triển: localhost ở mọi cổng. Đã tắt cho bản dùng thật; chỉ bật tạm khi thử nghiệm trên máy phát triển
const DEV_LOCALHOST = false;
// Số phiên bản đang chạy: web dùng để báo khi máy còn bản cũ (bản cũ không báo lỗi chi tiết)
const VERSION = chrome.runtime.getManifest().version;

function fromApp(sender) {
  const value = sender?.url ?? sender?.origin ?? '';
  if (isAllowedAppOrigin(value)) return true;
  let x;
  try { x = new URL(value); } catch { return false; }
  return DEV_LOCALHOST && x.protocol === 'http:' && x.hostname === 'localhost';
}

chrome.runtime.onMessageExternal.addListener((msg, sender, sendResponse) => {
  if (!fromApp(sender)) {
    sendResponse({ ok: false, error: 'forbidden', message: 'Trang này không được phép dùng tiện ích.' });
    return false;
  }
  if (msg?.type === 'ping') {
    sendResponse({ ok: true, version: chrome.runtime.getManifest().version });
    return false;
  }
  if (msg?.type === 'read') {
    const hint = typeof msg.hint === 'string' ? msg.hint.slice(0, 100) : '';
    const date = typeof msg.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(msg.date) ? msg.date : undefined;
    (async () => {
      const tabs = await chrome.tabs.query({});
      const tab = pickTab(tabs, hint, sender.tab?.id);
      sendResponse({ ok: true, version: VERSION, ...(await readTab(tab, date)) });
    })().catch((e) => sendResponse({ ok: false, version: VERSION, error: e.code || 'failed', message: e.message || 'Không đọc được tab kia.' }));
    return true;   // trả lời bất đồng bộ
  }
  sendResponse({ ok: false, version: VERSION, error: 'bad_request', message: 'Lệnh không hợp lệ.' });
  return false;
});

// Nhận tín hiệu từ watcher chạy trong isolated world của đúng tab Vexere.
// Không đọc clipboard, không gửi nội dung trang qua message; queue tự đọc lại snapshot đầy đủ.
chrome.runtime.onMessage?.addListener((msg, sender) => {
  if (msg?.type !== 'tms-vexere-auto-change') return false;
  let host = '';
  try { host = new URL(sender?.url ?? '').hostname; } catch { return false; }
  if (!(host === 'vexere.com' || host.endsWith('.vexere.com')) || !Number.isInteger(sender?.tab?.id)) return false;
  const signature = typeof msg.signature === 'string' ? msg.signature.slice(0, 80) : '';
  if (!signature) return false;
  void autoSyncFromTab(sender.tab.id, signature);
  return false;
});

// Hàng đợi từ xa: nhịp 5 giây khi service worker đang thức; báo thức 30 giây đánh thức lại khi đã ngủ.
chrome.alarms.create('tms-hang-doi', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'tms-hang-doi') void tick(); });
setInterval(() => { void tick(); }, 5_000);
void tick();
