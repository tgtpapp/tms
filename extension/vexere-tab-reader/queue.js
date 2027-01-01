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
export function postgrestFilter(key, value) {
  if (Array.isArray(value)) {
    const values = value.map((item) => encodeURIComponent(String(item))).join(',');
    return `${key}=in.(${values})`;
  }
  return `${key}=eq.${encodeURIComponent(String(value))}`;
}

/** Cầu nối đọc / ghi dữ liệu cho lib/tabImport.js: mảng phải dùng PostgREST in.(...), không phải eq. */
function makeDb(s) {
  const hdr = () => ({ ...KEY_HDR, Authorization: `Bearer ${s.access_token}` });
  return {
    async select(table, cols, eq = {}) {
      const q = [`select=${encodeURIComponent(cols)}`, ...Object.entries(eq).map(([k, v]) => postgrestFilter(k, v))];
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
async function readAndImport(s, hint) {
  const ngay = hintNgay(hint);             // null = hôm nay
  const homNay = todayVn();
  const tuongLai = !!ngay && ngay > homNay;   // ngày sau hôm nay: Vexere chưa xếp lịch thì bỏ qua
  const cands = candidateTabs(await chrome.tabs.query({}), hintTab(hint));
  if (!cands.length) throw fail('no_tab', 'Không thấy tab Vexere đang mở trên máy này. Mở trang Vexere (đúng ngày, có bảng lịch) rồi thử lại.');
  let notFound = null;   // tab mở được nhưng chưa có lịch (giữ lỗi đầu tiên để báo)
  let denied = null;     // tab không cho đọc (trang PDF, cửa hàng...): bỏ qua, thử tab khác
  let failed = null;     // tab lỗi khi đọc: bỏ qua, thử tab khác, báo lỗi gốc nếu không tab nào được
  for (const tab of cands) {
    try {
      const read = await readTab(tab, ngay ?? undefined);
      const ngayCanDoc = ngay ?? homNay;
      if (read.complete !== true || read.pageDate !== ngayCanDoc || read.allRoutesVerified !== true) {
        throw fail('incomplete', 'Bản đọc VeXeRe chưa xác minh đầy đủ ngày, tất cả tuyến và các trang lịch; không ghi dữ liệu TMS.');
      }
      // Ngày tương lai chỉ cập nhật những chuyến đã đọc; ngày hiện tại/quá khứ mới xét chuyến không còn trên nguồn.
      return await importNewTrips(read.text, makeDb(s), ngayCanDoc, {
        huyChuyenCon: !tuongLai, requireDateMatch: true, verifiedDate: read.pageDate,
      });
    } catch (e) {
      if (e?.code === 'no_table' || String(e?.message ?? '').startsWith(NOT_FOUND)) { notFound ??= e; continue; }
      if (e?.code === 'denied') { denied ??= e; continue; }
      if (e?.code === 'failed') { failed ??= e; continue; }
      if (!String(e?.message ?? '').startsWith(NOT_FOUND)) throw e;   // lỗi khác (hết phiên, đổi ngày...) thì dừng
      notFound ??= e;
    }
  }
  if (!notFound) throw failed ?? denied ?? fail('no_tab', 'Không đọc được tab Vexere nào đang mở.');
  if (tuongLai && !failed && !denied) return chuaCoLich(ngay);
  const goc = String(notFound.message).split(' [')[0];
  throw new Error(`${goc} Đã thử ${cands.length} tab Vexere, không tab nào có lịch. [${String(notFound.message).split(' [')[1] ?? ''}`);
}

/** Tải lại các tab Vexere đang mở (dùng khi trang treo / hiện dữ liệu cũ), rồi báo lại danh sách tab */
async function lamMoiTab() {
  const cands = candidateTabs(await chrome.tabs.query({}), 'vexere');
  if (!cands.length) throw fail('no_tab', 'Không thấy tab Vexere đang mở trên máy này. Mở trang Vexere rồi thử lại.');
  const daLam = [];
  for (const t of cands.slice(0, 2)) {
    await chrome.tabs.reload(t.id);
    daLam.push((t.title ?? 'Vexere').slice(0, 60));
  }
  // Chờ trang tải xong (tối đa 20 giây) để lệnh sau đọc được ngay
  const end = Date.now() + 20_000;
  while (Date.now() < end) {
    await new Promise((r) => setTimeout(r, 500));
    const now = await chrome.tabs.query({});
    if (cands.every((c) => now.find((n) => n.id === c.id)?.status === 'complete')) break;
  }
  return { lam_moi: daLam.length, tab: daLam };
}

async function handle(s, cmd) {
  try {
    if (cmd.kind === 'lam_moi_tab') {
      const result = await lamMoiTab();
      await patchCmd(s, cmd.id, '', { status: 'xong', result, error: null });
      await log(`Đã làm mới ${result.lam_moi} tab Vexere: ${result.tab.join('; ')}`);
      return;
    }
    const result = await readAndImport(s, cmd.hint || 'vexere');
    await patchCmd(s, cmd.id, '', { status: 'xong', result, error: null });
    await log(result.chua_co_lich
      ? `Lệnh xong: Vexere chưa có lịch ngày ${result.ngay}, bỏ qua.`
      : result.loi?.length
        ? `Lệnh xong nhưng CHƯA HOÀN TẤT (không tính là đã cập nhật): ${result.loi.length} lỗi — ${result.loi[0]}`
        : `Lệnh xong: thêm ${result.moi} chuyến, bỏ qua ${result.da_co} chuyến đã có, cần sửa tay ${result.can_sua.length}.`);
  } catch (e) {
    const ver = globalThis.chrome?.runtime?.getManifest?.()?.version ?? '?';
    const text = `${e instanceof Error ? e.message : String(e)} [tiện ích ${ver}]`;
    await patchCmd(s, cmd.id, '', { status: 'loi', error: text });
    await log(`Lệnh lỗi: ${text}`);
  }
}


// Auto sync có state/lock/log riêng, không dùng chung queue command hay luồng clipboard Ctrl+A/C/V.
const AUTO_SNAPSHOTS = 'autoSnapshots';
const AUTO_LAST = 'autoLastLog';
const autoInFlight = new Set();
const autoPending = new Map();
function snapshotFingerprint(text, date) {
  const value = `${date}|${String(text ?? '')}`;
  let hash = 2166136261;
  for (let i = 0; i < value.length; i++) { hash ^= value.charCodeAt(i); hash = Math.imul(hash, 16777619); }
  return (hash >>> 0).toString(16);
}

async function autoLog(text) {
  await chrome.storage.local.set({ [AUTO_LAST]: { at: new Date().toISOString(), text } });
}
export async function getAutoLastLog() {
  return (await chrome.storage.local.get(AUTO_LAST))[AUTO_LAST] ?? null;
}

/** Đồng bộ tự động một tab Vexere sau khi watcher phát hiện DOM ổn định. */
export async function autoSyncFromTab(tabId, signature) {
  if (!Number.isInteger(tabId) || !signature) return;
  if (autoInFlight.has(tabId)) { autoPending.set(tabId, signature); return; }
  autoInFlight.add(tabId);
  try {
    const s = await validSession();
    if (!s) {
      await autoLog('Tự động đang chờ đăng nhập tiện ích; luồng Ctrl+A/C/V không bị ảnh hưởng.');
      return;
    }
    const tab = await chrome.tabs.get(tabId).catch(() => null);
    if (!tab || !/(^|\.)vexere\.com$/i.test(new URL(tab.url ?? '').hostname)) return;
    const ngay = todayVn();
    const read = await readTab(tab, ngay, { passive: true });
    if (read.complete !== true || read.pageDate !== ngay || read.allRoutesVerified !== true) {
      throw fail('incomplete', 'Tự động dừng: snapshot Vexere chưa xác minh đầy đủ ngày, tất cả tuyến và phân trang.');
    }
    const saved = (await chrome.storage.local.get(AUTO_SNAPSHOTS))[AUTO_SNAPSHOTS] ?? {};
    const snapshotKey = snapshotFingerprint(read.text, ngay);
    if (saved[String(tabId)] === snapshotKey) return;
    const result = await importNewTrips(read.text, makeDb(s), ngay, {
      huyChuyenCon: true, requireDateMatch: true, verifiedDate: read.pageDate,
    });
    if (result?.loi?.length) {
      await autoLog(`Tự động cập nhật một phần: ${result.loi.length} lỗi — ${result.loi[0]}. Ctrl+A/C/V vẫn độc lập.`);
      return; // Không đánh dấu fingerprint đã xử lý; lần thay đổi kế tiếp có thể thử lại.
    }
    await chrome.storage.local.set({ [AUTO_SNAPSHOTS]: { ...saved, [String(tabId)]: snapshotKey } });
    await autoLog(result?.chua_co_lich
      ? `Tự động: Vexere chưa có lịch ngày ${ngay}; không ghi dữ liệu.`
      : `Tự động đồng bộ xong ngày ${ngay}: thêm ${result?.moi ?? 0}, cập nhật ${result?.cap_nhat ?? 0}, bỏ qua ${result?.da_co ?? 0} chuyến.`);
  } catch (e) {
    await autoLog(`Tự động dừng an toàn: ${e instanceof Error ? e.message : String(e)}. Ctrl+A/C/V vẫn độc lập.`);
  } finally {
    autoInFlight.delete(tabId);
    const pending = autoPending.get(tabId);
    if (pending) {
      autoPending.delete(tabId);
      setTimeout(() => { void autoSyncFromTab(tabId, pending); }, 0);
    }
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
