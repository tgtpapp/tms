// Kiểm thử giữ tham chiếu khi nạp lại dữ liệu điều hành: chạy bằng `npm run test:unit`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reuseSame } from '../../src/lib/reuseSame.ts';

type Row = { id: string; status: string; vehicle_id: string | null };
const key = (r: Row) => r.id;

test('dữ liệu nạp lại y hệt: trả về đúng mảng cũ (React bỏ qua render)', () => {
  const prev: Row[] = [{ id: 'a', status: 'mo', vehicle_id: null }, { id: 'b', status: 'mo', vehicle_id: 'v1' }];
  const next = prev.map((r) => ({ ...r }));
  assert.equal(reuseSame(prev, next, key), prev);
});

test('chỉ dòng đổi là object mới; dòng không đổi giữ nguyên tham chiếu', () => {
  const prev: Row[] = [{ id: 'a', status: 'mo', vehicle_id: null }, { id: 'b', status: 'mo', vehicle_id: 'v1' }];
  const next = [{ id: 'a', status: 'mo', vehicle_id: null }, { id: 'b', status: 'huy', vehicle_id: 'v1' }];
  const out = reuseSame(prev, next, key);
  assert.notEqual(out, prev);
  assert.equal(out[0], prev[0], 'dòng a không đổi phải giữ tham chiếu');
  assert.notEqual(out[1], prev[1]);
  assert.equal(out[1].status, 'huy');
});

test('thêm / bớt dòng và đổi thứ tự đều tạo mảng mới', () => {
  const prev: Row[] = [{ id: 'a', status: 'mo', vehicle_id: null }];
  assert.notEqual(reuseSame(prev, [...prev, { id: 'b', status: 'mo', vehicle_id: null }], key), prev);
  assert.notEqual(reuseSame(prev, [], key), prev);
  const two: Row[] = [{ id: 'a', status: 'mo', vehicle_id: null }, { id: 'b', status: 'mo', vehicle_id: null }];
  const swapped = reuseSame(two, [two[1], two[0]], key);
  assert.notEqual(swapped, two);
  assert.equal(swapped[0], two[1]);
});

test('thêm trường mới làm dòng được coi là đổi', () => {
  const prev = [{ id: 'a', status: 'mo' }] as Array<{ id: string; status: string; note?: string }>;
  const next = [{ id: 'a', status: 'mo', note: 'x' }];
  const out = reuseSame(prev, next, (r) => r.id);
  assert.equal(out[0], next[0]);
});
