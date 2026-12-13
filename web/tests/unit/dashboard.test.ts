// Kiểm thử Dashboard Premium: logic thuần + cam kết chỉ đọc + phân quyền.
//
// Lưu ý về cách kiểm: các ca ở đây gọi thẳng hàm thuần (không mock hệ thống).
// Ca "chỉ đọc" đọc mã nguồn lớp dữ liệu để chứng minh không gọi RPC ghi nào.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  DASH_PERM, DASH_RPC, PERIODS, SECTIONS, asReport, alertTotal, buildAlerts, chartPoints,
  classifyError, clock, dashCapabilities, dataOf, firstName, fmtMoney, fmtNum, greeting,
  hasAnyDashboardData, longDate, pct, periodRange, shortDay, sourceNote, sparkGeometry, sparkPath,
  visibleSections, type SalesReport, type TransportReport,
} from '../../src/lib/dashboardLogic.ts';

// ------------------------------------------------------------------ Khoảng thời gian

test('khoảng ngày tính đúng theo từng kỳ', () => {
  const now = new Date(2026, 11, 5); // 05/12/2026 (giờ địa phương)
  assert.deepEqual(periodRange('hom_nay', now), { from: '2026-12-05', to: '2026-12-05' });
  assert.deepEqual(periodRange('7_ngay', now), { from: '2026-11-29', to: '2026-12-05' });
  assert.deepEqual(periodRange('30_ngay', now), { from: '2026-11-06', to: '2026-12-05' });
  assert.deepEqual(periodRange('thang_nay', now), { from: '2026-12-01', to: '2026-12-05' });
});

test('mọi kỳ đều nằm trong giới hạn 400 ngày của report_sales / report_transport', () => {
  const now = new Date(2026, 11, 5);
  for (const p of PERIODS) {
    const { from, to } = periodRange(p.id, now);
    const days = (Date.parse(to) - Date.parse(from)) / 86_400_000;
    assert.ok(days <= 400, `${p.id} vượt 400 ngày`);
    assert.ok(days >= 0, `${p.id} có khoảng âm`);
  }
});

test('qua năm mới vẫn tính đúng (không lỗi múi giờ)', () => {
  const now = new Date(2027, 0, 2);
  assert.deepEqual(periodRange('7_ngay', now), { from: '2026-12-27', to: '2027-01-02' });
  assert.deepEqual(periodRange('thang_nay', now), { from: '2027-01-01', to: '2027-01-02' });
});

// ------------------------------------------------------------------ Định dạng số

test('thiếu dữ liệu hiện "—", không hiện 0 giả', () => {
  for (const v of [null, undefined, '', Number.NaN, Infinity]) {
    assert.equal(fmtNum(v), '—');
    assert.equal(fmtMoney(v), '—');
  }
  assert.equal(fmtNum(0), '0', 'số 0 thật thì phải hiện 0');
  assert.equal(fmtMoney(0), '0 đ');
});

test('định dạng tiền rút gọn đúng bậc', () => {
  assert.equal(fmtMoney(999), '999 đ');
  assert.equal(fmtMoney(12_500), '12.500 đ');
  assert.equal(fmtMoney(2_500_000), '2,5 tr');
  assert.equal(fmtMoney(1_250_000_000), '1,25 tỷ');
});

test('phần trăm không chia cho 0 và luôn kẹp 0..100', () => {
  assert.equal(pct(0, 0), '—');
  assert.equal(pct(50, 0), '—');
  assert.equal(pct(48, 96), '50%');
  assert.equal(pct(200, 100), '100%', 'vượt sức chứa phải kẹp lại, không hiện 200%');
  assert.equal(pct(-5, 100), '0%');
});

// ------------------------------------------------------------------ Phân loại lỗi

test('phân biệt lỗi quyền / mạng / lỗi khác', () => {
  assert.equal(classifyError('permission denied for table fuel_reports'), 'denied');
  assert.equal(classifyError('Không có quyền xem báo cáo', '42501'), 'denied');
  assert.equal(classifyError('new row violates row-level security policy'), 'denied');
  assert.equal(classifyError('JWT expired'), 'denied');
  assert.equal(classifyError('Failed to fetch'), 'network');
  assert.equal(classifyError('TypeError: NetworkError when attempting to fetch'), 'network');
  assert.equal(classifyError('read ECONNRESET'), 'network');
  assert.equal(classifyError('canceling statement due to statement timeout'), 'network');
  assert.equal(classifyError('function public.report_sales does not exist'), 'error');
  assert.equal(classifyError('boom'), 'error');
});

