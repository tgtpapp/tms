import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isTripHelper } from '../../src/lib/tripAssignment.ts';

test('chỉ hiện đúng chức vụ Phụ xe trong bộ chọn phụ xe', () => {
  assert.equal(isTripHelper({ position: 'phu_xe', job_title: null }), true);
  assert.equal(isTripHelper({ position: 'nhan_vien', job_title: 'Phụ xe' }), true);
  assert.equal(isTripHelper({ position: 'nhan_vien', job_title: '  PHU   XE ' }), true);
  assert.equal(isTripHelper({ position: 'lai_xe', job_title: 'Lái xe' }), false);
  assert.equal(isTripHelper({ position: 'nhan_vien', job_title: 'Kế toán' }), false);
  assert.equal(isTripHelper({ position: 'phu_xe', job_title: 'Điều hành' }), false);
  assert.equal(isTripHelper({ position: 'nhan_vien', job_title: null }), false);
});
