import assert from 'node:assert/strict';
import test from 'node:test';
import { selectParcelTripForm } from '../../src/lib/parcelForm.ts';

const trips = [
  { id: 'trip-a', route_id: 'route-a', direction: 'di' },
  { id: 'trip-b', route_id: 'route-a', direction: 'di' },
  { id: 'trip-c', route_id: 'route-b', direction: 'di' },
];
const form = () => ({
  trip_id: 'trip-a', from: 'Hố Nai', to: 'Vũng Tàu',
  sender_name: 'Nguyễn An', sender_phone: '0900000000',
  receiver_name: 'Trần Bình', receiver_phone: '0911111111',
  description: 'Hàng dễ vỡ', fee: '120000', note: 'Gọi trước',
});

test('đổi tab tuyến xóa đúng điểm gửi/nhận, giữ toàn bộ dữ liệu phiếu', () => {
  const before = form();
  const next = selectParcelTripForm(before, trips, trips[2], ['Biên Hòa', 'Long Thành', 'Vũng Tàu'], true);
  assert.equal(next.trip_id, 'trip-c');
  assert.equal(next.from, '');
  assert.equal(next.to, '');
  assert.equal(next.sender_name, before.sender_name);
  assert.equal(next.sender_phone, before.sender_phone);
  assert.equal(next.receiver_name, before.receiver_name);
  assert.equal(next.receiver_phone, before.receiver_phone);
  assert.equal(next.description, before.description);
  assert.equal(next.fee, before.fee);
  assert.equal(next.note, before.note);
});

test('đổi chuyến cùng tuyến giữ các điểm hợp lệ và dữ liệu phiếu', () => {
  const before = form();
  const next = selectParcelTripForm(before, trips, trips[1], ['Biên Hòa', 'Hố Nai', 'Vũng Tàu']);
  assert.equal(next.from, before.from);
  assert.equal(next.to, before.to);
  assert.equal(next.trip_id, 'trip-b');
  assert.equal(next.sender_name, before.sender_name);
  assert.equal(next.fee, before.fee);
});

test('điểm không còn thuộc tuyến được gợi ý lại theo đầu/cuối tuyến', () => {
  const next = selectParcelTripForm(form(), trips, trips[2], ['Biên Hòa', 'Long Thành', 'Vũng Tàu']);
  assert.equal(next.from, 'BIÊN HÒA');
  assert.equal(next.to, 'VŨNG TÀU');
});

test('đảo thứ tự điểm gửi/nhận sẽ đặt lại đầu/cuối theo chiều chạy', () => {
  const before = { ...form(), from: 'Vũng Tàu', to: 'Hố Nai' };
  const next = selectParcelTripForm(before, trips, trips[1], ['Biên Hòa', 'Hố Nai', 'Vũng Tàu']);
  assert.equal(next.from, 'BIÊN HÒA');
  assert.equal(next.to, 'VŨNG TÀU');
});

test('bỏ chọn chuyến chỉ xóa trip_id, không xóa điểm và thông tin đã nhập', () => {
  const before = form();
  const next = selectParcelTripForm(before, trips, null, []);
  assert.equal(next.trip_id, '');
  assert.equal(next.from, before.from);
  assert.equal(next.to, before.to);
  assert.equal(next.sender_name, before.sender_name);
  assert.equal(next.fee, before.fee);
});
