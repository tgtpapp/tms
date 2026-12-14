// TMS - Đọc lịch từ tab khác: nghe hàng đợi extension_commands và tự thực thi trên máy văn phòng.
// - Đăng nhập bằng tài khoản TMS (popup). Chỉ giữ refresh token trong chrome.storage.local, không có khóa bí mật.
// - Lấy lệnh 'cho' (cũ nhất trước), giành quyền bằng cập nhật có điều kiện (status = 'cho'), đọc tab Vexere,
//   nhập chuyến mới bằng lib/tabImport.js (cùng logic với web), rồi ghi 'xong' hoặc 'loi' kèm kết quả.
// - Lệnh 'dang_xu_ly' quá 2 phút không có kết quả coi như máy đã dừng giữa chừng: đánh dấu 'loi'.
import { CONFIG } from './config.js';
import { importNewTrips, todayVn } from './lib/tabImport.js';
import { candidateTabs, readTab, fail, hintNgay, hintTab } from './reader.js';

const SESSION = 'session';
const LAST = 'lastLog';
const STALE_MS = 2 * 60_000;

const KEY_HDR = { apikey: CONFIG.key, 'Content-Type': 'application/json' };

export async function getSession() {
  return (await chrome.storage.local.get(SESSION))[SESSION] ?? null;
}
async function setSession(s) {
  if (s) await chrome.storage.local.set({ [SESSION]: s });
  else await chrome.storage.local.remove(SESSION);
}
export async function getLastLog() {
  return (await chrome.storage.local.get(LAST))[LAST] ?? null;
}
async function log(text) {
  await chrome.storage.local.set({ [LAST]: { at: new Date().toISOString(), text } });
}

/**
 * Nhà xe của tài khoản (để báo trạng thái trực). Lấy từ hồ sơ nhân viên gắn với tài khoản này.
 * Không lấy được thì để trống: mọi việc khác vẫn chạy như trước, chỉ mất phần báo trạng thái.
 */
