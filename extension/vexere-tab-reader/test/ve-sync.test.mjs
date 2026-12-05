// Kiểm thử đối chiếu vé (queue.js: syncVeDoc) với DB giả. Chạy: node --experimental-default-type=module test/ve-sync.test.mjs
import assert from 'node:assert/strict';
const { syncVeDoc } = await import(new URL('../lib/ticketSync.js', import.meta.url));

const ROUTES = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: null }];
const TRIPS = [
  { id: 't0700', route_id: 'r1', direction: 'di', depart_at: '2026-12-06T07:00:00+07:00', status: 'mo', departed_at: null },
  { id: 't0600', route_id: 'r1', direction: 'di', depart_at: '2026-12-06T06:00:00+07:00', status: 'mo', departed_at: '2026-12-06T06:41:00+07:00' },
];
const db = (log) => ({
  async select(table) { return table === 'routes' ? ROUTES : TRIPS; },
  async rpc(fn, args) { log.push({ fn, args }); return { moi: args.p_tickets.length, cap_nhat: 0, huy: 0, giu_nguyen: 0, loi: [] }; },
});
const khach = [
  { ghe: 'A2', ten: '', sdt: '0977171548', tien: '170.000đ', tt: 'Đặt chỗ' },
  { ghe: 'B2', ten: 'KHÁCH LẺ', sdt: '0926700823', tien: '180.000đ', tt: 'Đã thanh toán' },
];
const doc = (rows, so, dau = '07:00 (07:00) • 06/12/2026 • Biên Hòa - Vũng Tàu • Lộ trình') => ({
  trips: [{ gio: dau.slice(0, 5), dau, so_khach: so, rows }],
});

let n = 0;
const ca = async (ten, f) => { await f(); n++; console.log('ok', n, ten); };

await ca('chuyến khớp, đủ khách → đồng bộ đúng trip và vé', async () => {
  const log = [];
  const r = await syncVeDoc(db(log), doc(khach, 2), '2026-12-06');
  assert.equal(log.length, 1);
  assert.equal(log[0].fn, 'sync_vexere_tickets');
  assert.equal(log[0].args.p_trip_id, 't0700');
  assert.equal(log[0].args.p_tickets.length, 2);
  assert.equal(r.moi, 2);
});

await ca('chuyến đã xuất bến → không đồng bộ vé', async () => {
  const log = [];
  const r = await syncVeDoc(db(log), doc(khach, 2, '06:00 (06:00) • 06/12/2026 • Biên Hòa - Vũng Tàu • Lộ trình'), '2026-12-06');
  assert.equal(log.length, 0);
  assert.equal(r.bo_qua_xuat_ben, 1);
});

await ca('đọc thiếu khách → không đồng bộ (tránh hủy nhầm)', async () => {
  const log = [];
  const r = await syncVeDoc(db(log), doc([khach[0]], 2), '2026-12-06');
  assert.equal(log.length, 0);
  assert.ok(r.loi.some((x) => x.includes('1/2')));
});

await ca('dòng trạng thái lạ → không đồng bộ chuyến đó', async () => {
  const log = [];
  const r = await syncVeDoc(db(log), doc([khach[0], { ...khach[1], tt: 'Lạ' }], 2), '2026-12-06');
  assert.equal(log.length, 0);
  assert.ok(r.loi.length >= 1);
});

await ca('không khớp chuyến TMS → báo, không đồng bộ', async () => {
  const log = [];
  const r = await syncVeDoc(db(log), doc(khach, 2, '09:00 (09:00) • 06/12/2026 • Biên Hòa - Vũng Tàu • Lộ trình'), '2026-12-06');
  assert.equal(log.length, 0);
  assert.equal(r.khong_khop.length, 1);
});

await ca('không có khách nào (0/0) → đồng bộ rỗng để nhả ghế vé đã hủy trên Vexere', async () => {
  const log = [];
  await syncVeDoc(db(log), doc([], 0), '2026-12-06');
  assert.equal(log.length, 1);
  assert.equal(log[0].args.p_tickets.length, 0);
});

await ca('ngày khác với ngày đang đọc → bỏ qua', async () => {
  const log = [];
  await syncVeDoc(db(log), doc(khach, 2), '2026-12-07');
  assert.equal(log.length, 0);
});
console.log(`Đạt ${n}/${n} ca (đồng bộ vé)`);