test('câu ghi chú cho người dùng không lộ chi tiết kỹ thuật', () => {
  assert.equal(sourceNote({ state: 'ok', data: 1 }, 'doanh thu'), null);
  assert.equal(sourceNote({ state: 'skipped' }, 'doanh thu'), null);
  assert.match(sourceNote({ state: 'denied', message: 'x' }, 'doanh thu') ?? '', /không có quyền xem doanh thu/);
  assert.match(sourceNote({ state: 'network', message: 'x' }, 'doanh thu') ?? '', /Mất kết nối/);
  assert.match(sourceNote({ state: 'error', message: 'x' }, 'doanh thu') ?? '', /Không tải được/);
});

test('dataOf chỉ lấy dữ liệu khi trạng thái ok', () => {
  assert.deepEqual(dataOf<number>({ state: 'ok', data: 7 }), 7);
  assert.equal(dataOf<number>({ state: 'denied', message: 'x' }), null);
  assert.equal(dataOf<number>({ state: 'skipped' }), null);
  assert.equal(dataOf<number>({ state: 'error', message: 'x' }), null);
});

// ------------------------------------------------------------------ Phân quyền

test('chủ nhà xe (mọi quyền) thấy cả 4 nhóm', () => {
  assert.deepEqual(visibleSections(() => true), ['tn', 'kh', 'hd', 'cc']);
});

test('nhân viên chỉ có quyền bán vé: chỉ thấy nhóm chuyến/hàng hóa', () => {
  const has = (p: string) => p === 'trip.view' || p === 'parcel.view';
  assert.deepEqual(visibleSections(has), ['kh']);
});

test('lái xe chỉ có quyền xem nhiên liệu của mình: chỉ thấy nhóm hoạt động', () => {
  assert.deepEqual(visibleSections((p) => p === 'fuel.view'), ['hd']);
});

test('tài khoản không có quyền nào: không nhóm nào, phải báo rõ', () => {
  assert.deepEqual(visibleSections(() => false), []);
  const caps = dashCapabilities({ hasAnywhere: () => false } as never);
  assert.equal(hasAnyDashboardData(caps), false);
});

test('quyền xem báo cáo KHÔNG kéo theo quyền xem nhân sự hay hồ sơ', () => {
  const caps = dashCapabilities({ hasAnywhere: (p: string) => p === 'report.view' } as never);
  assert.equal(caps.revenue, true);
  assert.equal(caps.staff, false);
  assert.equal(caps.docs, false);
  assert.equal(caps.fuel, false);
  assert.equal(caps.vehicles, false);
});

test('mã quyền Dashboard dùng đều là mã có thật trong hệ thống', () => {
  const real = new Set(['report.view', 'trip.view', 'parcel.view', 'vehicle.view', 'fuel.view', 'staff.view', 'repair.view', 'archive.view', 'ai.use']);
  for (const [k, v] of Object.entries(DASH_PERM)) assert.ok(real.has(v), `mã quyền lạ ở ${k}: ${v}`);
  for (const s of SECTIONS) for (const n of s.needs) assert.ok(real.has(n), `nhóm ${s.key} dùng mã lạ: ${n}`);
});

// ------------------------------------------------------------------ Biểu đồ

test('biểu đồ bỏ điểm không có số và giữ thứ tự thời gian', () => {
  const pts = chartPoints([
    { label: '01/12', value: 100 },
    { label: '02/12', value: null },
    { label: '03/12', value: 250 },
  ]);
  assert.deepEqual(pts.map((p) => p.label), ['01/12', '03/12']);
});

test('quá nhiều điểm thì gộp lại, không vẽ hàng trăm cột', () => {
  const rows = Array.from({ length: 100 }, (_, i) => ({ label: `d${i}`, value: i }));
  const pts = chartPoints(rows, 14);
  assert.ok(pts.length <= 14, `còn ${pts.length} điểm`);
  assert.equal(pts[0].label, 'd0');
});

