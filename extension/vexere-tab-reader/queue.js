// TMS - Đọc lịch từ tab khác: nghe hàng đợi extension_commands và tự thực thi trên máy văn phòng.
// - Đăng nhập bằng tài khoản TMS (popup). Chỉ giữ refresh token trong chrome.storage.local, không có khóa bí mật.
// - Lấy lệnh 'cho' (cũ nhất trước), giành quyền bằng cập nhật có điều kiện (status = 'cho'), đọc tab Vexere,
//   nhập chuyến mới bằng lib/tabImport.js (cùng logic với web), rồi ghi 'xong' hoặc 'loi' kèm kết quả.
// - Lệnh 'dang_xu_ly' quá 10 phút không có kết quả coi như máy đã dừng giữa chừng: đánh dấu 'loi'
//   (10 phút để một lượt đọc nhiều ngày, nhiều tuyến không bị đánh dấu lỗi khi vẫn đang chạy).
import { CONFIG } from './config.js';
import { importNewTrips, todayVn } from './lib/tabImport.js';
import { candidateTabs, readTab, readTickets, readRouteNames, fail, hintNgays, hintTab } from './reader.js';
import { syncVeDoc } from './lib/ticketSync.js';

const SESSION = 'session';
const LAST = 'lastLog';
const STALE_MS = 10 * 60_000;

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
    async select(table, cols, eq) {
      const q = [`select=${encodeURIComponent(cols)}`, ...Object.entries(eq).map(([k, v]) => `${k}=eq.${encodeURIComponent(String(v))}`)];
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

async function nextCommand(s) {
  const rows = await parse(await fetch(
    `${CONFIG.url}/rest/v1/extension_commands?select=id,hint,created_at&status=eq.cho&order=created_at.asc&limit=1`,
    { headers: { ...KEY_HDR, Authorization: `Bearer ${s.access_token}` } },
  ));
  const cmd = rows?.[0];
  if (!cmd) return null;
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

/** Cộng kết quả vé của nhiều ngày */
function sumVe(parts) {
  const ves = parts.map((p) => p.ve).filter(Boolean);
  if (!ves.length) return undefined;
  const tong = (k) => ves.reduce((a, v) => a + (Number(v[k]) || 0), 0);
  return { moi: tong('moi'), cap_nhat: tong('cap_nhat'), huy: tong('huy'), giu_nguyen: tong('giu_nguyen'), bo_qua_xuat_ben: tong('bo_qua_xuat_ben'),
    khong_khop: ves.flatMap((v) => v.khong_khop ?? []), loi: ves.flatMap((v) => v.loi ?? []) };
}

/** Gộp kết quả nhiều ngày thành một kết quả để báo về khung chat */
function gopNgay(parts) {
  const ngays = parts.map((p) => p.ngay).sort();
  const tong = (k) => parts.reduce((a, p) => a + (Number(p[k]) || 0), 0);
  const gom = (k) => parts.flatMap((p) => p[k] ?? []);
  const chua = parts.filter((p) => p.chua_co_lich).map((p) => p.ngay).sort();
  return {
    ngay: ngays[0], ngay_den: ngays[ngays.length - 1], so_ngay: parts.length,
    chua_co_lich: chua.length === parts.length, ngay_chua: chua,
    khong_huy: false, moi: tong('moi'), mo_lai: tong('mo_lai'), da_co: tong('da_co'), bo_sung: tong('bo_sung'), cap_nhat: tong('cap_nhat'),
    can_sua: gom('can_sua'), khong_khop: gom('khong_khop'), loi: gom('loi'), huy: gom('huy'), giu_ve: gom('giu_ve'),
    ve: sumVe(parts),
  };
}

/** Thử lần lượt các tab Vexere (mới dùng gần nhất trước) cho một ngày (null = hôm nay). */
async function readAndImport(s, hint) {
  const ngays = hintNgays(hint);
  if (ngays.length <= 1) return readOneDay(s, hint, ngays[0] ?? null);
  // Nhiều ngày: đọc lần lượt; lỗi của một ngày không dừng các ngày còn lại (trừ lỗi phiên / không có tab)
  const parts = [];
  for (const n of ngays) {
    try {
      parts.push(await readOneDay(s, hint, n));
    } catch (e) {
      if (e?.code === 'login' || e?.code === 'no_tab' || e?.code === 'internal_page') throw e;
      parts.push({ ngay: n, loi: [`${n}: ${String(e?.message ?? e).split(' [')[0]}`] });
    }
  }
  return gopNgay(parts);
}

const DUNG_CA = new Set(['login', 'date_failed', 'no_tab', 'internal_page']);

/** Đọc lịch của mọi tuyến trong ô tuyến Vexere rồi gộp chữ (một tuyến lỗi thì bỏ qua tuyến đó, trừ lỗi dừng cả ngày). */
async function readAllRoutes(tab, ngay) {
  const names = await readRouteNames(tab);
  if (!names.length) return readTab(tab, ngay);     // trang không có ô tuyến dạng danh sách: đọc một lần
  const texts = [];
  let tables = 0;
  let loi = null;
  for (const ten of names) {
    try {
      const r = await readTab(tab, ngay, ten);
      texts.push(r.text);
      tables += r.tables ?? 0;
    } catch (e) {
      if (DUNG_CA.has(e?.code)) throw e;
      loi ??= e;                              // tuyến này không có lịch / lỗi khác: tiếp tục tuyến sau
    }
  }
  if (!texts.length) throw loi ?? fail('no_table', 'Không tuyến nào có bảng lịch.');
  return { text: texts.join('\n'), tables, title: tab.title ?? '', url: tab.url ?? '' };
}

/** Đọc vé của mọi tuyến trong ô tuyến Vexere, gộp các chuyến. */
async function readAllTickets(tab, ngay) {
  const names = await readRouteNames(tab);
  if (!names.length) return readTickets(tab, ngay);
  const trips = [];
  let loi = null;
  for (const ten of names) {
    try {
      const doc = await readTickets(tab, ngay, ten);
      trips.push(...(doc.trips ?? []));
    } catch (e) {
      if (DUNG_CA.has(e?.code)) throw e;
      loi ??= e;
    }
  }
  if (!trips.length && loi) throw loi;
  return { trips };
}

/** Đồng bộ vé của các chuyến trong ngày từ tab Hành khách (đọc tab rồi đối chiếu với TMS). */
async function syncVeNgay(s, tab, ngay) {
  const doc = await readAllTickets(tab, ngay);
  return syncVeDoc(makeDb(s), doc, ngay);
}

async function readOneDay(s, hint, ngay) {
  const homNay = todayVn();
  const tuongLai = !!ngay && ngay !== homNay;   // ngày sau hôm nay: Vexere chưa xếp lịch thì bỏ qua
  const cands = candidateTabs(await chrome.tabs.query({}), hintTab(hint));
  if (!cands.length) throw fail('no_tab', 'Không thấy tab Vexere đang mở trên máy này. Mở trang Vexere (đúng ngày, có bảng lịch) rồi thử lại.');
  let notFound = null;   // tab mở được nhưng chưa có lịch (giữ lỗi đầu tiên để báo)
  let denied = null;     // tab không cho đọc (trang PDF, cửa hàng...): bỏ qua, thử tab khác
  let failed = null;     // tab lỗi khi đọc: bỏ qua, thử tab khác, báo lỗi gốc nếu không tab nào được
  for (const tab of cands) {
    try {
      const read = await readAllRoutes(tab, ngay ?? undefined);
      // Vexere là chuẩn cho mọi ngày: chuyến không còn trên Vexere (chưa có vé) được hủy; chuyến đã xuất bến thì khóa
      const ket = await importNewTrips(read.text, makeDb(s), ngay ?? homNay);
      // Vé của từng chuyến trong ngày (tab Hành khách). Lỗi đọc vé không làm hỏng kết quả lịch.
      ket.ve = await syncVeNgay(s, tab, ngay ?? homNay)
        .catch((e) => ({ moi: 0, cap_nhat: 0, huy: 0, giu_nguyen: 0, bo_qua_xuat_ben: 0, khong_khop: [], loi: [`Vé: ${String(e?.message ?? e).split(' [')[0]}`] }));
      return ket;
    } catch (e) {
      if (tuongLai && (e?.code === 'no_table' || String(e?.message ?? '').startsWith(NOT_FOUND))) return chuaCoLich(ngay);
      if (e?.code === 'denied') { denied ??= e; continue; }
      if (e?.code === 'failed') { failed ??= e; continue; }
      if (!String(e?.message ?? '').startsWith(NOT_FOUND)) throw e;   // lỗi khác (hết phiên, đổi ngày...) thì dừng
      notFound ??= e;
    }
  }
  if (!notFound) throw failed ?? denied ?? fail('no_tab', 'Không đọc được tab Vexere nào đang mở.');
  const goc = String(notFound.message).split(' [')[0];
  throw new Error(`${goc} Đã thử ${cands.length} tab Vexere, không tab nào có lịch. [${String(notFound.message).split(' [')[1] ?? ''}`);
}

async function handle(s, cmd) {
  try {
    const result = await readAndImport(s, cmd.hint || 'vexere');
    await patchCmd(s, cmd.id, '', { status: 'xong', result, error: null });
    await log(result.chua_co_lich
      ? `Lệnh xong: Vexere chưa có lịch ngày ${result.ngay}, bỏ qua.`
      : `Lệnh xong: thêm ${result.moi} chuyến, bỏ qua ${result.da_co} chuyến đã có, cần sửa tay ${result.can_sua.length}.`
        + (result.ve ? ` Vé: thêm ${result.ve.moi}, cập nhật ${result.ve.cap_nhat}, hủy ${result.ve.huy}, lỗi ${result.ve.loi.length}.` : ''));
  } catch (e) {
    const text = e instanceof Error ? e.message : String(e);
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
    if (cmd) await handle(s, cmd);
  } catch (e) {
    await log(`Không kiểm tra được hàng đợi: ${e instanceof Error ? e.message : String(e)}`).catch(() => {});
  } finally {
    busy = false;
  }
}
