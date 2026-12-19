// Kiểm thử queue.js với chrome và fetch giả. Chạy từ thư mục extension/vexere-tab-reader: node --experimental-default-type=module test/queue.test.mjs
import assert from 'node:assert/strict';
const EXT = new URL('..', import.meta.url).pathname;
const store = {};
const patches = [];
const rpcs = [];
let claimWins = true;
let refreshStatus = 200;
let tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere - Điều hành', lastAccessed: 1 }];
let extra = 0;
let syncedTrip = null;
let syncedCrew = [];
const TODAY_ISO = new Date().toLocaleDateString('sv-SE', { timeZone: 'Asia/Ho_Chi_Minh' });
const TODAY_TEXT = TODAY_ISO.split('-').reverse().join('/');
const MENU_ONLY = 'Đặt vé Vé online QL XB QL Bán vé Báo cáo Kh.Hàng Nhân sự QL Xe Công nợ Cài đặt Mới Vexere Camp Thúc đẩy vé bán Hỗ trợ Góp ý Giới thiệu Vexere. '.repeat(3);
const SAMPLE = [
  TODAY_TEXT, '1 Chuyến (0 Hủy)', 'BX Miền Đông - Đà Lạt', 'Chọn loại xe', '06:00', '60F-004.05', 'Nguyễn Văn A',
  'Ghế ngồi 16 chỗ', '100% (16 vé)',
].join('\n');

globalThis.chrome = {
  storage: { local: {
    async get(k) { return typeof k === 'string' ? (k in store ? { [k]: store[k] } : {}) : {}; },
    async set(o) { Object.assign(store, o); },
    async remove(k) { delete store[k]; },
  } },
  tabs: { async query() { return tabs; } },
  scripting: { async executeScript({ target, files, func, args }) {
    if (files) return [{}];
    if (target?.tabId === 6) return [{ result: { text: MENU_ONLY, tables: 0, title: 'x', url: 'y' } }];
    if (target?.tabId === 7) throw new Error('Cannot access contents of the page');   // trang không cho chèn mã
    if (target?.tabId === 8) throw new Error('Lỗi lạ 123');                             // lỗi khác khi đọc
    return [{ result: { text: SAMPLE, tablesText: SAMPLE, tables: 1, title: 'x', url: 'y', complete: true, pageDate: args?.[0] || TODAY_ISO, allRoutesVerified: true, paginationDetected: false, pageCount: 1 } }];
  } },
};

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { 'Content-Type': 'application/json' } });
globalThis.fetch = async (url, opt = {}) => {
  const u = new URL(url); const m = opt.method || 'GET'; const body = opt.body ? JSON.parse(opt.body) : null;
  if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') {
    globalThis.lastEmail = body.email;
    if (body.password !== 'dung') return json({ message: 'bad' }, 400);
    return json({ access_token: 'A1', refresh_token: 'R1', expires_in: 3600, user: { id: 'u1' }, _email: body.email });
  }
  if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token') {
    if (refreshStatus !== 200) return json({ message: 'gone' }, refreshStatus);
    return json({ access_token: 'A2', refresh_token: 'R2', expires_in: 3600 });
  }
  if (u.pathname === '/rest/v1/extension_commands' && m === 'GET') {
    const kinds = u.searchParams.get('kind') || '';
    const kind = store.__kind || 'doc_lich_tab';
    const allowed = !kinds || kinds.includes(kind);
    return json(store.__pending && allowed ? [{ id: 'c1', kind, hint: store.__hint || 'vexere', created_at: store.__created ?? 'x' }] : []);
  }
  if (u.pathname === '/rest/v1/extension_commands' && m === 'PATCH') {
    patches.push({ q: u.search, body });
    if (u.searchParams.get('status') === 'eq.dang_xu_ly' && u.searchParams.get('updated_at')?.startsWith('lt.')) return new Response(null, { status: 204 });
    if (u.searchParams.get('status') === 'eq.cho') return json(claimWins ? [{ id: 'c1' }] : []);
    return json([{ id: 'c1' }]);
  }
  if (u.pathname.startsWith('/rest/v1/rpc/')) {
    const fn = u.pathname.split('/').pop(); rpcs.push(fn);
    if (fn === 'add_extra_trip') return json(`new-${++extra}`);
    if (fn === 'sync_vexere_day') {
      const add = body.p_adds?.[0];
      if (add) {
        syncedTrip = { id: 'new-1', route_id: add.route_id, direction: add.direction, depart_at: new Date(`${body.p_service_date}T${add.depart_time}:00+07:00`).toISOString(), arrive_at: new Date(Date.parse(`${body.p_service_date}T${add.depart_time}:00+07:00`) + 7200000).toISOString(), vehicle_id: add.vehicle_id, status: 'mo', departed_at: null };
        syncedCrew = add.driver1 ? [{ trip_id: 'new-1', staff_id: add.driver1 }] : [];
      }
      return json({ atomic: true, service_date: body.p_service_date, created_trip_ids: add ? ['new-1'] : [], reopened_trip_ids: [], assignment_results: [] });
    }
    if (fn === 'import_schedule') return json(body.p_rows.map((r) => ({ trip_id: r.trip_id, ok: true })));
    return json({ message: 'lạ' }, 404);
  }
  if (u.pathname.startsWith('/rest/v1/')) {
    const t = u.pathname.split('/').pop();
    if (t === 'routes') return json([{ id: 'r1', name: 'Miền Đông - Đà Lạt', name_ve: null }]);
    if (t === 'trips') { const rows = syncedTrip ? [syncedTrip] : []; syncedTrip = null; return json(rows); }
    if (t === 'vehicles') return json([{ id: 'v1', plate: '60F-004.05' }]);
    if (t === 'staff_members') return json([{ id: 's1', full_name: 'Nguyễn Văn A', position: 'lai_xe' }]);
    if (t === 'trip_crew') { const rows = syncedCrew; syncedCrew = []; return json(rows); }
  }
  throw new Error('không mock: ' + m + ' ' + url);
};

