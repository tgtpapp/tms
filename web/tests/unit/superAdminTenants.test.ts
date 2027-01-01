import { test } from 'node:test';
import assert from 'node:assert/strict';
import { badge } from '../../src/screens/SuperAdminTenants.tsx';

test('tenant status badge uses explicit Vietnamese labels for lifecycle states', () => {
  assert.equal(badge('active'), 'Hoạt động');
  assert.equal(badge('suspended'), 'Tạm ngưng');
  assert.equal(badge('pending'), 'Chờ kích hoạt');
});

test('tenant status badge delegates unknown states to the shared platform labeler', () => {
  assert.equal(badge('expired'), 'Hết hạn');
});
