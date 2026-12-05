// Kiểm thử lib/ticketSync.js (đọc đầu chuyến, trạng thái, khớp chuyến, dòng khách → vé). Chạy: node --experimental-default-type=module test/ticket.test.mjs
import assert from 'node:assert/strict';
const T = await import(new URL('../lib/ticketSync.js', import.meta.url));
let n = 0;
const ca = (ten, f) => { f(); n++; console.log('ok', n, ten); };

ca('đọc đầu chuyến 07:00 06/12/2026 Biên Hòa - Vũng Tàu', () => {
  assert.deepEqual(T.parseTripHeader('07:00 (07:00) • 06/12/2026 • Biên Hòa - Vũng Tàu • Lộ trình'),
    { gio: '07:00', ngay: '2026-12-06', tuyen: 'Biên Hòa - Vũng Tàu' });
});
ca('đầu chuyến sai định dạng → null', () => {
  assert.equal(T.parseTripHeader('Không có gì'), null);
});
ca('trạng thái: đặt chỗ, đặt cọc, đã thanh toán, hủy', () => {
  assert.equal(T.loaiVe('Đặt chỗ'), 'giu');
  assert.equal(T.loaiVe('Đặt cọc'), 'coc');
  assert.equal(T.loaiVe('Đã thanh toán'), 'tt');
  assert.equal(T.loaiVe('Đã hủy'), 'huy');
  assert.equal(T.loaiVe('Trạng thái gì đó'), null);
});
ca('tiền và SĐT', () => {
  assert.equal(T.tienSo('170.000đ'), '170000');
  assert.equal(T.tienSo(''), undefined);
  assert.equal(T.dienThoai('0977 171 548'), '0977171548');
});
ca('khớp chuyến: cùng giờ, đúng tuyến và chiều', () => {
  const routes = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: 'Biên Hòa - Vũng Tàu' }];
  const trips = [{ id: 't1', route_id: 'r1', direction: 'di', hhmm: '07:00' }, { id: 't2', route_id: 'r1', direction: 've', hhmm: '07:00' }];
  assert.equal(T.khopChuyen({ gio: '07:00', tuyen: 'Biên Hòa - Vũng Tàu' }, trips, routes).trip.id, 't1');
  assert.equal(T.khopChuyen({ gio: '07:00', tuyen: 'Vũng Tàu - Biên Hòa' }, trips, routes).trip.id, 't2');
});
ca('không khớp giờ hoặc tuyến thì báo lý do, không chọn bừa', () => {
  const routes = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: null }];
  const trips = [{ id: 't1', route_id: 'r1', direction: 'di', hhmm: '07:00' }];
  assert.ok(T.khopChuyen({ gio: '08:00', tuyen: 'Biên Hòa - Vũng Tàu' }, trips, routes).loi);
  assert.ok(T.khopChuyen({ gio: '07:00', tuyen: 'Sài Gòn - Cần Thơ' }, trips, routes).loi);
});
ca('trùng giờ và tuyến thì báo không chọn được', () => {
  const routes = [{ id: 'r1', name: 'Biên Hòa - Vũng Tàu', name_ve: null }];
  const trips = [{ id: 't1', route_id: 'r1', direction: 'di', hhmm: '07:00' }, { id: 't3', route_id: 'r1', direction: 'di', hhmm: '07:00' }];
  assert.ok(T.khopChuyen({ gio: '07:00', tuyen: 'Biên Hòa - Vũng Tàu' }, trips, routes).loi);
});
ca('dòng khách → vé đủ trường, bỏ trống tên', () => {
  const r = T.veTuDong([
    { ghe: 'A2', ten: '', sdt: '0977171548', tien: '170.000đ', tt: 'Đặt chỗ' },
    { ghe: 'B2', ten: 'KHÁCH LẺ', sdt: '0926700823', tien: '180.000đ', tt: 'Đã thanh toán' },
  ], 2);
  assert.deepEqual(r.tickets[0], { ghe: 'A2', tt: 'giu', gia: '170000', sdt: '0977171548' });
  assert.deepEqual(r.tickets[1], { ghe: 'B2', tt: 'tt', gia: '180000', sdt: '0926700823', ten: 'KHÁCH LẺ' });
  assert.deepEqual(r.loi, []);
});
ca('đọc thiếu dòng so với số đếm → không trả vé nào (tránh hủy nhầm)', () => {
  const r = T.veTuDong([{ ghe: 'A2', tt: 'Đặt chỗ' }], 2);
  assert.equal(r.tickets.length, 0);
  assert.ok(r.loi[0].includes('1/2'));
});
ca('trạng thái lạ hoặc ghế lạ: bỏ dòng đó, báo lỗi', () => {
  const r = T.veTuDong([{ ghe: 'A2', tt: 'Lạ lùng' }, { ghe: '??', tt: 'Đặt chỗ' }, { ghe: 'C3', tt: 'Đặt chỗ' }], 3);
  assert.equal(r.tickets.length, 1);
  assert.equal(r.loi.length, 2);
});
console.log(`Đạt ${n}/${n} ca (ticketSync)`);
