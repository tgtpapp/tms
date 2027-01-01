import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tenantStatusBadge } from '../../src/lib/tenantStatus.ts';

test('tenant status badge uses explicit Vietnamese labels for tenant lifecycle states', () => {
  const fallback = () => 'fallback';
  assert.equal(tenantStatusBadge('active', fallback), 'Hoạt động');
  assert.equal(tenantStatusBadge('suspended', fallback), 'Tạm ngưng');
  assert.equal(tenantStatusBadge('pending', fallback), 'Chờ kích hoạt');
});

test('tenant status badge preserves the shared platform labels for all other states', () => {
  const platformStatusLabel = (status: string) => ({
    expired: 'Hết hạn',
    'IN PROGRESS': 'Đang thực hiện',
    'in-progress': 'Đang thực hiện',
  }[status] ?? 'Chưa xác định');
  assert.equal(tenantStatusBadge('expired', platformStatusLabel), 'Hết hạn');
  assert.equal(tenantStatusBadge('IN PROGRESS', platformStatusLabel), 'Đang thực hiện');
  assert.equal(tenantStatusBadge('in-progress', platformStatusLabel), 'Đang thực hiện');
  assert.equal(tenantStatusBadge('unrecognized', platformStatusLabel), 'Chưa xác định');
});
