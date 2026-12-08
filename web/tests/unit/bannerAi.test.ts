import { test } from 'node:test';
import assert from 'node:assert/strict';
import { aiToRetire, budgetLeft, KEEP_AI, nextSlot, shouldRunCron, vnMonthStartIso } from '../../../supabase/functions/_shared/banner_ai_logic.ts';

test('aiToRetire: giữ 10 ảnh AI mới nhất, gỡ phần cũ hơn; bỏ qua ảnh tải lên và ảnh đã gỡ', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({ slot: 15 + i, source: 'ai', removed: false }));
  rows.push({ slot: 40, source: 'upload', removed: false }, { slot: 41, source: 'ai', removed: true });
  const gone = aiToRetire(rows);
  assert.equal(KEEP_AI, 10);
  assert.deepEqual(gone.sort((a, b) => a - b), [15, 16]);
});

test('aiToRetire: chưa đủ 10 ảnh thì không gỡ gì', () => {
  assert.deepEqual(aiToRetire([{ slot: 15, source: 'ai', removed: false }]), []);
});

test('budgetLeft: không âm, theo hạn mức', () => {
  assert.equal(budgetLeft(30, 0), 30);
  assert.equal(budgetLeft(30, 29), 1);
  assert.equal(budgetLeft(30, 31), 0);
  assert.equal(budgetLeft(0, 0), 0);
});

test('shouldRunCron: chạy khi chưa có lần nào hoặc đã quá 20 giờ', () => {
  const now = new Date('2026-12-01T20:00:00Z');
  assert.equal(shouldRunCron(null, now), true);
  assert.equal(shouldRunCron(new Date('2026-12-01T01:00:00Z'), now), false);
  assert.equal(shouldRunCron(new Date('2026-11-30T20:00:00Z'), now), true);
});

test('nextSlot: sau ảnh gốc và sau slot lớn nhất', () => {
  assert.equal(nextSlot(null), 15);
  assert.equal(nextSlot(14), 15);
  assert.equal(nextSlot(20), 21);
});

test('vnMonthStartIso: đầu tháng theo giờ Việt Nam', () => {
  // 15/12/2026 10:00 VN = 03:00 UTC; đầu tháng 12 VN = 30/11 17:00 UTC
  assert.equal(vnMonthStartIso(new Date('2026-12-15T03:00:00Z')), '2026-11-30T17:00:00.000Z');
  // 01/12/2026 02:00 VN = 30/11 19:00 UTC vẫn thuộc tháng 12 VN
  assert.equal(vnMonthStartIso(new Date('2026-11-30T19:00:00Z')), '2026-11-30T17:00:00.000Z');
});
