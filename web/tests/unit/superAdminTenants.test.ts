import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tenantStatusBadge } from '../../src/lib/tenantStatus.ts';

test('tenant status badge uses explicit Vietnamese labels for lifecycle states', () => {
  assert.equal(tenantStatusBadge('active'), 'Hoạt động');
  assert.equal(tenantStatusBadge('suspended'), 'Tạm ngưng');
  assert.equal(tenantStatusBadge('pending'), 'Chờ kích hoạt');
});

test('tenant status badge delegates unknown states to the shared platform labeler', () => {
  assert.equal(tenantStatusBadge('expired'), 'Hết hạn');
  assert.equal(tenantStatusBadge('unrecognized'), 'Chưa xác định');
  assert.equal(tenantStatusBadge('IN PROGRESS'), 'Đang thực hiện');
  assert.equal(tenantStatusBadge('in-progress'), 'Đang thực hiện');
});
