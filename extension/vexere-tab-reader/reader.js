// TMS - Đọc lịch từ tab khác: chọn tab (theo gợi ý hoặc tab Vexere / tab dùng gần nhất), bơm content.js, trả chữ đã bóc.
// Dùng chung cho lệnh từ app (background.js) và hàng đợi điều khiển từ xa (queue.js).

const INTERNAL = /^(chrome|edge|brave|about|devtools|chrome-extension|view-source|chrome-search|chrome-untrusted):/i;
const NO_TAB_MSG = 'Không tìm thấy tab khác đang mở. Mở trang Vexere ở tab bên cạnh rồi thử lại.';
const NO_VEXERE_MSG = 'Không thấy tab Vexere đang mở trên máy này. Mở trang Vexere (đúng ngày, có bảng lịch) rồi thử lại.';
const EMPTY_MSG = 'Tab Vexere chưa hiện nội dung (có thể đang tải hoặc chưa đăng nhập). Tải lại trang Vexere, đợi bảng lịch hiện rồi thử lại.';
const INTERNAL_MSG = 'Tab kia là trang nội bộ của trình duyệt (chrome://…) nên không đọc được. Chuyển sang tab trang Vexere rồi thử lại.';

export function fail(code, message) {
  const e = new Error(message);
  e.code = code;
  return e;
}

const webTab = (t) => !INTERNAL.test(t.url ?? '');
const byRecent = (a, b) => (b.lastAccessed ?? 0) - (a.lastAccessed ?? 0);

/** Chọn tab để đọc: có chữ gợi ý thì tìm theo tiêu đề/địa chỉ; không có thì ưu tiên tab Vexere, rồi tab dùng gần nhất (trừ tab TMS đang mở). */
export function pickTab(tabs, hint, appTabId) {
  const others = tabs.filter((t) => t.id !== appTabId && t.url);
  const h = (hint || '').trim().toLowerCase();
  if (h) {
    const m = others.filter((t) => `${t.title ?? ''} ${t.url}`.toLowerCase().includes(h)).sort(byRecent);
    if (!m.length) throw fail('no_tab', `Không có tab nào đang mở khớp với "${hint}".`);
    const w = m.find(webTab);
    if (!w) throw fail('internal_page', INTERNAL_MSG);
    return w;
  }
  // Không có gợi ý: chỉ đọc tab Vexere, không đọc nhầm tab web khác
  const vex = others.filter((t) => webTab(t) && /vexere/i.test(`${t.title ?? ''} ${t.url}`)).sort(byRecent);
  if (vex.length) return vex[0];
  throw fail('no_tab', NO_VEXERE_MSG);
}

/** Gợi ý lệnh có thể kèm ngày cần đọc: "vexere ngay:2026-12-06". Trả về yyyy-mm-dd hoặc null. */
export function hintNgay(hint) {
  const m = /ngay:(\d{4}-\d{2}-\d{2})/.exec(String(hint ?? ''));
  return m ? m[1] : null;
}
/** Phần chữ dùng để chọn tab (bỏ phần ngày) */
export function hintTab(hint) {
  return String(hint ?? '').replace(/\s*ngay:\S+/, '').trim() || 'vexere';
}

/** Tab bị Chrome tạm ngừng để tiết kiệm bộ nhớ (discarded): nội dung đã bỏ khỏi bộ nhớ nên không bơm mã được.
 *  Tải lại tab (đăng nhập Vexere còn nguyên trong trình duyệt), đợi xong rồi mới đọc. */
async function ensureLoaded(tab) {
  if (!tab.discarded && tab.status !== 'unloaded') return tab;
  try { await chrome.tabs.reload(tab.id); }
  catch (e) { throw fail('failed', `Không tải lại được tab Vexere: ${String(e?.message ?? e).slice(0, 160)}`); }
  const end = Date.now() + 30_000;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 500));
    const t = await chrome.tabs.get(tab.id).catch(() => null);
    if (!t) throw fail('failed', 'Tab Vexere đã bị đóng. Mở lại trang Vexere rồi thử lại.');
    if (!t.discarded && t.status === 'complete') return t;
  }
  throw fail('failed', 'Tab Vexere tải lại quá 30 giây. Bấm vào tab Vexere để trình duyệt tải xong rồi thử lại.');
}