const q = await import(new URL('queue.js', 'file://' + EXT));
let pass = 0; const ok = (name) => { pass++; console.log('ok -', name); };

// 1. Đăng nhập bằng SĐT: email ghép đúng cách web dùng
let s = await q.signIn('Thinh-Phat', ' 090 123 4567 ', 'dung');
assert.equal(s.user_id, 'u1'); assert.equal(store.session.access_token, 'A1');
assert.equal(globalThis.lastEmail, '0901234567.thinh-phat@login.tms.invalid');
ok('đăng nhập SĐT lưu phiên');

// 2. Sai mật khẩu: thông báo tiếng Việt
await assert.rejects(q.signIn('thinh-phat', '0901234567', 'sai'), /Sai mã nhà xe, số điện thoại hoặc mật khẩu/);
ok('sai mật khẩu báo tiếng Việt');

// 3. Email trực tiếp
s = await q.signIn('', 'a@b.vn', 'dung'); assert.equal(s.account, 'a@b.vn');
ok('đăng nhập bằng email');

// 4. Lệnh chờ: giành được, đọc, nhập, ghi xong
s = await q.signIn('thinh-phat', '0901234567', 'dung');
store.__pending = true; patches.length = 0; rpcs.length = 0;
await q.tick();
assert.ok(patches.some((p) => p.q.includes('kind=in.(doc_lich_tab,lam_moi_tab,ai_read_vexere)') && p.q.includes('updated_at=lt.')), 'dọn lệnh treo theo đúng các loại lệnh của hàng đợi');
const fin = patches.find((p) => p.body.status === 'xong');
assert.ok(fin, 'phải ghi xong; patches=' + JSON.stringify(patches) + '; log=' + JSON.stringify(store.lastLog)); assert.equal(fin.body.result.moi, 1); assert.ok(rpcs.includes('sync_vexere_day'));
assert.ok(patches.some((p) => p.body.status === 'dang_xu_ly' && p.body.claimed_by === 'u1'));
ok('nhận lệnh → đang xử lý → xong với kết quả');

// 4b. Nhiều tab Vexere: tab mới nhất chỉ có menu, tab cũ có lịch → vẫn nhập được
tabs = [
  { id: 5, url: 'https://nhaxe.vexere.com/bus-management-ver2', title: 'Điều hành xe', lastAccessed: 1 },
  { id: 6, url: 'https://nhaxe.vexere.com/ve-online', title: 'Vé online', lastAccessed: 9 },
];
claimWins = true; store.__pending = true; patches.length = 0; rpcs.length = 0;
await q.tick();
const fin2 = patches.find((p) => p.body.status === 'xong');
assert.ok(fin2, 'tab có lịch phải được dùng khi tab mới hơn chỉ có menu');
assert.equal(fin2.body.result.moi, 1);
ok('nhiều tab Vexere: bỏ tab chỉ có menu, nhập từ tab có lịch');
tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere - Điều hành', lastAccessed: 1 }];

