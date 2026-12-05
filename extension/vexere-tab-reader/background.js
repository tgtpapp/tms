// TMS - Đọc lịch từ tab khác: nhận lệnh từ app TMS, chọn tab cần đọc, bơm content.js, trả chữ về app.
// Chỉ trang TMS (khai báo trong externally_connectable + kiểm tra sender) mới gửi được lệnh.

// Tên miền TMS được phép gửi lệnh (phải khớp externally_connectable trong manifest.json)
const APP_ORIGINS = ['https://thinhphat.pages.dev'];
// Máy phát triển: localhost ở mọi cổng (chỉ dùng khi thử nghiệm; bỏ dòng này khi đưa vào dùng thật)
const DEV_LOCALHOST = true;
// Trang nội bộ của trình duyệt và trang không đọc được
const INTERNAL = /^(chrome|edge|brave|about|devtools|chrome-extension|view-source|chrome-search|chrome-untrusted):/i;
const NO_TAB_MSG = 'Không tìm thấy tab khác đang mở. Mở trang Vexere ở tab bên cạnh rồi thử lại.';
const INTERNAL_MSG = 'Tab kia là trang nội bộ của trình duyệt (chrome://…) nên không đọc được. Chuyển sang tab trang Vexere rồi thử lại.';

function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

function fromApp(sender) {
  let x;
  try { x = new URL(sender?.url ?? sender?.origin ?? ''); } catch { return false; }
  if (APP_ORIGINS.includes(x.origin)) return true;
  return DEV_LOCALHOST && x.protocol === 'http:' && x.hostname === 'localhost';
}

const webTab = (t) => !INTERNAL.test(t.url ?? '');
const byRecent = (a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);

/** Chọn tab để đọc: có chữ gợi ý thì tìm theo tiêu đề/địa chỉ; không có thì ưu tiên tab Vexere, rồi tab dùng gần nhất (trừ tab TMS đang mở). */
function pickTab(tabs, hint, appTabId) {
  const others = tabs.filter((t) => t.id !== appTabId && t.url);
  const h = (hint || '').trim().toLowerCase();
  if (h) {
    const m = others.filter((t) => `${t.title ?? ''} ${t.url}`.toLowerCase().includes(h)).sort(byRecent);
    if (!m.length) throw fail('no_tab', `Không có tab nào đang mở khớp với "${hint}".`);
    const w = m.find(webTab);
    if (!w) throw fail('internal_page', INTERNAL_MSG);
    return w;
  }
  const vex = others.filter((t) => webTab(t) && /vexere/i.test(`${t.title ?? ''} ${t.url}`)).sort(byRecent);
  if (vex.length) return vex[0];
  const webs = others.filter(webTab).sort(byRecent);
  if (webs.length) return webs[0];
  if (others.length) throw fail('internal_page', INTERNAL_MSG);
  throw fail('no_tab', NO_TAB_MSG);
}

/** Bơm content.js vào tab rồi lấy chữ đã bóc tách */
async function readTab(tab) {
  if (INTERNAL.test(tab.url ?? '')) throw fail('internal_page', INTERNAL_MSG);
  try {
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ['content.js'] });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      func: () => (typeof window.__tmsTabRead === 'function' ? window.__tmsTabRead() : null),
    });
    const res = r?.result;
    if (!res) throw fail('failed', 'Không đọc được nội dung tab kia (trang chưa tải xong hoặc bị chặn).');
    if (!res.text || !res.text.trim()) throw fail('no_table', 'Trang kia không có nội dung để đọc.');
    if (res.tables === 0 && res.text.length < 200) {
      throw fail('no_table', 'Không tìm thấy bảng lịch trên tab kia. Mở đúng trang Điều hành xe (có bảng lịch) rồi thử lại.');
    }
    return { text: res.text, title: tab.title ?? '', url: tab.url ?? '', tables: res.tables };
  } catch (e) {
    if (e.code) throw e;
    throw fail('denied', 'Trình duyệt không cho đọc trang này (trang PDF, cửa hàng tiện ích…).');
  }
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
      sendResponse({ ok: true, ...(await readTab(tab)) });
    })().catch((e) => sendResponse({ ok: false, error: e.code || 'failed', message: e.message || 'Không đọc được tab kia.' }));
    return true;   // trả lời bất đồng bộ
  }
  sendResponse({ ok: false, error: 'bad_request', message: 'Lệnh không hợp lệ.' });
  return false;
});