/** Chờ tab tải xong (tối đa 25 giây) sau khi mở địa chỉ mới */
async function pageHasTextSelection(tabId) {
  try {
    const [result] = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const selection = window.getSelection?.();
        return !!selection && !selection.isCollapsed && String(selection).trim().length > 0;
      },
    });
    return result?.result === true;
  } catch {
    // Không xác minh được trạng thái chọn chữ thì fail-closed: không điều hướng tab.
    return true;
  }
}

async function waitComplete(tabId) {
  const end = Date.now() + 25_000;
  await new Promise((r) => setTimeout(r, 800));   // chờ tab kịp chuyển sang trạng thái loading
  while (Date.now() < end) {
    const t = await chrome.tabs.get(tabId).catch(() => null);
    if (!t) return;
    if (t.status === 'complete' && !t.discarded) return;
    await new Promise((r) => setTimeout(r, 500));
  }
}

/** Bơm content.js vào tab rồi lấy chữ đã bóc tách. ngay (yyyy-mm-dd, tuỳ chọn): ngày Vexere cần hiển thị, mặc định hôm nay. */
export async function readTab(tab, ngay, options = {}) {
  if (INTERNAL.test(tab.url ?? '')) throw fail('internal_page', INTERNAL_MSG);
  const passive = options?.passive === true;
  if (passive && (tab.discarded || tab.status === 'unloaded')) {
    throw fail('passive_unavailable', 'Tự động bỏ qua tab Vexere đang bị trình duyệt tạm ngừng; không tải lại hoặc làm gián đoạn tab.');
  }
  const t = passive ? tab : await ensureLoaded(tab);
  try {
    await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['date-utils.js', 'content.js'] });
    const [r] = await chrome.scripting.executeScript({
      target: { tabId: t.id },
      args: [ngay ?? null, { passive }],
      func: (n, options) => (typeof window.__tmsTabRead === 'function' ? window.__tmsTabRead(n, options) : null),
    });
    let res = r?.result;
    // Trang không có ô ngày bấm được: mở lại chính tab đó bằng địa chỉ có ngày đích rồi đọc lại một lần.
    // Nhờ vậy việc lấy lịch không phụ thuộc vào giao diện ô chọn ngày của Vexere.
    if (!passive && res?.error === 'date_url' && res.message) {
      if (await pageHasTextSelection(t.id)) {
        throw fail('manual_selection', 'Không tự điều hướng tab Vexere vì đang có vùng văn bản được chọn hoặc không xác minh được trạng thái chọn chữ.');
      }
      await chrome.tabs.update(t.id, { url: res.message });
      await waitComplete(t.id);
      await chrome.scripting.executeScript({ target: { tabId: t.id }, files: ['date-utils.js', 'content.js'] });
      const [r2] = await chrome.scripting.executeScript({
        target: { tabId: t.id },
        args: [ngay ?? null, { passive: false }],
        func: (n, options) => (typeof window.__tmsTabRead === 'function' ? window.__tmsTabRead(n, options) : null),
      });
      res = r2?.result;
    }
    if (!res) throw fail('failed', 'Không đọc được nội dung tab kia (trang chưa tải xong hoặc bị chặn).');
    if (res.error) throw fail(res.error, res.message);   // trang Vexere không sẵn sàng (hết phiên, không đổi được ngày / tuyến)
    if (!res.text || !res.text.trim()) throw fail('no_table', EMPTY_MSG);
    const isVexere = /(^|\.)vexere\.com$/i.test(new URL(t.url ?? '').hostname);
    if (!isVexere && res.tables === 0 && res.text.length < 200) {
      throw fail('no_table', 'Không tìm thấy bảng lịch trên tab kia. Mở đúng trang Điều hành xe (có bảng lịch) rồi thử lại.');
    }
    if (isVexere) {
      // Trang Vexere chỉ có menu / chưa công bố lịch (thường gặp với ngày tương lai):
      // cho tầng hàng đợi nhận diện "chưa có lịch", không nhầm thành snapshot hoàn chỉnh.
      if (res.complete !== true && res.tables === 0 && !/\d+\s+chuyến\s*\(/i.test(res.text)) {
        throw fail('no_table', 'Trang VeXeRe chưa hiển thị lịch chuyến.');
      }
      if (res.complete !== true || res.truncated) {
        throw fail('incomplete', 'Chưa xác minh đọc đủ toàn bộ lịch VeXeRe; không đồng bộ dữ liệu thiếu.');
      }
      if (!res.pageDate || (ngay && res.pageDate !== ngay)) {
        throw fail('date_failed', 'Ngày đọc từ VeXeRe không khớp ngày yêu cầu; không đồng bộ.');
      }
      if (res.allRoutesVerified !== true) {
        throw fail('route_failed', 'Chưa xác minh VeXeRe đang hiển thị tất cả tuyến; không đồng bộ.');
      }
    }
    return {
      text: res.text, title: t.title ?? '', url: t.url ?? '', tables: res.tables,
      complete: res.complete === true, pageDate: res.pageDate ?? null,
      allRoutesVerified: res.allRoutesVerified === true,
      paginationDetected: res.paginationDetected === true, pageCount: res.pageCount ?? 1,
    };
  } catch (e) {
    if (e.code) throw e;
    // Chrome từ chối chèn mã: đúng là trang không cho đọc. Lỗi khác: giữ nguyên nội dung lỗi để biết nguyên nhân.
    const raw = String(e?.message ?? e ?? '');
    if (/cannot access|missing host|permission|extensions gallery|chrome:\/\//i.test(raw)) {
      throw fail('denied', `Trình duyệt không cho đọc trang “${(t.title ?? '').slice(0, 60)}” (trang PDF, cửa hàng tiện ích…). Chi tiết: ${raw.slice(0, 160)}`);
    }
    throw fail('failed', `Đọc tab Vexere lỗi: ${raw.slice(0, 200)}`);
  }
}

