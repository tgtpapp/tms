// Kiểm thử lớp tính toán số liệu: chạy bằng `npm run test:unit`
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatVnd, lineAmount, reconcile, sumBy, toNumber } from '../../src/lib/figures.ts';

test('toNumber: ô trống và null về 0', () => {
  assert.equal(toNumber(null), 0);
  assert.equal(toNumber(undefined), 0);
  assert.equal(toNumber(''), 0);
  assert.equal(toNumber('   '), 0);
});

test('toNumber: số và chuỗi kiểu Việt Nam', () => {
  assert.equal(toNumber(150000), 150000);
  assert.equal(toNumber('1.500.000'), 1500000);
  assert.equal(toNumber('1,500,000'), 1500000);
  assert.equal(toNumber('-2.000'), -2000);
  assert.equal(toNumber('1,5'), 1.5);
  assert.equal(toNumber('1.5'), 1.5);
  assert.equal(toNumber(' 42 '), 42);
});

test('toNumber: giá trị không đọc được là null, không phải 0', () => {
  assert.equal(toNumber(NaN), null);
  assert.equal(toNumber(Infinity), null);
  assert.equal(toNumber('abc'), null);
  assert.equal(toNumber('12a'), null);
  assert.equal(toNumber({}), null);
});

test('sumBy: cộng đúng, đếm dòng và dòng lỗi riêng', () => {
  const rows = [{ p: 150000 }, { p: '180.000' }, { p: null }, { p: 'x' }, { p: 20000 }];
  const s = sumBy(rows, (r) => r.p);
  assert.deepEqual(s, { total: 350000, count: 4, invalid: 1 });
});

test('sumBy: danh sách rỗng', () => {
  assert.deepEqual(sumBy([], () => 1), { total: 0, count: 0, invalid: 0 });
});

test('sumBy: số âm (hoàn tiền) được trừ đúng', () => {
  const rows = [{ d: 500000, c: 0 }, { d: 0, c: 120000 }];
  assert.equal(sumBy(rows, (r) => toNumber(r.d)! - toNumber(r.c)!).total, 380000);
});

test('reconcile: khớp', () => {
  assert.deepEqual(reconcile({ inputCount: 10, processedCount: 7, skippedCount: 3, outputCount: 7 }), { ok: true, problems: [] });
});

test('reconcile: không khớp đầu vào và đầu ra', () => {
  const r = reconcile({ inputCount: 10, processedCount: 7, skippedCount: 2, outputCount: 6 });
  assert.equal(r.ok, false);
  assert.equal(r.problems.length, 2);
});

test('reconcile: số âm hoặc không nguyên là lỗi', () => {
  assert.equal(reconcile({ inputCount: -1, processedCount: 0, skippedCount: 0, outputCount: 0 }).ok, false);
  assert.equal(reconcile({ inputCount: 1.5, processedCount: 1, skippedCount: 0, outputCount: 1 }).ok, false);
});

test('formatVnd chỉ định dạng', () => {
  assert.equal(formatVnd(1500000), `${(1500000).toLocaleString('vi-VN')} đ`);
  assert.equal(formatVnd(1499.6), `${(1500).toLocaleString('vi-VN')} đ`);
});

test('lineAmount: số lượng × đơn giá, chuỗi kiểu VN, lỗi thì null', () => {
  assert.equal(lineAmount(2, 150000), 300000);
  assert.equal(lineAmount('2', '1.500.000'), 3000000);
  assert.equal(lineAmount('1,5', 100000), 150000);
  assert.equal(lineAmount('', 100000), 0);
  assert.equal(lineAmount('abc', 100000), null);
  assert.equal(lineAmount(2, null), 0);
});