test('doanh thu toàn 0 ⇒ không vẽ (tránh hiểu nhầm là đã có số liệu)', () => {
  const geo = sparkGeometry([{ label: 'a', value: 0 }, { label: 'b', value: 0 }], 100, 50);
  assert.equal(geo, null);
  assert.equal(sparkPath(null), '');
});

test('không có điểm nào ⇒ không vẽ', () => {
  assert.equal(sparkGeometry([], 100, 50), null);
});

test('có doanh thu ⇒ toạ độ nằm trong khung và đỉnh chạm mép trên', () => {
  const geo = sparkGeometry([{ label: 'a', value: 0 }, { label: 'b', value: 100 }], 100, 100);
  assert.ok(geo);
  for (const p of geo) {
    assert.ok(p.y >= 0 && p.y <= 100, `y ngoài khung: ${p.y}`);
    assert.ok(p.x >= 0 && p.x <= 100, `x ngoài khung: ${p.x}`);
  }
  assert.equal(Math.min(...geo.map((p) => p.y)), 6, 'đỉnh phải chạm lề trên (pad 6)');
  assert.match(sparkPath(geo), /^M/);
});

test('một điểm duy nhất vẫn vẽ được ở giữa khung', () => {
  const geo = sparkGeometry([{ label: 'a', value: 5 }], 100, 50);
  assert.ok(geo);
  assert.equal(geo[0].x, 50);
});

test('nhãn ngày rút gọn dd/mm', () => {
  assert.equal(shortDay('2026-12-05'), '05/12');
  assert.equal(shortDay('không phải ngày'), 'không phải ngày');
  assert.equal(shortDay(null), '');
});

// ------------------------------------------------------------------ Cảnh báo

const emptySales = (): SalesReport => ({ total: { revenue: 0, unpaid: 0, tickets: 0 } });

test('không có vấn đề gì ⇒ danh sách cảnh báo rỗng', () => {
  const a = buildAlerts({ sales: emptySales(), transport: { routes: [] }, overview: {}, fuelPending: 0, docsExpiring: 0 });
  assert.deepEqual(a, []);
  assert.equal(alertTotal(a), 0);
});

test('chuyến chưa xếp xe ⇒ cảnh báo mức nặng, cộng dồn theo tuyến', () => {
  const transport: TransportReport = { routes: [{ name: 'A', trips: 5, no_vehicle: 2 }, { name: 'B', trips: 3, no_vehicle: 1 }] };
  const a = buildAlerts({ sales: emptySales(), transport, overview: {}, fuelPending: null, docsExpiring: null });
  const item = a.find((x) => x.title === 'Chuyến chưa xếp xe');
  assert.ok(item);
  assert.equal(item.count, 3);
  assert.equal(item.tone, 'bad');
});

test('vé chưa thu tiền là TIỀN, hiện đúng số tiền chứ không phải số vé', () => {
  const a = buildAlerts({ sales: { total: { unpaid: 2_500_000 } }, transport: null, overview: null, fuelPending: null, docsExpiring: null });
  const item = a.find((x) => x.title.includes('chưa thu'));
  assert.ok(item);
  assert.equal(item.count, 2_500_000);
  assert.equal(fmtMoney(item.count), '2,5 tr', 'giao diện phải định dạng tiền cho mục này');
});

test('cảnh báo chỉ xuất hiện khi con số > 0 (không bịa mục)', () => {
  const a = buildAlerts({ sales: emptySales(), transport: { routes: [{ name: 'A', trips: 0, no_vehicle: 0, cancelled: 0 }] }, overview: null, fuelPending: 0, docsExpiring: 0 });
  assert.equal(a.length, 0);
});

test('có phiếu dầu chờ duyệt và hồ sơ sắp hết hạn ⇒ báo đúng', () => {
  const a = buildAlerts({ sales: emptySales(), transport: null, overview: null, fuelPending: 4, docsExpiring: 2 });
  assert.equal(a.find((x) => x.title === 'Phiếu dầu chờ duyệt')?.count, 4);
  assert.equal(a.find((x) => x.title === 'Hồ sơ sắp hết hạn')?.count, 2);
  assert.equal(alertTotal(a), 6);
});

// ------------------------------------------------------------------ Header