// 4c. Tab mới nhất là trang tìm kiếm có chữ "vexere" nhưng không cho chèn mã: bỏ qua, vẫn đọc tab Vexere có lịch
tabs = [
  { id: 7, url: 'https://nhaxe.vexere.com/bao-cao-trang-pdf', title: 'Báo cáo Vexere', lastAccessed: 99 },
  { id: 5, url: 'https://nhaxe.vexere.com/bus-management-ver2', title: 'Điều hành xe', lastAccessed: 1 },
];
claimWins = true; store.__pending = true; patches.length = 0; rpcs.length = 0;
await q.tick();
const finNgay = patches.find((p) => p.body.status === 'xong');
assert.ok(finNgay, 'tab bị chặn phải được bỏ qua, tab Vexere có lịch phải được dùng');
assert.equal(finNgay.body.result.moi, 1);
ok('tab không cho đọc (denied): bỏ qua, thử tab Vexere khác');
tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere - Điều hành', lastAccessed: 1 }];

// 4d. Tab lỗi khác (không phải bị chặn): bỏ qua, vẫn đọc tab Vexere có lịch
tabs = [
  { id: 8, url: 'https://nhaxe.vexere.com/loi', title: 'Vexere lỗi', lastAccessed: 99 },
  { id: 5, url: 'https://nhaxe.vexere.com/bus-management-ver2', title: 'Điều hành xe', lastAccessed: 1 },
];
claimWins = true; store.__pending = true; patches.length = 0; rpcs.length = 0;
await q.tick();
const fin4 = patches.find((p) => p.body.status === 'xong');
assert.ok(fin4, 'tab lỗi phải được bỏ qua, tab có lịch phải được dùng');
ok('tab lỗi khác: bỏ qua, vẫn đọc tab có lịch');
// 4e. Chỉ có tab lỗi: báo đúng lỗi gốc, không báo chung chung
tabs = [{ id: 8, url: 'https://nhaxe.vexere.com/loi', title: 'Vexere lỗi', lastAccessed: 99 }];
store.__pending = true; patches.length = 0;
await q.tick();
const err4 = patches.find((p) => p.body.status === 'loi' && p.q === '?id=eq.c1');
assert.ok(err4 && /Lỗi lạ 123/.test(err4.body.error), 'phải báo đúng lỗi gốc: ' + (err4?.body.error ?? ''));
ok('chỉ có tab lỗi: báo đúng lỗi gốc');
tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere - Điều hành', lastAccessed: 1 }];

// 4f. Lệnh AI đọc chỉ dùng hàng đợi chung, trả snapshot và tuyệt đối không gọi RPC nhập lịch
s = await q.signIn('thinh-phat', '0901234567', 'dung');
store.aiReadEnabled = true;
store.__pending = true; store.__kind = 'ai_read_vexere'; store.__hint = 'vexere ngay:' + TODAY_ISO;
patches.length = 0; rpcs.length = 0;
await q.tick();
const aiResult = patches.find((p) => p.body.status === 'xong' && p.body.result?.mode === 'read_only');
assert.ok(aiResult, 'AI phải trả snapshot chỉ đọc: ' + JSON.stringify(patches));
assert.equal(aiResult.body.result.page_date, TODAY_ISO);
assert.equal(aiResult.body.result.all_routes_verified, true);
assert.equal(rpcs.length, 0, 'AI đọc tuyệt đối không gọi RPC nghiệp vụ');
assert.ok(!patches.some((p) => p.body.result?.moi !== undefined), 'AI không trả kết quả nhập chuyến');
store.__kind = 'doc_lich_tab'; store.__hint = null; store.__pending = false;
delete store.aiReadEnabled;
ok('AI đọc qua hàng đợi chung: trả snapshot, không gọi RPC / import');

// 4g. Mặc định tắt: máy không được claim lệnh AI; để máy đã bật AI nhận xử lý
store.__pending = true; store.__kind = 'ai_read_vexere'; patches.length = 0; rpcs.length = 0;
await q.tick();
assert.ok(!patches.some((p) => p.q.includes('status=eq.cho')), 'máy tắt AI không được claim lệnh AI');
assert.ok(!patches.some((p) => p.q === '?id=eq.c1' && p.body.status === 'loi'), 'không được đánh dấu lỗi lệnh AI');
assert.equal(rpcs.length, 0);
store.__kind = 'doc_lich_tab'; store.__pending = false;
ok('AI mặc định tắt: nhường lệnh AI, không claim hoặc làm lỗi lệnh');

