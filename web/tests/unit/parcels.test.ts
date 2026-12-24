import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyParcelTripSelection } from '../../src/lib/parcelRouteForm.ts';

test('đổi tab tuyến xóa hai điểm gửi/nhận nhưng giữ dữ liệu phiếu', () => {
  const current = { trip_id: 'trip-old', from: 'BIÊN HÒA', to: 'VŨNG TÀU', sender_name: 'Nguyễn Văn A', fee: '50000' };
  assert.deepEqual(applyParcelTripSelection(current, 'trip-new', ['Hố Nai', 'Vũng Tàu'], true), {
    trip_id: 'trip-new', from: '', to: '', sender_name: 'Nguyễn Văn A', fee: '50000',
  });
});

test('chọn chuyến trực tiếp giữ nguyên điểm hợp lệ trên tuyến', () => {
  const current = { trip_id: '', from: 'Hố Nai', to: 'Vũng Tàu', sender_name: 'Nguyễn Văn A' };
  assert.deepEqual(applyParcelTripSelection(current, 'trip-1', ['Hố Nai', 'Biên Hòa', 'Vũng Tàu']), {
    trip_id: 'trip-1', from: 'Hố Nai', to: 'Vũng Tàu', sender_name: 'Nguyễn Văn A',
  });
});

test('chọn chuyến có thứ tự điểm ngược chiều thì đặt lại hai đầu tuyến', () => {
  const current = { trip_id: '', from: 'Vũng Tàu', to: 'Hố Nai', sender_name: 'Nguyễn Văn A' };
  assert.deepEqual(applyParcelTripSelection(current, 'trip-2', ['Hố Nai', 'Biên Hòa', 'Vũng Tàu']), {
    trip_id: 'trip-2', from: 'HỐ NAI', to: 'VŨNG TÀU', sender_name: 'Nguyễn Văn A',
  });
});