test('lời chào theo giờ và tên gọi ngắn', () => {
  assert.equal(greeting(new Date(2026, 11, 5, 8)), 'Chào buổi sáng');
  assert.equal(greeting(new Date(2026, 11, 5, 12)), 'Chào buổi trưa');
  assert.equal(greeting(new Date(2026, 11, 5, 16)), 'Chào buổi chiều');
  assert.equal(greeting(new Date(2026, 11, 5, 21)), 'Chào buổi tối');
  assert.equal(firstName('Nguyễn Văn An'), 'An');
  assert.equal(firstName('  '), '');
  assert.equal(firstName(null), '');
});

test('ngày dài và giờ hiển thị đúng tiếng Việt', () => {
  const d = new Date(2026, 11, 5, 14, 35); // 05/12/2026 là Thứ Bảy
  assert.equal(longDate(d), 'Thứ Bảy, 05/12/2026');
  assert.equal(clock(d), '14:35');
  assert.equal(clock(new Date(2026, 11, 5, 9, 4)), '09:04');
});

// ------------------------------------------------------------------ Hình dạng dữ liệu

test('jsonb không đúng hình dạng ⇒ coi như null, không vẽ bừa', () => {
  assert.equal(asReport<SalesReport>(null), null);
  assert.equal(asReport<SalesReport>([1, 2]), null);
  assert.equal(asReport<SalesReport>('abc'), null);
  assert.deepEqual(asReport<SalesReport>({ total: {} }), { total: {} });
});

// ------------------------------------------------------------------ Cam kết chỉ đọc

test('lớp dữ liệu Dashboard KHÔNG gọi RPC ghi nào', () => {
  const src = readFileSync('src/lib/dashboardData.ts', 'utf8');
  // RPC ghi đã biết trong hệ thống — không được xuất hiện như một lời gọi.
  const writeRpcs = ['report_fuel', 'save_fuel', 'save_repair', 'save_schedule', 'import_schedule', 'set_fee', 'cancel_trip', 'set_status', 'approve_fuel_report', 'reject_fuel_report'];
  for (const w of writeRpcs) assert.ok(!new RegExp(`\\.rpc\\(\\s*'${w}'`).test(src), `Dashboard gọi RPC ghi: ${w}`);
  // Chỉ được dùng đúng 3 RPC đọc đã xác minh.
  const used = [...src.matchAll(/DASH_RPC\.(\w+)/g)].map((m) => m[1]);
  assert.deepEqual([...new Set(used)].sort(), ['overview', 'sales', 'transport']);
  assert.equal(DASH_RPC.sales, 'report_sales');
  assert.equal(DASH_RPC.transport, 'report_transport');
  assert.equal(DASH_RPC.overview, 'company_overview');
});

test('lớp dữ liệu không có thao tác ghi Supabase', () => {
  const src = readFileSync('src/lib/dashboardData.ts', 'utf8');
  for (const w of ['.insert(', '.upsert(', '.update(', '.delete(', '.rpc(\'report_fuel\'']) {
    assert.ok(!src.includes(w), `Dashboard có thao tác ghi: ${w}`);
  }
});

test('không có số liệu hardcode hay dữ liệu mẫu trong màn hình', () => {
  const src = readFileSync('src/screens/Dashboard.tsx', 'utf8');
  // Cấm mảng dữ liệu mẫu kiểu const demo = [...] hoặc số tiền viết sẵn.
  assert.ok(!/const\s+(demo|mock|sample|fake|seed)\w*\s*=/i.test(src), 'có biến dữ liệu mẫu');
  assert.ok(!/\b\d{1,3}(\.\d{3}){2,}\b/.test(src), 'có số tiền viết cứng');
});

test('không đụng styles.css và không ghi đè toàn cục', () => {
  const css = readFileSync('src/screens/Dashboard.css', 'utf8');
  // Mọi selector phải nằm dưới .tms-db (trừ @media/@print và phần khai báo).
  const bad: string[] = [];
  const body = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const chunk of body.split('}')) {
    const sel = chunk.split('{')[0]?.trim();
    if (!sel || sel.startsWith('@')) continue;
    for (const one of sel.split(',')) {
      const t = one.trim();
      if (t && !t.startsWith('.tms-db')) bad.push(t);
    }
  }
  assert.deepEqual(bad, [], 'có selector không nằm dưới .tms-db');
});