// 5. Máy khác đã giành lệnh: không đọc, không nhập
claimWins = false; patches.length = 0; rpcs.length = 0;
await q.tick();
assert.equal(rpcs.length, 0); assert.equal(patches.filter((p) => p.body.status === 'xong').length, 0);
claimWins = true;
ok('lệnh đã bị máy khác giành: bỏ qua');

// 6. Không có tab Vexere: ghi loi kèm lý do
tabs = []; store.__pending = true; patches.length = 0;
await q.tick();
const err = patches.find((p) => p.body.status === 'loi' && p.q === '?id=eq.c1');
assert.ok(err && /Không thấy tab Vexere đang mở/.test(err.body.error));
tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere', lastAccessed: 1 }];
ok('không có tab: ghi lỗi tiếng Việt');

// 7. Phiên sắp hết hạn: làm mới bằng refresh token
store.session.expires_at = Date.now() - 1000;
store.__pending = false; patches.length = 0;
await q.tick();
assert.equal(store.session.access_token, 'A2'); assert.equal(store.session.refresh_token, 'R2');
ok('làm mới phiên khi hết hạn');

// 8. Refresh bị từ chối: xóa phiên, ghi nhật ký, không đọc lệnh
store.session.expires_at = Date.now() - 1000; refreshStatus = 400;
await q.tick();
assert.equal(store.session, undefined);
assert.match(store.lastLog.text, /đăng nhập lại/);
refreshStatus = 200;
ok('refresh bị từ chối: xóa phiên, báo đăng nhập lại');

// 9. Đăng xuất
s = await q.signIn('thinh-phat', '0901234567', 'dung');
await q.signOut(); assert.equal(store.session, undefined);
ok('đăng xuất xóa phiên');

// 10. Không có phiên: tick không gọi mạng
const before = patches.length; await q.tick(); assert.equal(patches.length, before);
ok('không phiên: không làm gì');

// 11. Ngày sau hôm nay mà Vexere chưa xếp lịch (trang chỉ có menu): bỏ qua, ghi xong với chua_co_lich, không báo lỗi
tabs = [{ id: 6, url: 'https://nhaxe.vexere.com/bus-management-ver2', title: 'Điều hành xe', lastAccessed: 1 }];
s = await q.signIn('thinh-phat', '0901234567', 'dung');
store.__pending = true; store.__hint = 'vexere ngay:2099-01-01'; patches.length = 0; rpcs.length = 0;
await q.tick();
const finTuongLai = patches.find((p) => p.body.status === 'xong');
assert.ok(finTuongLai, 'ngày tương lai chưa có lịch phải ghi xong, không lỗi');
assert.equal(finTuongLai.body.result.chua_co_lich, true); assert.equal(finTuongLai.body.result.moi, 0);
assert.equal(patches.some((p) => p.q === '?id=eq.c1' && p.body.status === 'loi'), false);
assert.equal(rpcs.length, 0, 'không ghi chuyến nào');
store.__hint = null;
ok('ngày tương lai chưa có lịch: bỏ qua, không lỗi');
tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere - Điều hành', lastAccessed: 1 }];

// 5. Nhiều máy cùng cài tiện ích: máy KHÔNG có tab Vexere không giành lệnh (để máy có tab nhận)
tabs = [{ id: 9, url: 'https://example.com/tin-tuc', title: 'Tin tức', lastAccessed: 1 }];
store.__pending = true; store.__created = new Date().toISOString(); patches.length = 0; rpcs.length = 0;
await q.tick();
assert.ok(!patches.some((p) => p.q.includes('status=eq.cho')), 'không được giành lệnh khi không có tab Vexere');
assert.equal(rpcs.length, 0);
ok('máy không có tab Vexere: nhường lệnh trong 15 giây đầu');
// 5b. Lệnh đã quá 15 giây mà vẫn không có tab: máy này giành và báo lỗi rõ ràng
store.__created = new Date(Date.now() - 60_000).toISOString(); patches.length = 0;
await q.tick();
const err5b = patches.find((p) => p.body.status === 'loi' && p.q === '?id=eq.c1');
assert.ok(err5b && /Không thấy tab Vexere đang mở/.test(err5b.body.error), 'phải báo lỗi rõ ràng sau thời gian nhường');
store.__created = null;
ok('quá thời gian nhường: nhận và báo lỗi rõ ràng');
tabs = [{ id: 5, url: 'https://vexere.com/dieu-hanh', title: 'Vexere - Điều hành', lastAccessed: 1 }];

console.log(`\nTổng: ${pass} ca đạt`);