async function tenantOf(token) {
  try {
    const res = await fetch(`${CONFIG.url}/rest/v1/staff_members?select=tenant_id&user_id=eq.${encodeURIComponent(await userIdOf(token))}&limit=1`, {
      headers: { ...KEY_HDR, Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return rows?.[0]?.tenant_id ?? null;
  } catch {
    return null;
  }
}

/** Mã tài khoản từ token vừa cấp (không cần gọi thêm máy chủ) */
async function userIdOf(token) {
  try {
    const payload = JSON.parse(atob(String(token).split('.')[1].replace(/-/g, '+').replace(/_/g, '/')));
    return payload.sub ?? '';
  } catch {
    return '';
  }
}

/** Đăng nhập bằng cùng cách với màn đăng nhập của web: mã nhà xe + SĐT (hoặc email) + mật khẩu. */
export async function signIn(tenantCode, account, password) {
  const id = account.trim();
  const code = (tenantCode || CONFIG.tenantCode).trim().toLowerCase();
  if (!id) throw new Error('Nhập số điện thoại hoặc email.');
  if (!id.includes('@') && !code) throw new Error('Nhập mã nhà xe.');
  const email = id.includes('@') ? id : `${id.replace(/\s+/g, '')}.${code}@${CONFIG.loginEmailDomain}`.toLowerCase();
  const res = await fetch(`${CONFIG.url}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: KEY_HDR,
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) {
    const sai = id.includes('@') ? 'Sai email hoặc mật khẩu.' : 'Sai mã nhà xe, số điện thoại hoặc mật khẩu.';
    throw new Error(sai);
  }
  const j = await res.json();
  const s = {
    access_token: j.access_token,
    refresh_token: j.refresh_token,
    expires_at: Date.now() + j.expires_in * 1000,
    user_id: j.user.id,
    tenant_id: await tenantOf(j.access_token),
    account: id,
  };
  await setSession(s);
  await log('Đã đăng nhập. Tiện ích sẵn sàng nhận lệnh khi Chrome đang mở.');
  return s;
}

export async function signOut() {
  await setSession(null);
  await log('Đã đăng xuất. Tiện ích không nhận lệnh cho đến khi đăng nhập lại.');
}

/** Phiên còn hạn thì dùng luôn; sắp hết thì làm mới. Không đăng nhập được lại thì xóa phiên. */
async function validSession() {
  const s = await getSession();
  if (!s) return null;
  if (s.expires_at - 60_000 > Date.now()) return s;
  const res = await fetch(`${CONFIG.url}/auth/v1/token?grant_type=refresh_token`, {
    method: 'POST',
    headers: KEY_HDR,
    body: JSON.stringify({ refresh_token: s.refresh_token }),
  });
  if (res.status === 400 || res.status === 401) {
    await setSession(null);
    await log('Phiên đăng nhập đã hết. Mở biểu tượng tiện ích để đăng nhập lại.');
    return null;
  }
  if (!res.ok) throw new Error(`Không làm mới được phiên (mã ${res.status}).`);
  const j = await res.json();
  const n = { ...s, access_token: j.access_token, refresh_token: j.refresh_token, expires_at: Date.now() + j.expires_in * 1000 };
  await setSession(n);
  return n;
}

async function parse(res) {
  const body = await res.json().catch(() => null);
  if (!res.ok) throw new Error(body?.message || body?.hint || `Lỗi máy chủ (mã ${res.status}).`);
  return body;
}

/** Cầu nối đọc / ghi dữ liệu cho lib/tabImport.js: đi qua REST với token của người đăng nhập (RLS áp dụng) */
function makeDb(s) {
  const hdr = () => ({ ...KEY_HDR, Authorization: `Bearer ${s.access_token}` });
  return {
    async select(table, cols, eq = {}) {
      const q = [
        `select=${encodeURIComponent(cols)}`,
        ...Object.entries(eq).map(([k, v]) => Array.isArray(v)
          ? `${k}=in.(${v.map((item) => encodeURIComponent(String(item))).join(',')})`
          : `${k}=eq.${encodeURIComponent(String(v))}`)
      ];
      return parse(await fetch(`${CONFIG.url}/rest/v1/${table}?${q.join('&')}`, { headers: hdr() }));
    },
    async rpc(fn, args) {
      return parse(await fetch(`${CONFIG.url}/rest/v1/rpc/${fn}`, { method: 'POST', headers: hdr(), body: JSON.stringify(args) }));
    },
  };
}

async function patchCmd(s, id, cond, fields) {
  const res = await fetch(`${CONFIG.url}/rest/v1/extension_commands?id=eq.${id}${cond}`, {
    method: 'PATCH',
    headers: { ...KEY_HDR, Authorization: `Bearer ${s.access_token}`, Prefer: 'return=representation' },
    body: JSON.stringify({ ...fields, updated_at: new Date().toISOString() }),
  });
  return parse(res);
}

async function expireStale(s) {
  const before = new Date(Date.now() - STALE_MS).toISOString();
  const res = await fetch(`${CONFIG.url}/rest/v1/extension_commands?status=eq.dang_xu_ly&updated_at=lt.${encodeURIComponent(before)}`, {
    method: 'PATCH',
    headers: { ...KEY_HDR, Authorization: `Bearer ${s.access_token}`, Prefer: 'return=minimal' },
    body: JSON.stringify({ status: 'loi', error: 'Máy văn phòng dừng giữa chừng. Gửi lại yêu cầu.', updated_at: new Date().toISOString() }),
  });
  if (!res.ok) throw new Error(`Không dọn được lệnh treo (mã ${res.status}).`);
}

/**
 * Báo "đang trực" để app biết máy này có nhận được lệnh hay không.
 * Không có bước này, lệnh nằm im ở trạng thái 'cho' và app chỉ báo được câu chung chung sau 30 giây.
 * Gọi mỗi vòng kiểm tra hàng đợi (30 giây một lần khi Chrome mở).
 */
async function markAlive(s, error = null) {
  if (!s.tenant_id) {
    // Phiên đăng nhập từ bản tiện ích cũ chưa lưu nhà xe: lấy một lần rồi dùng tiếp
    s.tenant_id = await tenantOf(s.access_token);
    if (s.tenant_id) await setSession(s);
  }
  if (!s.tenant_id) return;
  const ver = globalThis.chrome?.runtime?.getManifest?.()?.version ?? null;
  const res = await fetch(`${CONFIG.url}/rest/v1/extension_agents?on_conflict=tenant_id,user_id`, {
    method: 'POST',
    headers: { ...KEY_HDR, Authorization: `Bearer ${s.access_token}`, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({
      tenant_id: s.tenant_id,
      user_id: s.user_id,
      label: s.account ?? null,
      version: ver,
      last_seen: new Date().toISOString(),
      last_error: error,
    }),
  });
  // Không báo được trạng thái (máy chủ chưa chạy migration, mất mạng) thì bỏ qua:
  // chỉ mất phần báo trạng thái, tuyệt đối không chặn việc nhận lệnh
  if (!res.ok) return;
}

const NHUONG_MS = 15_000;

async function nextCommand(s) {
  const rows = await parse(await fetch(
    `${CONFIG.url}/rest/v1/extension_commands?select=id,kind,hint,created_at&status=eq.cho&order=created_at.asc&limit=1`,
    { headers: { ...KEY_HDR, Authorization: `Bearer ${s.access_token}` } },
  ));
  const cmd = rows?.[0];
  if (!cmd) return null;
  // Nhiều máy cùng cài tiện ích: máy không có tab Vexere nhường lệnh trong NHUONG_MS đầu để máy có tab nhận.
  // Quá thời gian đó mà vẫn không máy nào có tab thì máy nào nhận trước cũng báo lỗi rõ ràng.
  const tuoi = Date.now() - Date.parse(cmd.created_at);
  const nhuong = Number.isFinite(tuoi) && tuoi < NHUONG_MS;
  if (nhuong && !candidateTabs(await chrome.tabs.query({}), hintTab(cmd.hint || 'vexere')).length) return null;
  // Giành quyền: chỉ một máy nhận được (điều kiện status = 'cho')
  const won = await patchCmd(s, cmd.id, '&status=eq.cho', { status: 'dang_xu_ly', claimed_by: s.user_id });
  return won?.length ? cmd : null;
}

const NOT_FOUND = 'Không nhận ra lịch Vexere';

/** Kết quả khi Vexere chưa xếp lịch cho ngày tương lai: bỏ qua, không phải lỗi */
function chuaCoLich(ngay) {
  return { ngay, chua_co_lich: true, khong_huy: true, moi: 0, mo_lai: 0, da_co: 0, bo_sung: 0, cap_nhat: 0,
    can_sua: [], khong_khop: [], loi: [], huy: [], giu_ve: [] };
}

/** Thử lần lượt các tab Vexere (mới dùng gần nhất trước); tab nào có lịch thì nhập. */
async function readAndImport(s, hint, refreshedTabId) {
  const ngay = hintNgay(hint);             // null = hôm nay
  const homNay = todayVn();
  const tuongLai = !!ngay && ngay > homNay;      // chỉ ngày tương lai mới có thể chưa được Vexere công bố đủ lịch
  const allCandidates = candidateTabs(await chrome.tabs.query({}), hintTab(hint));
  const cands = refreshedTabId == null
    ? allCandidates
    : allCandidates.filter((tab) => tab.id === refreshedTabId);
  if (!cands.length) throw fail('no_tab', 'Tab VeXeRe vừa refresh không còn tồn tại hoặc không còn khớp yêu cầu. Dừng, không đọc tab khác.');
  let notFound = null;   // tab mở được nhưng chưa có lịch (giữ lỗi đầu tiên để báo)
  let denied = null;     // tab không cho đọc (trang PDF, cửa hàng...): bỏ qua, thử tab khác
  let failed = null;     // tab lỗi khi đọc: bỏ qua, thử tab khác, báo lỗi gốc nếu không tab nào được
  for (const tab of cands) {
    try {
      // Chờ DOM/SPA ổn định: cần hai lần đọc liên tiếp giống hệt nhau.
      // Nếu parser báo snapshot thiếu, tiếp tục chờ trong giới hạn 20 giây; chưa có thao tác ghi nào xảy ra.
      const end = Date.now() + 20_000;
      let lastText = '';
      let stable = 0;
      let lastError = null;
      while (Date.now() < end) {
        try {
          const read = await readTab(tab, ngay ?? undefined);
          const expectedDate = ngay ?? homNay;
          if (read.pageDate !== expectedDate) {
            throw fail('date_failed', `Tab VeXeRe không xác minh đúng ngày yêu cầu ${expectedDate}; ngày đọc được: ${read.pageDate ?? 'không xác định'}. Không cập nhật TMS.`);
          }
          if (read.allRoutesVerified !== true) {
            throw fail('route_unverified', 'Không xác minh được bộ lọc tất cả tuyến trên tab VeXeRe. Không cập nhật TMS.');
          }
          if (read.paginationDetected === true) {
            throw fail('snapshot_paginated', 'Bảng VeXeRe đang có phân trang hoặc nút tải thêm. Chưa thể chứng minh đã đọc đủ toàn bộ lịch; dừng đồng bộ.');
          }
          if (read.truncated === true) {
            throw fail('snapshot_truncated', 'Snapshot VeXeRe vượt giới hạn đọc an toàn và đã bị cắt bớt. Dừng đồng bộ để tránh thiếu chuyến.');
          }
          if (read.text === lastText) stable++;
          else { lastText = read.text; stable = 1; }
          if (stable >= 2) {
            try {
              return await importNewTrips(read.text, makeDb(s), ngay ?? homNay, { huyChuyenCon: true, requireDateMatch: !!ngay, verifiedDate: read.pageDate });
            } catch (e) {
              if (!String(e?.message ?? '').includes('Dữ liệu Vexere chưa đầy đủ')) throw e;
              lastError = e;
              stable = 0;
            }
          }
        } catch (e) {
          if (e?.code === 'no_table' || e?.code === 'failed') lastError = e;
          else throw e;
        }
        await new Promise((r) => setTimeout(r, 700));
      }
      throw lastError ?? fail('failed', 'Bảng lịch VeXeRe không ổn định hoặc chưa tải đủ trong 20 giây. Không cập nhật TMS.');
    } catch (e) {
      if (tuongLai && (e?.code === 'no_table' || String(e?.message ?? '').startsWith(NOT_FOUND))) return chuaCoLich(ngay);
      if (e?.code === 'denied') { denied ??= e; continue; }
      if (e?.code === 'failed') { failed ??= e; continue; }
      if (!String(e?.message ?? '').startsWith(NOT_FOUND)) throw e;
      notFound ??= e;
    }
  }
  if (!notFound) throw failed ?? denied ?? fail('no_tab', 'Không đọc được tab Vexere nào đang mở.');
  const goc = String(notFound.message).split(' [')[0];
  throw new Error(`${goc} Đã thử ${cands.length} tab Vexere, không tab nào có lịch. [${String(notFound.message).split(' [')[1] ?? ''}`);
}

/** Tải lại các tab Vexere đang mở (dùng khi trang treo / hiện dữ liệu cũ), rồi báo lại danh sách tab */
async function lamMoiTab(hint = 'vexere') {
  const cands = candidateTabs(await chrome.tabs.query({}), hintTab(hint));
  if (!cands.length) throw fail('no_tab', 'Không thấy tab Vexere đang mở trên máy này. Mở trang Vexere rồi thử lại.');
  // Chọn đúng một tab tốt nhất và dùng chính tab đó cho toàn bộ lượt đồng bộ.
  // Không refresh tab A rồi đọc tab B vì có thể lấy nhầm ngày/bộ lọc.
  const selected = cands[0];
  await chrome.tabs.reload(selected.id);
  const end = Date.now() + 20_000;
  let loaded = false;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 500));
    const current = await chrome.tabs.get(selected.id).catch(() => null);
    if (!current) throw fail('no_tab', 'Tab VeXeRe được chọn đã bị đóng. Dừng đồng bộ.');
    if (current.status === 'complete' && !current.discarded) { loaded = true; break; }
  }
  if (!loaded) throw fail('refresh_timeout', 'Tab VeXeRe được chọn chưa tải xong sau 20 giây. Đã dừng, không đọc dữ liệu cũ và không cập nhật TMS.');
  return { lam_moi: 1, tab: [(selected.title ?? 'Vexere').slice(0, 60)], tabId: selected.id };
}

async function handle(s, cmd) {
  try {
    if (cmd.kind === 'lam_moi_tab') {
      const result = await lamMoiTab();
      await patchCmd(s, cmd.id, '', { status: 'xong', result, error: null });
      await log(`Đã làm mới ${result.lam_moi} tab Vexere: ${result.tab.join('; ')}`);
      return;
    }
    // BẮT BUỘC: refresh trang VeXeRe trước khi đọc snapshot để không đồng bộ DOM/dữ liệu cũ.
    const refreshed = await lamMoiTab(cmd.hint || 'vexere');
    // Trang SPA có thể tải bảng lịch sau sự kiện load; chờ thêm để dữ liệu chuyến hoàn tất render.
    await new Promise((resolve) => setTimeout(resolve, 1800));
    const result = await readAndImport(s, cmd.hint || 'vexere', refreshed.tabId);
    result.trang_vexere_da_refresh = true;
    result.so_tab_da_refresh = refreshed.lam_moi;
    // Không báo "xong" nếu còn khác biệt chưa xử lý được: tránh tạo cảm giác TMS đã khớp VeXeRe.
    const hasDiscrepancy = (result.loi?.length ?? 0) > 0 ||
      (result.can_sua?.length ?? 0) > 0 ||
      (result.khong_khop?.length ?? 0) > 0 ||
      (result.giu_ve?.length ?? 0) > 0;
    const status = hasDiscrepancy ? 'loi' : 'xong';
    const error = hasDiscrepancy
      ? 'Đã đọc lịch VeXeRe nhưng chưa xác nhận đồng bộ hoàn tất; còn khác biệt hoặc lỗi cần kiểm tra.'
      : null;
    await patchCmd(s, cmd.id, '', { status, result, error });
    await log(hasDiscrepancy
      ? `Đã refresh VeXeRe. Chưa xác nhận khớp lịch: ${result.loi.length} lỗi, ${result.can_sua.length} chuyến cần sửa, ${result.khong_khop.length} dòng không khớp, ${result.giu_ve.length} chuyến có vé cần đối chiếu.`
      : result.chua_co_lich
        ? `Đã refresh VeXeRe; chưa có lịch ngày ${result.ngay}, bỏ qua.`
        : `Đã refresh VeXeRe. Hoàn tất xử lý: thêm ${result.moi} chuyến, cập nhật ${result.cap_nhat} chuyến, dời giờ ${result.doi_gio} chuyến.`);
  } catch (e) {
    const ver = globalThis.chrome?.runtime?.getManifest?.()?.version ?? '?';
    const text = `${e instanceof Error ? e.message : String(e)} [tiện ích ${ver}]`;
    await patchCmd(s, cmd.id, '', { status: 'loi', error: text });
    await log(`Lệnh lỗi: ${text}`);
  }
}

let busy = false;

/** Một vòng kiểm tra hàng đợi. Gọi định kỳ từ background.js. */
export async function tick() {
  if (busy) return;
  busy = true;
  try {
    const s = await validSession();
    if (!s) return;
    await expireStale(s);
    const cmd = await nextCommand(s);
    // Poll đã đi hết các request REST cần thiết thành công. Xóa thông báo lỗi mạng cũ
    // để popup không tiếp tục hiển thị "Failed to fetch" sau khi kết nối đã phục hồi.
    const previousLog = await getLastLog();
    if (previousLog?.text?.startsWith('Không kiểm tra được hàng đợi:')) {
      await log('Kết nối hàng đợi đã phục hồi; tiện ích đang nghe lệnh bình thường.');
    }
    // Báo trực sau khi đã giành lệnh: máy đang chạy lệnh vẫn tính là đang trực
    await markAlive(s).catch(() => undefined);
    if (cmd) await handle(s, cmd);
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
    await log(`Không kiểm tra được hàng đợi: ${text}`).catch(() => {});
    // Ghi lý do để app báo đúng: máy có bật nhưng đang lỗi (mất mạng, mất quyền, phiên hết hạn)
    const s = await getSession().catch(() => null);
    if (s) await markAlive(s, text).catch(() => undefined);
  } finally {
    busy = false;
  }
}
