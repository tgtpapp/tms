// TMS - Đọc lịch từ tab khác: (1) nhận lệnh đọc từ app TMS mở trong trình duyệt này;
// (2) nghe hàng đợi điều khiển từ xa (extension_commands) và tự thực thi khi đã đăng nhập.
// Chỉ trang TMS (khai báo trong externally_connectable + kiểm tra sender) mới gửi được lệnh đọc.
import { pickTab, readTab } from './reader.js';
import { tick, getSession } from './queue.js';
import { startAiReadRealtime, stopAiReadRealtime } from './lib/aiReadRealtime.bundle.js';

let aiRealtime = null;
async function refreshAiRealtime() {
  await stopAiReadRealtime(aiRealtime).catch(() => {});
  aiRealtime = null;
  const session = await getSession().catch(() => null);
  if (session) aiRealtime = await startAiReadRealtime(session).catch(() => null);
}
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && (changes.aiReadRealtimeEnabled || changes.session)) void refreshAiRealtime();
});
void refreshAiRealtime();

// Tên miền TMS được phép gửi lệnh (phải khớp externally_connectable trong manifest.json)
const APP_ORIGINS = ['https://thinhphat.pages.dev'];
// Máy phát triển: localhost ở mọi cổng. Đã tắt cho bản dùng thật; chỉ bật tạm khi thử nghiệm trên máy phát triển
const DEV_LOCALHOST = false;
// Số phiên bản đang chạy: web dùng để báo khi máy còn bản cũ (bản cũ không báo lỗi chi tiết)
const VERSION = chrome.runtime.getManifest().version;

function fromApp(sender) {
  let x;
  try { x = new URL(sender?.url ?? sender?.origin ?? ''); } catch { return false; }
  if (APP_ORIGINS.includes(x.origin)) return true;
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
    (async () => {
      const tabs = await chrome.tabs.query({});
      const tab = pickTab(tabs, hint, sender.tab?.id);
      sendResponse({ ok: true, version: VERSION, ...(await readTab(tab)) });
    })().catch((e) => sendResponse({ ok: false, version: VERSION, error: e.code || 'failed', message: e.message || 'Không đọc được tab kia.' }));
    return true;   // trả lời bất đồng bộ
  }
  sendResponse({ ok: false, version: VERSION, error: 'bad_request', message: 'Lệnh không hợp lệ.' });
  return false;
});

// Hàng đợi từ xa: nhịp 5 giây khi service worker đang thức; báo thức 30 giây đánh thức lại khi đã ngủ.
chrome.alarms.create('tms-hang-doi', { periodInMinutes: 0.5 });
chrome.alarms.onAlarm.addListener((a) => { if (a.name === 'tms-hang-doi') void tick(); });
setInterval(() => { void tick(); }, 5_000);
void tick();