/** Mọi tab có thể đọc khớp gợi ý (mặc định "vexere"), mới dùng gần nhất trước. Lệnh từ xa thử lần lượt tới khi có lịch. */
export function candidateTabs(tabs, hint = 'vexere') {
  const h = String(hint || 'vexere').trim().toLowerCase();
  // Bỏ trang Chrome Web Store và tệp PDF: Chrome không cho tiện ích chèn mã vào các trang này
  const khongDoc = /chromewebstore\.google\.com|chrome\.google\.com\/webstore|\.pdf([?#]|$)/i;
  return tabs
    .filter((t) => t.url && webTab(t) && !khongDoc.test(t.url) && `${t.title ?? ''} ${t.url}`.toLowerCase().includes(h))
    // Tab có địa chỉ Vexere (tên miền) đứng trước tab chỉ có chữ \"vexere\" trong tiêu đề; rồi mới tới tab dùng gần nhất
    .sort((a, b) => (vexereHost(b) - vexereHost(a)) || byRecent(a, b));
}
const vexereHost = (t) => { try { return /(^|\.)vexere\.com$/i.test(new URL(t.url).hostname) ? 1 : 0; } catch { return 0; } };

/** Đọc tab theo gợi ý (dùng cho hàng đợi). excludeTabId: tab TMS đang mở (nếu có) để không đọc nhầm. */
export async function readByHint(hint, excludeTabId) {
  const tabs = await chrome.tabs.query({});
  const tab = pickTab(tabs, hint, excludeTabId);
  return readTab(tab);
}
